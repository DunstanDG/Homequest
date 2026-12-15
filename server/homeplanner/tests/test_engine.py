"""End-to-end tests of the planner loop with an in-memory family log and scripted model answers."""

from __future__ import annotations

import pytest

from homeplanner.engine import Planner
from homeplanner.library import STARTER_ACTIONS, validate_action, with_shop_actions
from homeplanner.llm import Brain, Model, Names
from homeplanner.state import fold
from homeplanner.supa import EventLog, make_event

T0 = 1_766_000_000_000  # Wed 17 Dec 2025, about 19:33 in London
MIN = 60_000


class FakeLog(EventLog):
    def __init__(self):
        super().__init__("https://x.supabase.co", "anon", "familykey-0123456789")

    def pull(self):
        return 0

    def push(self, events):
        for e in events:
            self.events[e["id"]] = e


class Scripted(Model):
    """Answers prompts from a list of (substring, answer) pairs; records what it was asked."""

    def __init__(self, script, cloud=False):
        self.script, self.cloud, self.asked, self.name = list(script), cloud, [], "scripted"

    def ask(self, prompt, schema):
        self.asked.append(prompt)
        for i, (needle, ans) in enumerate(self.script):
            if needle in prompt:
                self.script.pop(i)
                return ans
        raise RuntimeError("no scripted answer for prompt")


class Dry:
    def __init__(self, dry):
        self.d, self.lat = dry, 1

    def dry(self, day):
        return self.d


class Clock:
    def __init__(self):
        self.t = T0

    def __call__(self):
        return self.t


def family(log: FakeLog, shop=()):
    ev = []
    ev.append(make_event(log, "dad", {"type": "member", "memberId": "dad", "name": "Dunstan", "role": "parent", "colour": "#000", "active": True}, T0 - 10_000))
    ev.append(make_event(log, "dad", {"type": "member", "memberId": "mum", "name": "Alex", "role": "parent", "colour": "#000", "active": True}, T0 - 9_000))
    ev.append(make_event(log, "dad", {"type": "member", "memberId": "kid", "name": "Sam", "role": "child", "colour": "#000", "active": True}, T0 - 8_000))
    ev.append(make_event(log, "dad", {"type": "member", "memberId": "baby", "name": "Bo", "role": "baby", "colour": "#000", "active": True}, T0 - 7_000))
    ev.append(make_event(log, "dad", {"type": "shop-list", "listId": "L1", "name": "Shopping"}, T0 - 6_000))
    for i, (name, aisle) in enumerate(shop):
        ev.append(make_event(log, "dad", {"type": "shop-item", "itemId": f"i{i}", "listId": "L1", "name": name, "aisle": aisle, "done": False}, T0 - 5_000 + i))
    log.push(ev)


def add_goal(log, text, gid="g1", ts=T0):
    log.push([make_event(log, "dad", {"type": "planner-goal", "goalId": gid, "text": text, "by": "dad"}, ts)])


def plan_of(log, gid="g1"):
    return fold(log.all()).plans[gid]


def accept(log, clock, gid="g1", by="mum"):
    p = plan_of(log, gid)
    log.push([make_event(log, by, {"type": "planner-accept", "goalId": gid, "planId": p["planId"], "decision": "accept", "by": by}, clock() + 5)])


def tick_done(log, clock, task_id):
    log.push([make_event(log, "kid", {"type": "task-done", "taskId": task_id, "date": "2025-12-17", "coins": 0, "needsCheck": False}, clock())])


def tasks(log):
    return fold(log.all()).tasks


def test_laundry_on_a_wet_day_runs_step_by_step():
    log, clock = FakeLog(), Clock()
    family(log)
    brain = Brain([Scripted([("washing", {"goal": ["laundry_done"], "date": None, "title": "Washing done"})])])
    p = Planner(log, brain, Dry(False), now=clock)
    add_goal(log, "get the washing done")
    p.tick()
    plan = plan_of(log)
    assert plan["status"] == "ready"
    actions = [s["action"] for s in plan["steps"]]
    assert actions == ["load_washing", "wash_cycle", "hang_on_airer", "dry_inside", "take_down_from_airer", "fold_and_put_away"]
    assert plan["minutes"] == 5 + 15 + 10 + 20
    assert not tasks(log)  # nothing happens until someone accepts

    accept(log, clock)
    clock.t += MIN
    p.tick()
    plan = plan_of(log)
    assert plan["status"] == "active"
    t = tasks(log)
    assert list(t) == ["pl-g1-s1"]  # only the first step is out
    assert t["pl-g1-s1"]["title"] == "Put a wash on" and t["pl-g1-s1"]["date"] == "2025-12-17"
    assert t["pl-g1-s1"]["source"] == "planner:g1:load_washing"

    tick_done(log, clock, "pl-g1-s1")
    p.tick()
    plan = plan_of(log)
    assert plan["steps"][1]["state"] == "running"  # the machine
    assert list(tasks(log)) == ["pl-g1-s1"]

    clock.t += 91 * MIN
    p.tick()
    assert "pl-g1-s3" in tasks(log)  # hang on the airer, once the cycle has finished
    tick_done(log, clock, "pl-g1-s3")
    clock.t += 721 * MIN
    p.tick()
    assert "pl-g1-s5" in tasks(log)
    tick_done(log, clock, "pl-g1-s5")
    p.tick()
    tick_done(log, clock, "pl-g1-s6")
    p.tick()
    assert plan_of(log)["status"] == "done"


def test_dry_day_uses_the_line_and_shopping_list_drives_stock():
    log, clock = FakeLog(), Clock()
    family(log, shop=[("Washing powder", "household")])
    brain = Brain([Scripted([("washing", {"goal": ["laundry_done"], "date": None, "title": "Washing"})])])
    p = Planner(log, brain, Dry(True), now=clock)
    add_goal(log, "washing")
    p.tick()
    acts = [s["action"] for s in plan_of(log)["steps"]]
    assert "hang_out_washing" in acts and "hang_on_airer" not in acts
    assert acts.index("buy_washing_powder") < acts.index("unpack_washing_powder") < acts.index("load_washing")
    assert "come_home" in acts


def test_unknown_goal_learns_actions_and_buys_new_things():
    log, clock = FakeLog(), Clock()
    family(log)
    model = Scripted([
        ("tidy the garden", {"goal": ["garden_tidy"], "date": None, "title": "Tidy garden"}),
        ("produces the fact: garden_tidy", {"name": "tidy_garden", "title": "Tidy the garden", "who": "anyone", "minutes": 45,
                                            "pre": ["at_home(p)", "have_garden_bags", "lawn_mowed"], "add": ["garden_tidy"], "delete": []}),
        ("produces the fact: lawn_mowed", {"name": "mow_lawn", "title": "Mow the lawn", "who": "adult", "minutes": 40,
                                           "pre": ["at_home(p)", "dry_weather"], "add": ["lawn_mowed"], "delete": []}),
    ])
    p = Planner(log, Brain([model]), Dry(True), now=clock)
    add_goal(log, "tidy the garden")
    p.tick()
    plan = plan_of(log)
    assert plan["status"] == "ready", plan.get("message")
    acts = [s["action"] for s in plan["steps"]]
    assert {"tidy_garden", "mow_lawn", "buy_garden_bags", "unpack_garden_bags"} <= set(acts)
    assert sorted(plan["learned"]) == ["mow_lawn", "tidy_garden"]
    assert set(fold(log.all()).learned) == {"mow_lawn", "tidy_garden"}  # written to the family log for next time
    mow = next(s for s in plan["steps"] if s["action"] == "mow_lawn")
    assert mow["who"] == "adult"


def test_wet_day_blocks_with_a_plain_message_and_retries():
    log, clock = FakeLog(), Clock()
    family(log)
    p = Planner(log, Brain([Scripted([("lawn", {"goal": ["lawn_mowed"], "date": None, "title": "Mow"}),
                                       ("lawn", {"goal": ["lawn_mowed"], "date": None, "title": "Mow"})])]), Dry(False), now=clock)
    log.push([make_event(log, "dad", {"type": "planner-action", "action": {"name": "mow_lawn", "title": "Mow the lawn", "who": "adult", "minutes": 40,
                                                                           "pre": ["at_home(p)", "dry_weather"], "add": ["lawn_mowed"], "delete": []}}, T0 - 1)])
    add_goal(log, "mow the lawn")
    p.tick()
    plan = plan_of(log)
    assert plan["status"] == "blocked" and "a dry day" in plan["message"]
    p.weather = Dry(True)
    clock.t += 61 * MIN
    p.tick()
    assert plan_of(log)["status"] == "ready"


def test_bad_answers_are_sent_back_once_then_the_next_model_is_tried():
    log, clock = FakeLog(), Clock()
    family(log)
    local = Scripted([("dinner", {"goal": ["Dinner Ready!"], "date": None, "title": "x"}), ("problems", {"goal": ["also bad!"], "date": None, "title": "x"})])
    cloud = Scripted([("dinner", {"goal": ["dinner_ready"], "date": None, "title": "Dinner with Person 2"})], cloud=True)
    p = Planner(log, Brain([local, cloud]), Dry(True), now=clock)
    add_goal(log, "Make dinner with Alex")
    clock.t += 11 * 3_600_000  # past the 06:00 deadline, so the cloud model is allowed
    p.tick()
    plan = plan_of(log)
    assert plan["status"] == "ready"
    assert plan["title"] == "Dinner with Alex"  # names come back
    assert "Alex" not in cloud.asked[0] and "Person 2" in cloud.asked[0]  # and never left the house


def test_cancelling_a_goal_removes_open_tasks():
    log, clock = FakeLog(), Clock()
    family(log)
    p = Planner(log, Brain([Scripted([("dog", {"goal": ["dog_walked", "dog_fed"], "date": None, "title": "Dog"})])]), Dry(True), now=clock)
    add_goal(log, "dog")
    p.tick()
    accept(log, clock)
    clock.t += MIN
    p.tick()
    open_ids = [tid for tid, t in tasks(log).items() if not t.get("deleted")]
    assert len(open_ids) == 2  # both steps are independent, so both come out at once
    log.push([make_event(log, "dad", {"type": "planner-goal", "goalId": "g1", "text": "dog", "by": "dad", "deleted": True}, clock() + 10)])
    clock.t += MIN
    p.tick()
    assert all(t.get("deleted") for t in tasks(log).values())
    assert plan_of(log)["status"] == "cancelled"


def test_children_never_get_adult_steps():
    log, clock = FakeLog(), Clock()
    family(log)
    p = Planner(log, Brain([Scripted([("cook", {"goal": ["dinner_ready"], "date": None, "title": "Dinner"})])]), Dry(True), now=clock)
    add_goal(log, "cook")
    p.tick()
    accept(log, clock, by="kid")
    clock.t += MIN
    for _ in range(5):
        p.tick()
        for tid, t in tasks(log).items():
            if tid not in fold(log.all()).done:
                tick_done(log, clock, tid)
        clock.t += MIN
    roles = {"dad": "parent", "mum": "parent", "kid": "child"}
    for t in tasks(log).values():
        step = next(s for s in plan_of(log)["steps"] if s.get("taskId") == t["taskId"])
        if step["who"] == "adult":
            assert roles[t["assignee"]] == "parent"
    assert plan_of(log)["status"] == "done"


def test_validator_rules():
    lib = with_shop_actions(STARTER_ACTIONS)
    ok = {"name": "rake_leaves", "title": "Rake the leaves", "who": "anyone", "minutes": 30, "pre": ["at_home(p)"], "add": ["leaves_raked"]}
    assert validate_action(dict(ok), lib) == []
    assert any("too big" in e for e in validate_action({**ok, "minutes": 300}, lib))
    assert any("world decides" in e for e in validate_action({**ok, "add": ["dry_weather"]}, lib))
    assert any("already exists" in e for e in validate_action({**ok, "name": "walk_dog"}, lib))
    assert any("per-person" in e for e in validate_action({**ok, "who": "none"}, lib))


def test_names_round_trip():
    n = Names(["Dunstan", "Alex"])
    assert n.hide("Alex and dunstan cook") == "Person 2 and Person 1 cook"
    assert n.show("Person 2 helps Person 1") == "Alex helps Dunstan"
