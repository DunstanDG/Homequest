"""The scheduled planner: briefs, corrections, steps into tasks, alerts, learning and capacity."""

from __future__ import annotations

from datetime import datetime
from zoneinfo import ZoneInfo

from homeplanner.engine import Planner
from homeplanner.llm import Brain, Capacity, Model
from homeplanner.recur import occurs_on
from homeplanner.scheduler import Scheduler
from homeplanner.state import fold
from homeplanner.supa import make_event

from test_engine import Dry, FakeLog, Scripted, family

TZ = ZoneInfo("Europe/London")


def ms(y, mo, d, h, mi=0):
    return int(datetime(y, mo, d, h, mi, tzinfo=TZ).timestamp() * 1000)


class Clock:
    def __init__(self, t):
        self.t = t

    def __call__(self):
        return self.t


class FakePush:
    def __init__(self):
        self.sent, self.cancelled = [], []

    def schedule(self, tag, fire_at_ms, title, body, label=None, members=None):
        self.sent.append({"tag": tag, "at": fire_at_ms, "title": title, "body": body, "members": members})

    def cancel(self, tag, prefix=False):
        self.cancelled.append(tag)


class Busy(Model):
    name, cloud = "ollama:busy", False

    def __init__(self):
        self.calls = 0

    def ask(self, prompt, schema):
        self.calls += 1
        raise RuntimeError("503 server busy")


def cal(log, cal_id, title, day, start=None, members=("kid",), ts=None, **extra):
    body = {"type": "cal", "calId": cal_id, "title": title, "date": day, "allDay": start is None, "members": list(members),
            "category": extra.pop("category", "activity"), "busy": True, **extra}
    if start:
        body["start"] = start
    log.push([make_event(log, "dad", body, ts or ms(2026, 12, 1, 9))])


def answer(log, clock, occ, item, ans, scope="once", kit=None, **extra):
    log.push([make_event(log, "dad", {"type": "planner-answer", "occKey": occ, "kitKey": kit, "itemId": item, "answer": ans, "scope": scope, "by": "dad", **extra}, clock())])


def prep(log, mode, ts):
    log.push([make_event(log, "dad", {"type": "planner-settings", "prep": mode}, ts)])


def setup(now, brain=None, mode="auto"):
    log, clock, push = FakeLog(), Clock(now), FakePush()
    family(log)
    if mode:
        prep(log, mode, ms(2026, 12, 1, 8))
    return log, clock, push, Scheduler(log, brain, push, clock)


def brief(log, day):
    return fold(log.all()).briefs[day]


def steps(b, title):
    return {s["id"]: s for i in b["items"] if i["title"] == title for s in i["steps"]}


# Wed 16 Dec 2026, 18:00. Swimming every Thursday at 17:30.
WED_6PM = ms(2026, 12, 16, 18)


def test_swimming_brief_release_and_alerts():
    log, clock, push, sched = setup(WED_6PM)
    cal(log, "swim", "Swimming", "2026-12-03", "17:30", recur={"freq": "weekly"})
    sched.tick()
    b = brief(log, "2026-12-17")
    st = steps(b, "Swimming")
    assert set(st) == {"pack_swim_bag", "pack_a_snack"}
    assert st["pack_swim_bag"]["at"] == ms(2026, 12, 16, 19, 30)  # the evening before
    assert st["pack_swim_bag"]["assignee"] == "kid"  # the person going packs their own bag
    assert st["pack_a_snack"]["at"] == ms(2026, 12, 17, 16, 55)   # shortly before
    tasks = fold(log.all()).tasks
    bag = st["pack_swim_bag"]["taskId"]
    assert bag in tasks and tasks[bag]["time"] == "19:30" and tasks[bag]["date"] == "2026-12-16"
    assert st["pack_a_snack"]["taskId"] not in tasks  # not within 6 hours yet
    rem = [p for p in push.sent if p["tag"] == f"task:{bag}"]
    assert rem and rem[0]["at"] == ms(2026, 12, 16, 19, 15)  # the app's own 15-minutes-before reminder
    assert not [p for p in push.sent if p["tag"].startswith("planner-brief")]

    clock.t = ms(2026, 12, 16, 19, 1)
    sched.tick()
    alerts = [p for p in push.sent if p["tag"] == "planner-brief:2026-12-17"]
    assert len(alerts) == 1 and alerts[0]["members"] == ["dad", "mum"] and alerts[0]["title"] == "Tomorrow: 1 thing on"
    sched.tick()
    assert len([p for p in push.sent if p["tag"].startswith("planner-brief")]) == 1  # never twice


def test_corrections_once_and_always():
    log, clock, push, sched = setup(WED_6PM)
    cal(log, "swim", "Swimming", "2026-12-03", "17:30", recur={"freq": "weekly"})
    sched.tick()
    occ = "swim|2026-12-17"
    bag = steps(brief(log, "2026-12-17"), "Swimming")["pack_swim_bag"]["taskId"]
    # Bag: already in the car, always. Snack: get lunch on the way instead, just this once.
    answer(log, clock, occ, "pack_swim_bag", "skip", scope="always", kit="swimming", note="already in the car")
    answer(log, clock, occ, "pack_a_snack", "change", title="Get lunch on the way", lead="on-the-way")
    clock.t += 60_000
    sched.tick()
    st = steps(brief(log, "2026-12-17"), "Swimming")
    assert st["pack_swim_bag"]["state"] == "skipped"
    assert st["pack_a_snack"]["title"] == "Get lunch on the way" and st["pack_a_snack"]["at"] == ms(2026, 12, 17, 17, 0)
    assert fold(log.all()).tasks[bag].get("deleted")  # the released task is taken back
    assert f"task:{bag}" in push.cancelled
    # Next week: the bag stays skipped (always), the snack is back to normal (once)
    clock.t = ms(2026, 12, 23, 18)
    sched.tick()
    st = steps(brief(log, "2026-12-24"), "Swimming")
    assert st["pack_swim_bag"]["state"] == "skipped" and st["pack_a_snack"]["title"] == "Pack a snack for after"


def test_adding_a_step():
    log, clock, push, sched = setup(WED_6PM)
    cal(log, "swim", "Swimming", "2026-12-03", "17:30", recur={"freq": "weekly"})
    answer(log, clock, "swim|2026-12-17", "add_goggles", "add", scope="always", kit="swimming", title="Find the goggles", lead="evening-before")
    sched.tick()
    st = steps(brief(log, "2026-12-17"), "Swimming")
    assert st["add_goggles"]["title"] == "Find the goggles" and st["add_goggles"]["state"] == "added"


def test_unknown_item_is_learned_and_flagged():
    model = Scripted([("Pottery club", {"items": [{"id": "pack_apron", "title": "Pack the apron", "who": "anyone", "minutes": 5, "lead": "evening-before"}]})])
    log, clock, push, sched = setup(WED_6PM, Brain([model]))
    cal(log, "pot", "Pottery club", "2026-12-17", "16:00")
    sched.tick()  # learns (local model free)
    sched.tick()  # rebuilds with the learned kit
    b = brief(log, "2026-12-17")
    st = steps(b, "Pottery club")
    assert st["pack_apron"]["check"] is True and b["toCheck"] >= 1
    assert "pottery_club" in fold(log.all()).kits
    answer(log, clock, "pot|2026-12-17", "pack_apron", "keep", scope="always", kit="pottery_club")
    clock.t += 1000
    sched.tick()
    assert steps(brief(log, "2026-12-17"), "Pottery club")["pack_apron"]["check"] is False


def test_busy_local_model_waits_unless_urgent():
    busy = Busy()
    cloud = Scripted([("Pottery", {"items": []})], cloud=True)
    log, clock, push, sched = setup(ms(2026, 12, 14, 10), Brain([busy, cloud], Capacity(15, clock=lambda: clock.t / 1000)))
    clock = sched.now
    cal(log, "pot", "Pottery club", "2026-12-17", "16:00")  # three days away: not urgent
    sched.tick()
    assert busy.calls == 1 and not cloud.asked and "pottery_club" not in fold(log.all()).kits
    sched.tick()
    assert busy.calls == 1  # left alone while marked busy
    clock.t = ms(2026, 12, 17, 6, 1)  # past its deadline (06:00 on the day): the cloud model may be used
    sched.tick()
    assert cloud.asked and fold(log.all()).kits["pottery_club"]["items"] == []


def test_fast_lane_for_late_additions():
    log, clock, push, sched = setup(ms(2026, 12, 17, 14))
    cal(log, "foot", "Football", "2026-12-17", "16:30", ts=ms(2026, 12, 17, 13, 50))
    sched.tick()
    soon = [p for p in push.sent if p["tag"].startswith("planner-soon:")]
    assert len(soon) == 1 and soon[0]["title"] == "Coming up: Football at 16:30" and "Pack the sports kit" in soon[0]["body"]
    sched.tick()
    assert len([p for p in push.sent if p["tag"].startswith("planner-soon:")]) == 1


def test_items_in_last_nights_brief_get_no_extra_alert():
    log, clock, push, sched = setup(ms(2026, 12, 16, 19, 5))
    cal(log, "foot", "Football", "2026-12-17", "16:30")
    sched.tick()  # brief alert for tomorrow
    clock.t = ms(2026, 12, 17, 13)
    sched.tick()
    assert not [p for p in push.sent if p["tag"].startswith("planner-soon:")]


def test_early_steps_show_as_getting_ready_and_release_on_time():
    log, clock, push, sched = setup(ms(2026, 12, 16, 12))
    cal(log, "party", "Birthday party", "2026-12-18", "14:00")
    sched.tick()
    b = brief(log, "2026-12-16")
    assert [a["step"]["title"] for a in b["ahead"]] == ["Buy a present"]  # 2 days before, 17:00 today
    tasks = fold(log.all()).tasks
    present = b["ahead"][0]["step"]["taskId"]
    assert tasks[present]["time"] == "17:00" and tasks[present]["assignee"] in ("dad", "mum")  # a grown-up job


def test_deleted_calendar_item_takes_its_steps_back():
    log, clock, push, sched = setup(WED_6PM)
    cal(log, "swim", "Swimming", "2026-12-17", "17:30")
    sched.tick()
    bag = steps(brief(log, "2026-12-17"), "Swimming")["pack_swim_bag"]["taskId"]
    cal(log, "swim", "Swimming", "2026-12-17", "17:30", deleted=True, ts=WED_6PM + 1000)
    clock.t += 2000
    sched.tick()
    assert fold(log.all()).tasks[bag].get("deleted")


def test_meals_and_work_need_no_prep():
    log, clock, push, sched = setup(WED_6PM)
    cal(log, "tea", "Tea", "2026-12-17", "17:30", category="meal")
    sched.tick()
    assert brief(log, "2026-12-17")["items"] == []


def test_goal_is_queued_while_busy_then_worked_out_by_morning():
    busy = Busy()
    cloud = Scripted([("washing", {"goal": ["laundry_done"], "date": None, "title": "Washing"})], cloud=True)
    log = FakeLog()
    family(log)
    clock = Clock(ms(2026, 12, 15, 21))
    p = Planner(log, Brain([busy, cloud], Capacity(15, clock=lambda: clock.t / 1000)), Dry(False), now=clock)
    log.push([make_event(log, "dad", {"type": "planner-goal", "goalId": "g1", "text": "washing", "by": "dad"}, clock())])
    p.tick()
    plan = fold(log.all()).plans["g1"]
    assert plan["status"] == "queued" and "by 06:00 tomorrow" in plan["message"]
    assert not cloud.asked
    n = len(log.events)
    p.tick()
    assert len(log.events) == n  # waiting quietly, no repeated messages
    clock.t = ms(2026, 12, 16, 6, 1)
    p.tick()
    assert fold(log.all()).plans["g1"]["status"] == "ready" and cloud.asked


def test_urgent_goal_uses_the_cloud_straight_away():
    busy = Busy()
    cloud = Scripted([("dinner", {"goal": ["dinner_ready"], "date": None, "title": "Dinner"})], cloud=True)
    log = FakeLog()
    family(log)
    clock = Clock(ms(2026, 12, 15, 15))
    p = Planner(log, Brain([busy, cloud], Capacity(15, clock=lambda: clock.t / 1000)), Dry(True), now=clock)
    log.push([make_event(log, "dad", {"type": "planner-goal", "goalId": "g1", "text": "dinner", "date": "2026-12-15", "by": "dad"}, clock())])
    p.tick()
    assert fold(log.all()).plans["g1"]["status"] == "ready"


def test_recurrence_matches_the_app():
    assert occurs_on({"freq": "weekly", "byWeekday": [0, 2]}, "2026-12-07", "2026-12-16")
    assert not occurs_on({"freq": "weekly", "interval": 2}, "2026-12-03", "2026-12-10")
    assert occurs_on({"freq": "weekly", "interval": 2}, "2026-12-03", "2026-12-17")
    assert occurs_on({"freq": "monthly"}, "2026-01-31", "2026-02-28")
    assert not occurs_on({"freq": "daily", "schoolDaysOnly": True}, "2026-12-01", "2026-12-19")  # a Saturday
    assert not occurs_on({"freq": "daily", "until": "2026-12-10"}, "2026-12-01", "2026-12-11")


def open_tasks(log):
    return {k: t for k, t in fold(log.all()).tasks.items() if k.startswith("pb-") and not t.get("deleted")}


def test_asks_by_default_and_only_approved_steps_become_tasks():
    log, clock, push, sched = setup(WED_6PM, mode=None)  # no setting at all
    cal(log, "swim", "Swimming", "2026-12-17", "17:30")
    sched.tick()
    b = brief(log, "2026-12-17")
    assert b["prep"] == "ask" and b["toCheck"] == 2
    assert not open_tasks(log) and not push.sent
    clock.t = ms(2026, 12, 16, 19, 1)
    sched.tick()
    assert "2 prep steps suggested" in push.sent[0]["body"]
    answer(log, clock, "swim|2026-12-17", "pack_swim_bag", "keep")
    clock.t += 60_000
    sched.tick()
    assert [t["title"] for t in open_tasks(log).values()] == ["Pack the swim bag"]
    clock.t = ms(2026, 12, 17, 17)  # the snack was never approved
    sched.tick()
    assert len(open_tasks(log)) == 1


def test_late_yes_is_added_now_but_not_once_the_item_has_started():
    log, clock, push, sched = setup(ms(2026, 12, 17, 9), mode="ask")
    cal(log, "swim", "Swimming", "2026-12-17", "17:30")
    sched.tick()
    answer(log, clock, "swim|2026-12-17", "pack_swim_bag", "keep")  # usual time was 19:30 last night
    clock.t += 60_000
    sched.tick()
    (t,) = open_tasks(log).values()
    assert t["date"] == "2026-12-17" and t["time"] == "09:01"
    clock.t = ms(2026, 12, 17, 18)
    answer(log, clock, "swim|2026-12-17", "pack_a_snack", "keep")
    clock.t += 1000
    sched.tick()
    assert len(open_tasks(log)) == 1


def test_switching_modes_takes_back_and_a_later_yes_brings_back():
    log, clock, push, sched = setup(WED_6PM)
    cal(log, "swim", "Swimming", "2026-12-17", "17:30")
    sched.tick()
    assert len(open_tasks(log)) == 1
    clock.t += 1000
    prep(log, "ask", clock.t)
    sched.tick()
    assert not open_tasks(log)
    clock.t += 10_000
    answer(log, clock, "swim|2026-12-17", "pack_swim_bag", "keep")
    sched.tick()
    (tid, t), = open_tasks(log).items()
    # deleted by hand in the app: stays deleted
    clock.t += 10_000
    body = {k: v for k, v in t.items() if k not in ("id", "ts", "day", "learnerId", "v")}
    log.push([make_event(log, "dad", {**body, "deleted": True}, clock.t)])
    clock.t += 1000
    sched.tick()
    assert tid not in open_tasks(log)


def test_off_suggests_and_learns_nothing_but_keeps_your_own_steps():
    model = Scripted([("Pottery club", {"items": []})])
    log, clock, push, sched = setup(WED_6PM, Brain([model]), mode="off")
    cal(log, "swim", "Swimming", "2026-12-17", "17:30")
    cal(log, "pot", "Pottery club", "2026-12-17", "16:00")
    answer(log, clock, "swim|2026-12-17", "add_goggles", "add", title="Find the goggles", lead="evening-before")
    sched.tick()
    b = brief(log, "2026-12-17")
    assert set(steps(b, "Swimming")) == {"add_goggles"} and b["toCheck"] == 0 and not b["unknown"]
    assert not model.asked and [t["title"] for t in open_tasks(log).values()] == ["Find the goggles"]


def test_early_suggestions_are_counted_and_late_additions_ask():
    log, clock, push, sched = setup(ms(2026, 12, 15, 19, 1), mode="ask")
    cal(log, "party", "Birthday party", "2026-12-18", "14:00")
    sched.tick()
    assert [p["tag"] for p in push.sent] == ["planner-brief:2026-12-16"] and "suggested" in push.sent[0]["body"]
    clock.t = ms(2026, 12, 17, 14)
    cal(log, "foot", "Football", "2026-12-17", "16:30", ts=clock.t - 1000)
    sched.tick()
    soon = [p for p in push.sent if p["tag"].startswith("planner-soon:")]
    assert len(soon) == 1 and soon[0]["body"].startswith("Suggested, tap to add: ") and not open_tasks(log)
