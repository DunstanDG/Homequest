"""Prep lists ("kits"): what a calendar item usually needs doing beforehand, and when.

A kit item:
    {"id": "pack_swim_bag", "title": "Pack the swim bag", "who": "anyone", "minutes": 10, "lead": "evening-before"}

lead says when the step should happen:
    evening-before   19:30 the day before
    morning          07:30 on the day
    before           shortly before it starts (start - minutes - 30)
    on-the-way       30 minutes before it starts (things done while getting there, "get lunch on the way")
    days-before:N    17:00, N days before

Starter kits match on words in the title. Anything else is learned: the language model proposes a kit for a new
kind of item (overnight unless it's urgent), the family corrects it in the brief, and both are kept as planner-kit
events in the family log.
"""

from __future__ import annotations

import re
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

LEADS = ("evening-before", "morning", "before", "on-the-way")
DAYS_BEFORE = re.compile(r"^days-before:([1-7])$")
ITEM_ID = re.compile(r"^[a-z][a-z0-9_]{0,40}$")

STARTER_KITS: list[dict] = [
    {"key": "swimming", "words": ["swim", "swimming", "pool", "aqua"],
     "items": [{"id": "pack_swim_bag", "title": "Pack the swim bag", "who": "anyone", "minutes": 10, "lead": "evening-before"},
               {"id": "pack_a_snack", "title": "Pack a snack for after", "who": "anyone", "minutes": 5, "lead": "before"}]},
    {"key": "sport", "words": ["football", "rugby", "netball", "hockey", "cricket", "pe", "training", "match", "tennis", "athletics", "basketball"],
     "items": [{"id": "pack_sports_kit", "title": "Pack the sports kit", "who": "anyone", "minutes": 10, "lead": "evening-before"},
               {"id": "fill_water_bottle", "title": "Fill a water bottle", "who": "anyone", "minutes": 2, "lead": "before"}]},
    {"key": "music_lesson", "words": ["piano", "guitar", "violin", "drums", "cello", "flute", "music", "singing", "choir"],
     "items": [{"id": "pack_music", "title": "Pack music and instrument", "who": "anyone", "minutes": 5, "lead": "before"}]},
    {"key": "party", "words": ["party", "birthday"],
     "items": [{"id": "buy_a_present", "title": "Buy a present", "who": "adult", "minutes": 30, "lead": "days-before:2"},
               {"id": "wrap_and_card", "title": "Wrap the present and write a card", "who": "anyone", "minutes": 15, "lead": "evening-before"}]},
    {"key": "school_trip", "words": ["trip", "visit", "outing"],
     "items": [{"id": "check_the_letter", "title": "Check the trip letter (kit, money, times)", "who": "adult", "minutes": 5, "lead": "evening-before"},
               {"id": "pack_lunch", "title": "Pack a lunch", "who": "adult", "minutes": 10, "lead": "morning"}]},
    {"key": "appointment", "words": ["dentist", "doctor", "gp", "optician", "hospital", "clinic", "vet", "appointment"],
     "items": [{"id": "check_details", "title": "Check the time, place and anything to bring", "who": "adult", "minutes": 5, "lead": "evening-before"}]},
    {"key": "guests", "words": ["guests", "visitors", "staying", "dinner party", "round for"],
     "items": [{"id": "tidy_up", "title": "Tidy the living room", "who": "anyone", "minutes": 20, "lead": "morning"},
               {"id": "plan_food", "title": "Plan the food and check the shopping", "who": "adult", "minutes": 15, "lead": "days-before:2"}]},
]

SKIP_CATEGORIES = {"meal", "work"}


def kit_key(title: str) -> str:
    """A stable key for an unknown kind of item: its words, lower case, minus times and numbers."""
    words = re.findall(r"[a-z]+", title.lower())
    stop = {"the", "a", "an", "at", "to", "for", "with", "and", "of", "in", "on"}
    words = [w for w in words if w not in stop][:4]
    return "_".join(words) or "event"


def match_kit(ev: dict, learned: dict[str, dict]) -> tuple[str, list[dict], str]:
    """(kit key, items, source) for a calendar item. source: starter | learned | unknown | none."""
    title = (ev.get("title") or "").lower()
    if ev.get("category") in SKIP_CATEGORIES:
        return "", [], "none"
    key = kit_key(ev.get("title") or "")
    if key in learned and not learned[key].get("deleted"):
        return key, [dict(i) for i in learned[key].get("items", [])], "learned"
    words = set(re.findall(r"[a-z]+", title))
    for kit in STARTER_KITS:
        if any((w in words) if " " not in w else (w in title) for w in kit["words"]):
            return kit["key"], [dict(i) for i in kit["items"]], "starter"
    return key, [], "unknown"


def due_at(lead: str, minutes: int, day: str, start: str | None, tz: ZoneInfo) -> int:
    """When a step should happen, in ms."""
    d = date.fromisoformat(day)
    st = datetime.combine(d, time.fromisoformat(start), tz) if start else None

    def at(dd: date, hh: int, mm: int) -> datetime:
        return datetime.combine(dd, time(hh, mm), tz)

    m = DAYS_BEFORE.match(lead or "")
    if m:
        when = at(d - timedelta(days=int(m.group(1))), 17, 0)
    elif lead == "evening-before":
        when = at(d - timedelta(days=1), 19, 30)
    elif lead == "morning":
        when = at(d, 7, 30)
    elif lead == "on-the-way":
        when = (st - timedelta(minutes=30)) if st else at(d, 8, 0)
    else:  # before
        when = (st - timedelta(minutes=minutes + 30)) if st else at(d, 8, 0)
    if st and when > st:
        when = st - timedelta(minutes=minutes)
    return int(when.timestamp() * 1000)


def check_kit(ans: dict) -> list[str]:
    """Validate a kit the language model proposed: {"items": [...]} with 0 to 4 small, sensible steps."""
    if not isinstance(ans, dict) or not isinstance(ans.get("items"), list):
        return ["reply must be an object with an 'items' list"]
    errs = []
    if len(ans["items"]) > 4:
        errs.append("at most 4 items")
    for i in ans["items"]:
        if not isinstance(i, dict):
            errs.append("each item must be an object")
            continue
        if not isinstance(i.get("id"), str) or not ITEM_ID.match(i["id"]):
            errs.append(f"id '{i.get('id')}' must be snake_case")
        if not isinstance(i.get("title"), str) or not 3 <= len(i["title"]) <= 60:
            errs.append("title must be a short phrase")
        if i.get("who") not in ("anyone", "adult"):
            errs.append("who must be anyone or adult")
        if isinstance(i.get("minutes"), bool) or not isinstance(i.get("minutes"), int) or not 1 <= i["minutes"] <= 60:
            errs.append("minutes must be 1 to 60")
        if i.get("lead") not in LEADS and not DAYS_BEFORE.match(str(i.get("lead"))):
            errs.append(f"lead '{i.get('lead')}' must be one of {', '.join(LEADS)} or days-before:N")
    return errs


KIT_PROMPT = """A family's calendar has: "{title}" ({category}{when}).
List what usually needs doing BEFORE it so it goes smoothly: packing, buying, preparing. Not the event itself,
not travel, not reminders to attend. Many events need nothing: then reply with an empty list.
At most 4 items, each a small job of 1 to 60 minutes.
- "who": "anyone" (children can do it) or "adult"
- "lead": when to do it: "evening-before", "morning" (of the day), "before" (shortly before), "on-the-way", or "days-before:N" (N = 1 to 7)
Reply with JSON only: {{"items": [{{"id": "snake_case", "title": "Pack the ...", "who": "anyone", "minutes": 10, "lead": "evening-before"}}]}}"""

KIT_SCHEMA = {
    "type": "object",
    "properties": {"items": {"type": "array", "items": {"type": "object", "properties": {
        "id": {"type": "string"}, "title": {"type": "string"}, "who": {"type": "string", "enum": ["anyone", "adult"]},
        "minutes": {"type": "integer"}, "lead": {"type": "string"}}, "required": ["id", "title", "who", "minutes", "lead"]}}},
    "required": ["items"],
}
