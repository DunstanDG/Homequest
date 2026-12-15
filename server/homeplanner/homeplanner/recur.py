"""Calendar repeats, ported from the app's src/family/recur.ts so the planner sees the same occurrences.

School-day rules need the school pack, which the planner doesn't read: without it they fall back exactly as the
app does without one (school days = Monday to Friday, off days = weekends) and Week A/B items are left out.
"""

from __future__ import annotations

import calendar
from datetime import date, timedelta


def _d(ymd: str) -> date:
    return date.fromisoformat(ymd)


def _month_len(d: date) -> int:
    return calendar.monthrange(d.year, d.month)[1]


def occurs_on(rule: dict, start: str, day: str) -> bool:
    if day < start:
        return False
    if rule.get("until") and day > rule["until"]:
        return False
    n = max(1, round(rule.get("interval") or 1))
    s, d = _d(start), _d(day)
    freq = rule.get("freq")
    if freq == "daily":
        ok = (d - s).days % n == 0
    elif freq == "weekly":
        days = rule.get("byWeekday") or [s.weekday()]
        weeks = round(((d - timedelta(days=d.weekday())) - (s - timedelta(days=s.weekday()))).days / 7)
        ok = d.weekday() in days and weeks % n == 0
    elif freq == "monthly":
        months = (d.year - s.year) * 12 + (d.month - s.month)
        if months % n:
            return False
        ok = d.day == min(s.day, _month_len(d))
    elif freq == "yearly":
        if (d.year - s.year) % n:
            return False
        want = min(s.day, _month_len(d)) if (s.month == 2 and s.day == 29) else s.day
        ok = d.month == s.month and d.day == want
    else:
        return False
    if not ok:
        return False
    if rule.get("schoolDaysOnly") and d.weekday() > 4:
        return False
    if rule.get("offDaysOnly") and d.weekday() < 5:
        return False
    if rule.get("schoolWeek"):
        return False
    return True


def happens_on(ev: dict, day: str) -> bool:
    """Does this calendar item start on `day`? (Prep belongs to the first day of a multi-day item.)"""
    if ev.get("deleted") or not ev.get("date"):
        return False
    if day in (ev.get("exdates") or []):
        return False
    rule = ev.get("recur")
    if not rule:
        return ev["date"] == day
    return occurs_on(rule, ev["date"], day)
