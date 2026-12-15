"""The planner's loop over the family log.

A goal goes through:
    queued (the home server is busy; it'll be worked out by the morning) ->
    thinking -> ready (a plan to look at) -> active (accepted: steps become tasks as they come due) -> done
or  blocked (the world has to change first; retried every hour) / failed / rejected / cancelled.

Events the planner reads:   member, task, task-done, void, shop-list, shop-item,
                            planner-goal, planner-accept, planner-settings, planner-action
Events the planner writes:  planner-plan (latest wins per goalId), planner-action (learned actions),
                            task (one per step, when it is due), shop-item (things a plan has to buy)

Steps become tasks only when everything before them is done, so the family only sees the next things to do, and
the home server's day planner fits each one into the day like any other task.
"""

from __future__ import annotations

import json
import logging
import time
from copy import deepcopy
from datetime import date

from .library import STARTER_ACTIONS, fact_vocabulary, merge_library, missing_facts, shop_actions, stock_items, with_shop_actions
from .llm import Brain, Names
from .solver import solve, to_steps
from .state import Family, fold
from .supa import EventLog, make_event, uid
from .world import Weather, world_for

log = logging.getLogger("homeplanner.engine")

RETRY_BLOCKED_MS = 60 * 60_000
MAX_ROUNDS = 6
LIVE = {"queued", "thinking", "ready", "active", "blocked"}
DEADLINE_HOUR = 6  # non-urgent goals may wait for the local model until 06:00, then the cloud model is allowed

BLOCKER_WORDS = {
    "dry_weather": "a dry day",
    "car_available": "the car",
    "can_drive(p)": "someone who can drive",
    "is_adult(p)": "a grown-up",
}


def _person_minutes(steps: list[dict]) -> int:
    return sum(s["minutes"] for s in steps if s["who"] != "none")


class Planner:
    def __init__(self, events: EventLog, brain: Brain | None, weather: Weather, now=lambda: int(time.time() * 1000), solve_timeout: float = 30):
        self.log, self.brain, self.weather, self.now, self.solve_timeout = events, brain, weather, now, solve_timeout

    # ------------------------------------------------------------------ capacity and urgency

    def deadline(self, goal: dict) -> int:
        """When a goal must be worked out by. A goal for today or tomorrow is urgent; anything else can wait for
        the local model until 06:00 after it was asked (so it's ready for the morning)."""
        from datetime import datetime, timedelta
        today = self._today()
        tomorrow = (date.fromisoformat(today) + timedelta(days=1)).isoformat()
        if goal.get("date") and goal["date"] <= tomorrow:
            return goal["ts"]
        asked = datetime.fromtimestamp(goal["ts"] / 1000, self.log.tz)
        when = asked.replace(hour=DEADLINE_HOUR, minute=0, second=0, microsecond=0)
        if when <= asked:
            when += timedelta(days=1)
        return int(when.timestamp() * 1000)

    def allow_cloud(self, goal: dict) -> bool:
        return self.now() >= self.deadline(goal)

    def can_think(self, goal: dict) -> bool:
        if self.brain is None:
            return True  # work_out reports the missing model
        return self.brain.capacity.local_free() or (self.allow_cloud(goal) and self.brain.has_cloud())

    def _queued(self, goal: dict, actor: str, out: list[dict], plan: dict | None) -> None:
        if plan and plan.get("status") == "queued" and plan.get("goalTs") == goal["ts"]:
            return
        from datetime import datetime
        by = datetime.fromtimestamp(self.deadline(goal) / 1000, self.log.tz)
        msg = (f"The home server is busy. I'll have this worked out by {by.strftime('%H:%M')}"
               + ("" if by.date().isoformat() == self._today() else " tomorrow") + ", sooner if it frees up.")
        self._write_plan(actor, {"goalId": goal["goalId"], "planId": uid("pp"), "goalTs": goal["ts"], "status": "queued",
                                 "title": goal.get("text", "")[:60], "steps": [], "message": msg}, out)

    # ------------------------------------------------------------------ helpers

    def _today(self) -> str:
        return self.log.day(self.now())

    def _write_plan(self, actor: str, plan: dict, out: list[dict]) -> dict:
        # +1 (and +len(out)) keeps this after anything already written this pass, even with a frozen clock in tests.
        prev = max((e["ts"] for e in self.log.events.values() if e.get("type") == "planner-plan" and e.get("goalId") == plan.get("goalId")), default=0)
        when = max(self.now() + 1 + len(out), prev + 1)
        ev = make_event(self.log, actor, {"type": "planner-plan", **plan, "updatedAt": when}, when)
        out.append(ev)
        return ev

    @staticmethod
    def _same(a: dict, b: dict) -> bool:
        keys = ("status", "steps", "message", "title")
        return json.dumps({k: a.get(k) for k in keys}, sort_keys=True) == json.dumps({k: b.get(k) for k in keys}, sort_keys=True)

    def library(self, fam: Family) -> list[dict]:
        return with_shop_actions(merge_library(STARTER_ACTIONS, list(fam.learned.values())))

    # ------------------------------------------------------------------ the loop

    def tick(self) -> int:
        """One pass over every goal. Returns how many events were written."""
        fam = fold(self.log.all())
        written = 0
        for gid in list(fam.goals):
            out: list[dict] = []
            try:
                self._goal(fam, gid, out)
            except Exception:
                log.exception("goal handling failed")
            if out:
                self.log.push(out)
                written += len(out)
                fam = fold(self.log.all())
        return written

    def _goal(self, fam: Family, gid: str, out: list[dict]) -> None:
        goal = fam.goals[gid]
        plan = fam.plans.get(gid)
        actor = goal.get("by") or goal.get("learnerId")
        if goal.get("deleted"):
            if plan and plan.get("status") in LIVE:
                self._cancel(fam, plan, actor, out)
            return
        if plan is None or plan.get("goalTs") != goal["ts"] or plan.get("status") == "queued":
            if self.can_think(goal):
                self._think(fam, goal, actor, out, quiet=bool(plan and plan.get("status") == "queued"))
            else:
                self._queued(goal, actor, out, plan)
            return
        status = plan.get("status")
        if status == "thinking" and self.now() - plan["ts"] > 30 * 60_000:
            self._think(fam, goal, actor, out)  # a run that died part-way
            return
        if status == "blocked" and self.now() - plan["ts"] > RETRY_BLOCKED_MS:
            self._think(fam, goal, actor, out, quiet=True)
            return
        dec = fam.decisions.get(gid)
        if status == "ready" and dec and dec.get("planId") == plan.get("planId"):
            by = dec.get("by") or dec.get("learnerId")
            new = {k: v for k, v in plan.items() if k not in ("id", "ts", "day", "learnerId", "v", "type", "updatedAt")}
            if dec.get("decision") == "accept":
                new.update(status="active", acceptedBy=by, acceptedAt=dec["ts"])
                self._advance(fam, new, out)
                self._write_plan(by, new, out)
                log.info("plan accepted: %d steps", len(new["steps"]))
            else:
                new.update(status="rejected")
                self._write_plan(by, new, out)
            return
        if status == "active":
            new = deepcopy({k: v for k, v in plan.items() if k not in ("id", "ts", "day", "learnerId", "v", "type", "updatedAt")})
            self._advance(fam, new, out)
            if not self._same(new, plan) or out:
                self._write_plan(new.get("acceptedBy") or actor, new, out)

    # ------------------------------------------------------------------ thinking

    def _think(self, fam: Family, goal: dict, actor: str, out: list[dict], quiet: bool = False) -> None:
        gid = goal["goalId"]
        plan_id = uid("pp")
        base = {"goalId": gid, "planId": plan_id, "goalTs": goal["ts"], "title": goal.get("text", "")[:60], "steps": []}
        if not quiet:
            self.log.push([make_event(self.log, actor, {"type": "planner-plan", **base, "status": "thinking", "updatedAt": self.now()}, self.now())])
        result = self.work_out(fam, goal)
        if result.get("status") == "queued":
            self._queued(goal, actor, out, fam.plans.get(gid))
            return
        learned_events = [make_event(self.log, actor, {"type": "planner-action", "action": a, "goalId": gid, "model": result.get("model")}, self.now() + i)
                          for i, a in enumerate(result.pop("learned_actions", []))]
        out.extend(learned_events)
        self._write_plan(actor, {**base, **result}, out)
        log.info("goal worked out: %s, %d steps, %d new actions", result["status"], len(result.get("steps", [])), len(learned_events))

    def work_out(self, fam: Family, goal: dict) -> dict:
        """Goal text -> a plan dict (status, steps, message...). Never raises for an ordinary failure."""
        today = self._today()
        if self.brain is None:
            return {"status": "failed", "message": "No language model is set up on the planner."}
        names = Names([m.get("name", "") for m in fam.people().values()])
        library = self.library(fam)
        usual = stock_items(STARTER_ACTIONS)
        cloud = self.allow_cloud(goal)
        formal, model = self.brain.formalise(goal.get("text", ""), fact_vocabulary(library), today, names, allow_cloud=cloud)
        if not formal and self.brain.last_waiting:
            return {"status": "queued"}
        if not formal:
            return {"status": "failed", "message": "I couldn't turn that into something to plan. Try saying what should be true when it's done, like \"washing done and put away\"."}
        day = goal.get("date") or formal.get("date") or today
        if day < today:
            day = today
        facts = list(dict.fromkeys(formal["goal"]))
        learned: list[dict] = []
        title = (formal.get("title") or goal.get("text", ""))[:60]
        for _ in range(MAX_ROUNDS):
            world = world_for(fam, day, self.weather, stock_items(library), usual)
            status, raw = solve(library, world, facts, timeout=self.solve_timeout)
            if raw:
                steps = to_steps(library, raw)
                for s in steps:
                    s["state"] = "pending"
                return {"status": "ready", "title": title, "facts": facts, "date": day, "steps": steps, "minutes": _person_minutes(steps),
                        "model": model, "learned": [a["name"] for a in learned], "learned_actions": learned}
            why = missing_facts(library, world, facts)
            if status not in ("UNSOLVABLE_PROVEN", "UNSOLVABLE_INCOMPLETELY", "TIMEOUT"):
                log.warning("solver error: %s", status)
                return {"status": "failed", "title": title, "facts": facts, "message": "The planner hit an error working this out. Try again, and if it keeps happening, check the planner's log.",
                        "learned_actions": learned}
            if why["external_blockers"] and not why["no_action_produces"]:
                needs = " and ".join(sorted({BLOCKER_WORDS.get(f, f.replace("_", " ")) for f in why["external_blockers"]}))
                return {"status": "blocked", "title": title, "facts": facts, "date": day, "message": f"This needs {needs} on {self._nice(day)}. I'll look again every hour.",
                        "model": model, "learned": [a["name"] for a in learned], "learned_actions": learned}
            if not why["no_action_produces"]:
                return {"status": "failed", "title": title, "facts": facts, "message": "I couldn't find an order of steps that works.", "learned_actions": learned}
            for fact in why["no_action_produces"]:
                if fact.startswith("have_"):
                    library.extend(a for a in shop_actions(fact[5:]) if a["name"] not in {x["name"] for x in library})
                    continue
                action, amodel = self.brain.propose_action(fact, goal.get("text", ""), library, names, allow_cloud=cloud)
                if not action and self.brain.last_waiting:
                    return {"status": "queued"}
                if not action:
                    return {"status": "failed", "title": title, "facts": facts,
                            "message": f"I don't know how to get to \"{fact.replace('_', ' ')}\" yet, and the language model couldn't suggest a step I trust.",
                            "learned_actions": learned}
                action.setdefault("delete", [])
                action = {k: action[k] for k in ("name", "title", "who", "minutes", "pre", "add", "delete")}
                library.append(action)
                library = with_shop_actions(library)
                learned.append(action)
                log.info("learned an action from %s", amodel)
        return {"status": "failed", "title": title, "facts": facts, "message": "This needs more new kinds of step than I can work out at once.", "learned_actions": learned}

    @staticmethod
    def _nice(day: str) -> str:
        d = date.fromisoformat(day)
        return d.strftime("%a %-d %b")

    # ------------------------------------------------------------------ carrying it out

    def _assignee(self, fam: Family, plan: dict, step: dict) -> str:
        people = fam.people()
        by = plan.get("acceptedBy")
        sug = step.get("suggested")
        if step["who"] == "adult":
            for cand in (sug, by):
                if cand in people and people[cand].get("role") == "parent":
                    return cand
            parents = [m for m, p in people.items() if p.get("role") == "parent"]
            return parents[0] if parents else by
        return sug if sug in people else by

    def _advance(self, fam: Family, plan: dict, out: list[dict]) -> None:
        now, today = self.now(), self._today()
        steps = plan["steps"]
        by_id = {s["stepId"]: s for s in steps}
        actor = plan.get("acceptedBy")
        for _ in range(len(steps) + 1):
            changed = False
            for n, s in enumerate(steps):
                st = s.get("state", "pending")
                if st == "done":
                    continue
                deps = [by_id[d] for d in s.get("after", []) if d in by_id]
                if any(d.get("state") != "done" for d in deps):
                    continue
                if s["who"] == "none":
                    if st == "pending":
                        s["state"], s["readyAt"] = "running", max([d.get("doneAt", now) for d in deps] or [now])
                        changed = True
                    if now >= s["readyAt"] + s["minutes"] * 60_000:
                        s["state"], s["doneAt"] = "done", s["readyAt"] + s["minutes"] * 60_000
                        changed = True
                    continue
                if st == "pending":
                    tid = f"pl-{plan['goalId']}-{s['stepId']}"
                    who = self._assignee(fam, plan, s)
                    body = {"type": "task", "taskId": tid, "title": s["title"], "assignee": who, "kind": "chore", "part": "any",
                            "minutes": s["minutes"], "coins": 0, "check": "self",
                            "notes": f"Step {n + 1} of {len(steps)} for “{plan.get('title', '')}”",
                            "source": f"planner:{plan['goalId']}:{s['action']}"}
                    if plan.get("date", today) <= today:
                        body["date"] = today
                    out.append(make_event(self.log, actor or who, body, now + len(out)))
                    s.update(state="task", taskId=tid, assignee=who)
                    if s.get("shop"):
                        self._add_to_list(fam, s["shop"], actor or who, out)
                    changed = True
                elif st == "task":
                    tid = s.get("taskId")
                    task = fam.tasks.get(tid)
                    if tid in fam.done:
                        s.update(state="done", doneAt=fam.done[tid])
                        changed = True
                    elif task and task.get("deleted"):
                        s.update(state="done", doneAt=now, skipped=True)
                        changed = True
            if not changed:
                break
        if steps and all(s.get("state") == "done" for s in steps):
            plan["status"] = "done"

    def _add_to_list(self, fam: Family, item: str, actor: str, out: list[dict]) -> None:
        name = item.replace("_", " ")
        if any(name in (i.get("name", "").lower()) for i in fam.open_shop_items()):
            return
        list_id = fam.default_list()
        if not list_id:
            return
        out.append(make_event(self.log, actor, {"type": "shop-item", "itemId": uid("si"), "listId": list_id, "name": name.capitalize(),
                                                "aisle": "household", "done": False, "note": "Added by the planner"}, self.now() + len(out)))

    def _cancel(self, fam: Family, plan: dict, actor: str, out: list[dict]) -> None:
        for s in plan.get("steps", []):
            tid = s.get("taskId")
            task = fam.tasks.get(tid) if tid else None
            if task and tid not in fam.done and not task.get("deleted"):
                body = {k: v for k, v in task.items() if k not in ("id", "ts", "day", "learnerId", "v")}
                out.append(make_event(self.log, actor, {**body, "deleted": True}, self.now() + len(out)))
        new = {k: v for k, v in plan.items() if k not in ("id", "ts", "day", "learnerId", "v", "type", "updatedAt")}
        new["status"] = "cancelled"
        self._write_plan(actor, new, out)
