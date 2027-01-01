"""The scheduled side of the planner: briefs, learning, steps into tasks, and alerts.

Every tick (cheap, no language model):
  - rebuild today's and tomorrow's briefs from the calendar and the family's answers; write one only if it changed
  - turn steps into tasks once they're within RELEASE_HOURS: the ones a parent said yes to, or every assumed one if
    the family chose "auto" (see brief.py). Take them back if they're skipped or the
    item is deleted. Each has the app's own "coming up" reminder (task:<taskId>)
  - at BRIEF_AT, send parents "Tomorrow's brief" if there's anything in it
  - fast lane: an item added for today, starting within FAST_HOURS, that no brief alert covered, gets one
    "Coming up" alert straight away

When there's capacity (language model):
  - learn prep lists for new kinds of item, most urgent first. The local model is used whenever it's free. The cloud
    model only for an item within URGENT_HOURS, or once the job is past its deadline (06:00 for tomorrow's items).

Alerts that went out are recorded as planner-alerted events, so a restart never repeats one.
"""

from __future__ import annotations

import logging
from datetime import date, datetime, time as dtime, timedelta

from .brief import build_brief, is_suggestion, next_day, prep_mode, same_brief, wanted
from .kits import match_kit
from .llm import Brain, Names
from .notify import Push, task_reminder_at
from .recur import happens_on
from .state import Family, fold
from .supa import EventLog, make_event

log = logging.getLogger("homeplanner.scheduler")

RELEASE_HOURS = 6
LOOKAHEAD_DAYS = 7
FAST_HOURS = 4
URGENT_HOURS = 12
MORNING_DEADLINE = dtime(6, 0)
PART_OF_DAY = [(12, "morning"), (17, "afternoon"), (24, "evening")]


def _part(hh: int) -> str:
    return next(p for h, p in PART_OF_DAY if hh < h)


class Scheduler:
    def __init__(self, events: EventLog, brain: Brain | None, push: Push | None, now, brief_at: str = "19:00", read_out: bool = False):
        self.log, self.brain, self.push, self.now = events, brain, push, now
        self.brief_at = dtime.fromisoformat(brief_at)
        self.read_out = read_out

    # ------------------------------------------------------------------ helpers

    def _local(self, ms: int | None = None) -> datetime:
        return datetime.fromtimestamp((ms if ms is not None else self.now()) / 1000, self.log.tz)

    def _parents(self, fam: Family) -> list[str]:
        return [m for m, p in fam.people().items() if p.get("role") == "parent"]

    def _actor(self, fam: Family) -> str:
        parents = self._parents(fam)
        return parents[0] if parents else "planner"

    def _alerted(self, fam: Family, key: str, out: list[dict]) -> bool:
        """True if already sent; otherwise records it as sent now."""
        if key in fam.alerts or any(e.get("type") == "planner-alerted" and e.get("key") == key for e in out):
            return True
        out.append(make_event(self.log, self._actor(fam), {"type": "planner-alerted", "key": key}, self.now() + len(out)))
        return False

    # ------------------------------------------------------------------ the tick

    def tick(self) -> int:
        fam = fold(self.log.all())
        if not fam.people():
            return 0
        out: list[dict] = []
        today = self._local().date().isoformat()
        tomorrow = next_day(today)
        # A week ahead, so early steps ("buy a present, 2 days before") are released on time; only today's and
        # tomorrow's briefs are written, each with the early steps that fall on it ("getting ready for later").
        days = [today]
        for _ in range(LOOKAHEAD_DAYS):
            days.append(next_day(days[-1]))
        allb = {d: build_brief(fam, d, self.now(), self.log.tz) for d in days}
        briefs = {}
        for day in (today, tomorrow):
            b = dict(allb[day])
            b["ahead"] = [{"occKey": i["occKey"], "title": i["title"], "day": d, "start": i.get("start"), "step": st}
                          for d in days if d > day for i in allb[d]["items"] for st in i["steps"]
                          if self._local(st["at"]).date().isoformat() == day]
            b["toCheck"] += sum(1 for a in b["ahead"] if is_suggestion(a["step"], b["prep"]))
            briefs[day] = b
            prev = fam.briefs.get(day)
            if not same_brief(prev, b):
                when = max(self.now() + len(out), (prev["ts"] + 1) if prev else 0)  # always after the brief it replaces
                out.append(make_event(self.log, self._actor(fam), {"type": "planner-brief", **b, "builtAt": self.now()}, when))
        self._release(fam, allb, out)
        self._alerts(fam, briefs, today, tomorrow, out)
        self._checkin_answers(fam, out)
        if out:
            self.log.push(out)
        learned = self._learn(fold(self.log.all()), today, tomorrow)
        return len(out) + learned

    # ------------------------------------------------------------------ steps into tasks

    def _release(self, fam: Family, briefs: dict, out: list[dict]) -> None:
        now = self.now()
        live: set[str] = set()
        for b in briefs.values():
            for item in b["items"]:
                start_ms = None
                if item.get("start"):
                    start_ms = int(datetime.combine(date.fromisoformat(b["forDay"]), dtime.fromisoformat(item["start"]), self.log.tz).timestamp() * 1000)
                for s in item["steps"]:
                    tid = s["taskId"]
                    task = fam.tasks.get(tid)
                    if not wanted(s, b["prep"]) or not s.get("assignee"):
                        continue
                    live.add(tid)
                    if tid in fam.done:
                        continue
                    if task and not task.get("deleted"):
                        if task.get("title") != s["title"]:
                            self._save_task(fam, task, s, item, out, retitle=True)
                        continue
                    ok_at = s.get("okAt", 0)
                    if task and task.get("deleted") and ok_at <= task["ts"]:
                        continue  # someone deleted it in the app: leave it be, unless they've said yes since
                    too_late = (start_ms is not None and now > start_ms) or now > s["at"] + 3 * 3_600_000
                    if too_late and ok_at > s["at"] and now <= (start_ms if start_ms is not None else ok_at + 3 * 3_600_000):
                        s, too_late = {**s, "at": now}, False  # said yes after its usual time: still wanted, so do it now
                    if s["at"] - RELEASE_HOURS * 3_600_000 <= now and not too_late:
                        self._save_task(fam, None, s, item, out)
        # steps that were released and are no longer wanted (skipped, or the calendar item went away)
        for tid, task in fam.tasks.items():
            if tid.startswith("pb-") and tid not in live and not task.get("deleted") and tid not in fam.done:
                if task.get("date", "9999") >= self._local().date().isoformat():
                    body = {k: v for k, v in task.items() if k not in ("id", "ts", "day", "learnerId", "v")}
                    out.append(make_event(self.log, self._actor(fam), {**body, "deleted": True}, self.now() + len(out)))
                    if self.push:
                        self.push.cancel(f"task:{tid}")

    def _save_task(self, fam: Family, task: dict | None, s: dict, item: dict, out: list[dict], retitle: bool = False) -> None:
        at = self._local(s["at"])
        when = f" at {item['start']}" if item.get("start") else ""
        body = {"type": "task", "taskId": s["taskId"], "title": s["title"], "assignee": s["assignee"], "kind": "chore",
                "part": _part(at.hour), "date": at.date().isoformat(), "time": at.strftime("%H:%M"), "minutes": s["minutes"],
                "coins": 0, "check": "self", "notes": f"For {item['title']}{when}",
                "source": f"planner:brief:{item['occKey']}:{s['id']}"}
        if self.read_out:
            body["announce"] = True
        if task:
            body = {**{k: v for k, v in task.items() if k not in ("id", "ts", "day", "learnerId", "v")}, "title": s["title"]}
        out.append(make_event(self.log, s["assignee"], body, self.now() + len(out)))
        if self.push:
            fire = task_reminder_at(s["at"], self.now())
            if fire:
                self.push.schedule(f"task:{s['taskId']}", fire, "Coming up", s["title"], label=f"{s['title']} ({item['title']}{when})")

    # ------------------------------------------------------------------ alerts

    def _alerts(self, fam: Family, briefs: dict, today: str, tomorrow: str, out: list[dict]) -> None:
        if not self.push:
            return
        now_local = self._local()
        parents = self._parents(fam)
        # 1. Tomorrow's brief, once, at BRIEF_AT
        if now_local.time() >= self.brief_at:
            b = briefs[tomorrow]
            steps = [s for i in b["items"] for s in i["steps"] if wanted(s, b["prep"])]
            asks = [s for s in [s for i in b["items"] for s in i["steps"]] + [a["step"] for a in b["ahead"]] if is_suggestion(s, b["prep"])]
            if (b["items"] or b["checkins"] or asks) and not self._alerted(fam, f"brief:{tomorrow}", out):
                n = len(b["items"])
                title = f"Tomorrow: {n} thing{'s' if n != 1 else ''} on" if n else "Tomorrow's brief"
                checks = b["toCheck"]
                if asks:
                    body = f"{len(asks)} prep step{'s' if len(asks) != 1 else ''} suggested. Nothing is added until you say yes. Tap to choose."
                elif b["prep"] == "off":
                    body = "Tap to look it over."
                else:
                    body = (f"I've planned {len(steps)} step{'s' if len(steps) != 1 else ''}" + (f", {checks} to check" if checks else "") + ". Tap to look it over.")
                self.push.schedule(f"planner-brief:{tomorrow}", self.now(), title, body, label=title, members=parents)
                # covered by this brief: no separate "coming up" alerts for these tomorrow
                for i in b["items"]:
                    self._alerted(fam, f"soon:{i['occKey']}", out)
        # Today's items were covered by last night's brief (if one went out)
        if f"brief:{today}" in fam.alerts:
            for i in briefs[today]["items"]:
                ev = fam.cal.get(i["calId"])
                if ev and ev["ts"] <= fam.alerts[f"brief:{today}"]:
                    self._alerted(fam, f"soon:{i['occKey']}", out)
        # 2. Fast lane: something for today, starting soon, that no alert has covered
        b = briefs[today]
        for i in b["items"]:
            if not i.get("start"):
                continue
            start = datetime.combine(date.fromisoformat(today), dtime.fromisoformat(i["start"]), self.log.tz)
            mins = (start - now_local).total_seconds() / 60
            if 0 < mins <= FAST_HOURS * 60:
                todo = [s["title"] for s in i["steps"] if wanted(s, b["prep"]) and s.get("taskId") not in fam.done]
                asks = [s["title"] for s in i["steps"] if is_suggestion(s, b["prep"])]
                text = "; ".join(t for t in ("Before then: " + "; ".join(todo[:4]) if todo else "", "Suggested, tap to add: " + "; ".join(asks[:4]) if asks else "") if t)
                if text and not self._alerted(fam, f"soon:{i['occKey']}", out):
                    self.push.schedule(f"planner-soon:{i['occKey']}", self.now(), f"Coming up: {i['title']} at {i['start']}",
                                       text, label=f"{i['title']} at {i['start']}", members=parents)

    def _checkin_answers(self, fam: Family, out: list[dict]) -> None:
        """'Stop' on a goal check-in stops the goal (the engine then removes its open steps)."""
        for a in fam.answers:
            if a.get("occKey", "").startswith("checkin:") and a.get("answer") == "stop":
                gid = a["occKey"][8:]
                g = fam.goals.get(gid)
                if g and not g.get("deleted") and g["ts"] < a["ts"]:
                    body = {k: v for k, v in g.items() if k not in ("id", "ts", "day", "learnerId", "v")}
                    out.append(make_event(self.log, a.get("by") or a["learnerId"], {**body, "deleted": True}, self.now() + len(out)))

    # ------------------------------------------------------------------ learning, when there's capacity

    def _learn(self, fam: Family, today: str, tomorrow: str) -> int:
        """Learn prep lists for unknown kinds of item, soonest first. One per tick, so a tick never runs long."""
        if not self.brain or prep_mode(fam) == "off":
            return 0
        jobs = []
        for day in (today, tomorrow, next_day(tomorrow), next_day(next_day(tomorrow))):
            for ev in fam.cal.values():
                if not happens_on(ev, day):
                    continue
                key, items, source = match_kit(ev, fam.kits)
                if source != "unknown" or any(k == key for k, _ in jobs):
                    continue
                start = datetime.combine(date.fromisoformat(day), dtime.fromisoformat(ev["start"]) if ev.get("start") and not ev.get("allDay") else dtime(8, 0), self.log.tz)
                jobs.append((key, (ev, start)))
        if not jobs:
            return 0
        jobs.sort(key=lambda j: j[1][1])
        key, (ev, start) = jobs[0]
        now_local = self._local()
        hours = (start - now_local).total_seconds() / 3600
        deadline = datetime.combine(start.date(), MORNING_DEADLINE, self.log.tz)
        if deadline >= start:
            deadline = start - timedelta(hours=2)
        allow_cloud = hours <= URGENT_HOURS or now_local >= deadline
        if not self.brain.capacity.local_free() and not (allow_cloud and self.brain.has_cloud()):
            return 0
        names = Names([m.get("name", "") for m in fam.people().values()])
        when = f"{start.strftime('%A')}" + (f" at {ev['start']}" if ev.get("start") and not ev.get("allDay") else "")
        kit, model = self.brain.propose_kit(ev.get("title", ""), ev.get("category", ""), when, names, allow_cloud=allow_cloud)
        if not kit:
            return 0
        actor = self._actor(fam)
        self.log.push([make_event(self.log, actor, {"type": "planner-kit", "key": key, "title": ev.get("title", "")[:60], "items": kit["items"], "model": model}, self.now())])
        log.info("learned a prep list (%d steps) from %s", len(kit["items"]), model)
        return 1
