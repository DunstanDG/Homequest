"""The brief: what's on for a day, the prep the planner has assumed, and goal check-ins.

Nothing in a brief needs the language model: it is rebuilt cheaply from the family log whenever the calendar or an
answer changes. Kits for new kinds of item are learned separately (see scheduler.py) and simply appear in the next
rebuild.

What happens to an assumed step nobody has answered is the family's choice (planner-settings.prep):
    ask     (default) it's only a suggestion: nothing becomes a task until a parent says yes
    auto    silence means yes: it goes ahead unless someone unticks it
    off     no assumed steps at all, and no learning; steps people add themselves still work
On the wire an unanswered step is "assumed" in both modes, and the brief carries `prep`, so older phones still show it.

Answers (planner-answer events, written by the app) are:
    skip    don't do this step              scope once (this occurrence) or always (every time, for this kind of item)
    keep    yes, this is right              (always: the step is no longer flagged as "new")
    change  do this instead (title, lead)   once or always
    add     an extra step                   once or always
    remove  take back an added step
Latest answer wins per step. "Always" answers apply to the kit key; "once" answers to one occurrence
(occKey = "<calId>|<day>") and win over "always" ones.
"""

from __future__ import annotations

import hashlib
import re
from datetime import date, timedelta
from zoneinfo import ZoneInfo

from .kits import DAYS_BEFORE, LEADS, due_at, match_kit
from .recur import happens_on
from .state import Family

STALL_DAYS = 3
CHECKIN_EVERY_DAYS = 7
MAX_TO_CHECK = 5
PREP_MODES = ("ask", "auto", "off")


def prep_mode(fam: Family) -> str:
    """Anything missing or unknown is "ask": the planner never creates tasks on a misread setting."""
    m = fam.settings.get("prep")
    return m if m in PREP_MODES else "ask"


def wanted(step: dict, mode: str) -> bool:
    """Should this step become a task?"""
    if step["state"] == "assumed":
        return mode == "auto"
    return step["state"] != "skipped"


def is_suggestion(step: dict, mode: str) -> bool:
    """Waiting for someone to say yes."""
    return mode == "ask" and step["state"] == "assumed"


def task_id_for(occ_key: str, item_id: str) -> str:
    h = hashlib.sha1(occ_key.encode()).hexdigest()[:10]
    return f"pb-{h}-{item_id}"[:120]


def _slug(text: str) -> str:
    s = "_".join(re.findall(r"[a-z0-9]+", text.lower()))[:40]
    return s if s and s[0].isalpha() else f"x_{s}"[:40]


def _who_does(fam: Family, ev: dict, who: str) -> str | None:
    people = fam.people()
    members = [m for m in (ev.get("members") or []) if m in people]
    parents = [m for m, p in people.items() if p.get("role") == "parent"]
    if who == "adult":
        mine = [m for m in members if people[m].get("role") == "parent"]
        return (mine or parents or [None])[0]
    return (members or parents or [None])[0]


def _answers_by_target(fam: Family) -> tuple[dict, dict]:
    """(always: {(kitKey, itemId): answer}, once: {(occKey, itemId): answer}); latest wins."""
    always: dict = {}
    once: dict = {}
    for a in fam.answers:
        item = a.get("itemId") or (_slug(a.get("title", "")) if a.get("answer") == "add" else None)
        if not item:
            continue
        if a.get("scope") == "always" and a.get("kitKey"):
            always[(a["kitKey"], item)] = a
        else:
            once[(a["occKey"], item)] = a
    return always, once


def _clean_lead(lead: str | None, default: str) -> str:
    return lead if (lead in LEADS or (lead and DAYS_BEFORE.match(lead))) else default


def occurrences(fam: Family, day: str) -> list[dict]:
    """Calendar items starting on `day`, earliest first (all-day items first)."""
    out = [e for e in fam.cal.values() if happens_on(e, day)]
    return sorted(out, key=lambda e: (not e.get("allDay", False) and bool(e.get("start")), e.get("start") or "", e.get("title", "")))


def build_brief(fam: Family, day: str, now: int, tz: ZoneInfo) -> dict:
    mode = prep_mode(fam)
    always, once = _answers_by_target(fam)
    items, unknown = [], []
    to_check = 0
    for ev in occurrences(fam, day):
        occ = f"{ev['calId']}|{day}"
        key, kit, source = match_kit(ev, fam.kits)
        if source == "none":
            continue
        if mode == "off":
            kit = []
        start = None if ev.get("allDay") else ev.get("start")
        steps: list[dict] = []
        for it in kit:
            steps.append({**it, "source": source})
        # added steps: always ones for this kind of item, then once ones for this occurrence
        for (k, iid), a in list(always.items()) + list(once.items()):
            target_ok = (k == key) if (k, iid) in always else (k == occ)
            if target_ok and a.get("answer") == "add" and not any(s["id"] == iid for s in steps):
                steps.append({"id": iid, "title": (a.get("title") or "").strip()[:60] or "Extra step", "who": a.get("who") if a.get("who") in ("anyone", "adult") else "anyone",
                              "minutes": 10, "lead": _clean_lead(a.get("lead"), "before"), "source": "added"})
        out_steps = []
        for s in steps:
            ans = once.get((occ, s["id"])) or always.get((key, s["id"]))
            state, title, lead = "assumed", s["title"], s["lead"]
            if ans:
                kind = ans.get("answer")
                if kind in ("skip", "remove"):
                    state = "skipped"
                elif kind == "change":
                    state, title = "changed", (ans.get("title") or title).strip()[:60]
                    lead = _clean_lead(ans.get("lead"), lead)
                elif kind == "add":
                    state = "added"
                elif kind == "keep":
                    state = "kept"
            check = s["source"] == "learned" and not always.get((key, s["id"])) and state == "assumed"
            if check or (mode == "ask" and state == "assumed"):
                to_check += 1
            at = due_at(lead, int(s.get("minutes", 10)), day, start, tz)
            out_steps.append({"id": s["id"], "title": title, "who": s.get("who", "anyone"), "minutes": int(s.get("minutes", 10)), "lead": lead,
                              "at": at, "assignee": _who_does(fam, ev, s.get("who", "anyone")), "state": state, "check": check,
                              "source": s["source"], "taskId": task_id_for(occ, s["id"]),
                              **({"okAt": ans["ts"]} if ans and state not in ("skipped", "assumed") else {})})
        if source == "unknown" and not out_steps and mode != "off":
            unknown.append({"occKey": occ, "calId": ev["calId"], "title": ev.get("title", ""), "kitKey": key, "start": start})
        items.append({"occKey": occ, "calId": ev["calId"], "title": ev.get("title", ""), "start": start, "end": None if ev.get("allDay") else ev.get("end"),
                      "allDay": bool(ev.get("allDay")), "members": ev.get("members") or [], "everyone": bool(ev.get("everyone")),
                      "kitKey": key, "kitSource": source, "steps": sorted(out_steps, key=lambda s: s["at"])})
    checkins = goal_checkins(fam, now)
    shown = to_check if mode == "ask" else min(to_check, MAX_TO_CHECK)  # when asking, every step needs its answer
    return {"forDay": day, "prep": mode, "items": items, "unknown": unknown, "checkins": checkins, "toCheck": shown + len(unknown) + len(checkins)}


def goal_checkins(fam: Family, now: int) -> list[dict]:
    """Active plans that have stalled, or long goals due their weekly check-in; not if answered 'keep' recently."""
    out = []
    answered = {}
    for a in fam.answers:
        if a.get("occKey", "").startswith("checkin:"):
            answered[a["occKey"][8:]] = a
    for gid, plan in fam.plans.items():
        goal = fam.goals.get(gid)
        if not goal or goal.get("deleted") or plan.get("status") != "active":
            continue
        last = answered.get(gid)
        if last and now - last["ts"] < CHECKIN_EVERY_DAYS * 86_400_000:
            continue
        steps = plan.get("steps", [])
        done = sum(1 for s in steps if s.get("state") == "done")
        last_progress = max([s.get("doneAt", 0) for s in steps if s.get("state") == "done"] + [plan.get("acceptedAt") or plan["ts"]])
        stalled = now - last_progress > STALL_DAYS * 86_400_000
        long_goal = bool(plan.get("date")) and plan["date"] > date.fromtimestamp(now / 1000).isoformat()
        if stalled or (long_goal and now - (plan.get("acceptedAt") or plan["ts"]) > CHECKIN_EVERY_DAYS * 86_400_000):
            q = "Nothing's moved for a few days. Still on?" if stalled else "Weekly check-in: still on track?"
            out.append({"goalId": gid, "title": plan.get("title") or goal.get("text", ""), "done": done, "total": len(steps), "question": q})
    return out


def same_brief(a: dict | None, b: dict) -> bool:
    if not a:
        return False
    keys = ("items", "unknown", "checkins", "toCheck", "ahead", "prep")
    return all(a.get(k) == b.get(k) for k in keys)


def next_day(day: str) -> str:
    return (date.fromisoformat(day) + timedelta(days=1)).isoformat()
