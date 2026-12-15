"""The household action library, the validator for new actions, and the missing-fact check.

An action is a plain dict - the same shape the LLM is asked to produce and the shape stored in the family log as a
`planner-action` event when one is learned:

    {"name": "load_washing", "title": "Put a wash on", "who": "anyone", "minutes": 5,
     "pre": ["at_home(p)", "laundry_dirty", "have_washing_powder"],
     "add": ["wash_running"], "delete": ["laundry_dirty"]}

Facts:
    plain_fact     household-wide
    fact(p)        per person; p is whoever does the action
    have_<item>    in stock; buy_<item> / unpack_<item> are generated for any item a plan needs
Roles ("who"):
    anyone   any parent or child
    adult    parents only
    none     nobody: machine time or waiting (a wash cycle, drying)
"""

from __future__ import annotations

import re
from copy import deepcopy

# Facts the world decides. The planner may depend on them; a new action may never claim to produce one.
EXTERNAL_FACTS = {"dry_weather", "car_available", "is_adult(p)", "can_drive(p)"}

STARTER_ACTIONS: list[dict] = [
    # shopping
    {"name": "write_shopping_list", "title": "Check the shopping list", "who": "anyone", "minutes": 5,
     "pre": ["at_home(p)"], "add": ["shopping_list_ready"]},
    {"name": "drive_to_shop", "title": "Drive to the shop", "who": "adult", "minutes": 15,
     "pre": ["at_home(p)", "can_drive(p)", "car_available", "shopping_list_ready"],
     "add": ["at_shop(p)"], "delete": ["at_home(p)"]},
    {"name": "walk_to_shop", "title": "Walk to the shop", "who": "adult", "minutes": 25,
     "pre": ["at_home(p)", "shopping_list_ready"], "add": ["at_shop(p)"], "delete": ["at_home(p)"]},
    {"name": "come_home", "title": "Head home from the shop", "who": "adult", "minutes": 20,
     "pre": ["at_shop(p)"], "add": ["at_home(p)"], "delete": ["at_shop(p)"]},
    # laundry
    {"name": "load_washing", "title": "Put a wash on", "who": "anyone", "minutes": 5,
     "pre": ["at_home(p)", "laundry_dirty", "have_washing_powder"],
     "add": ["wash_running"], "delete": ["laundry_dirty"]},
    {"name": "wash_cycle", "title": "Washing machine running", "who": "none", "minutes": 90,
     "pre": ["wash_running"], "add": ["laundry_wet"], "delete": ["wash_running"]},
    {"name": "hang_out_washing", "title": "Hang the washing out", "who": "anyone", "minutes": 15,
     "pre": ["at_home(p)", "laundry_wet", "dry_weather"], "add": ["drying_outside"], "delete": ["laundry_wet"]},
    {"name": "dry_outside", "title": "Washing drying outside", "who": "none", "minutes": 240,
     "pre": ["drying_outside", "dry_weather"], "add": ["dried_outside"], "delete": ["drying_outside"]},
    {"name": "bring_in_washing", "title": "Bring the washing in", "who": "anyone", "minutes": 10,
     "pre": ["at_home(p)", "dried_outside"], "add": ["laundry_dry"], "delete": ["dried_outside"]},
    {"name": "hang_on_airer", "title": "Hang the washing on the airer", "who": "anyone", "minutes": 15,
     "pre": ["at_home(p)", "laundry_wet"], "add": ["drying_inside"], "delete": ["laundry_wet"]},
    {"name": "dry_inside", "title": "Washing drying on the airer", "who": "none", "minutes": 720,
     "pre": ["drying_inside"], "add": ["dried_inside"], "delete": ["drying_inside"]},
    {"name": "take_down_from_airer", "title": "Take the washing off the airer", "who": "anyone", "minutes": 10,
     "pre": ["at_home(p)", "dried_inside"], "add": ["laundry_dry"], "delete": ["dried_inside"]},
    {"name": "fold_and_put_away", "title": "Fold and put the washing away", "who": "anyone", "minutes": 20,
     "pre": ["at_home(p)", "laundry_dry"], "add": ["laundry_done"], "delete": ["laundry_dry"]},
    # dog
    {"name": "feed_dog", "title": "Feed the dog", "who": "anyone", "minutes": 5,
     "pre": ["at_home(p)", "have_dog_food"], "add": ["dog_fed"]},
    {"name": "walk_dog", "title": "Walk the dog", "who": "anyone", "minutes": 40,
     "pre": ["at_home(p)"], "add": ["dog_walked"]},
    # kitchen and meals
    {"name": "tidy_kitchen", "title": "Tidy the kitchen", "who": "anyone", "minutes": 20,
     "pre": ["at_home(p)"], "add": ["kitchen_clean"]},
    {"name": "cook_dinner", "title": "Cook dinner", "who": "adult", "minutes": 60,
     "pre": ["at_home(p)", "have_ingredients", "kitchen_clean"], "add": ["dinner_ready"], "delete": ["kitchen_clean"]},
    {"name": "set_table", "title": "Set the table", "who": "anyone", "minutes": 10,
     "pre": ["at_home(p)"], "add": ["table_set"]},
    {"name": "invite_guests", "title": "Invite the guests", "who": "adult", "minutes": 5,
     "pre": [], "add": ["guests_invited"]},
    {"name": "hoover_living_room", "title": "Hoover the living room", "who": "anyone", "minutes": 20,
     "pre": ["at_home(p)"], "add": ["living_room_clean"]},
    {"name": "clean_bathroom", "title": "Clean the bathroom", "who": "adult", "minutes": 30,
     "pre": ["at_home(p)", "have_cleaning_spray"], "add": ["bathroom_clean"]},
    {"name": "make_up_spare_bed", "title": "Make up the spare bed", "who": "anyone", "minutes": 15,
     "pre": ["at_home(p)", "laundry_done"], "add": ["spare_bed_ready"]},
    # baby and house
    {"name": "pack_baby_bag", "title": "Pack the baby bag", "who": "adult", "minutes": 10,
     "pre": ["at_home(p)", "have_nappies"], "add": ["baby_bag_packed"]},
    {"name": "water_plants", "title": "Water the plants", "who": "anyone", "minutes": 10,
     "pre": ["at_home(p)"], "add": ["plants_watered"]},
    {"name": "put_bins_out", "title": "Put the bins out", "who": "anyone", "minutes": 5,
     "pre": ["at_home(p)"], "add": ["bins_out"]},
]

FACT_RE = re.compile(r"^[a-z][a-z0-9_]{0,48}(\(p\))?$")
NAME_RE = re.compile(r"^[a-z][a-z0-9_]{0,48}$")
MAX_PERSON_MINUTES = 60      # the "atomic" rule
MAX_WAIT_MINUTES = 24 * 60   # machine time / waiting may be longer
ROLES = ("anyone", "adult", "none")


def item_title(item: str) -> str:
    return item.replace("_", " ")


def shop_actions(item: str) -> list[dict]:
    """Buying puts the item in the shopper's bag; it counts as stock once they are home and put it away."""
    return [
        {"name": f"buy_{item}", "title": f"Buy {item_title(item)}", "who": "adult", "minutes": 3,
         "pre": ["at_shop(p)"], "add": [f"bagged_{item}(p)"], "delete": [], "shop": item},
        {"name": f"unpack_{item}", "title": f"Put the {item_title(item)} away", "who": "adult", "minutes": 1,
         "pre": ["at_home(p)", f"bagged_{item}(p)"], "add": [f"have_{item}"], "delete": [f"bagged_{item}(p)"]},
    ]


def stock_items(library: list[dict]) -> set[str]:
    """Every have_<item> any action needs."""
    return {f[len("have_"):] for a in library for f in a["pre"] if f.startswith("have_")}


def with_shop_actions(library: list[dict]) -> list[dict]:
    """The library plus buy/unpack actions for every stock item it mentions."""
    lib = [dict(a, delete=list(a.get("delete", []))) for a in library]
    names = {a["name"] for a in lib}
    for item in sorted(stock_items(lib)):
        for a in shop_actions(item):
            if a["name"] not in names:
                lib.append(a)
                names.add(a["name"])
    return lib


def merge_library(starter: list[dict], learned: list[dict]) -> list[dict]:
    """Learned actions (from the family log) override starter actions with the same name."""
    by = {a["name"]: deepcopy(a) for a in starter}
    for a in learned:
        if a.get("deleted"):
            by.pop(a.get("name"), None)
        else:
            by[a["name"]] = deepcopy(a)
    return list(by.values())


def validate_action(spec: dict, library: list[dict], must_add: str | None = None) -> list[str]:
    """Problems with a proposed action; an empty list means it is accepted."""
    errs: list[str] = []
    if not isinstance(spec, dict):
        return ["not a JSON object"]
    for key in ("name", "title", "who", "minutes", "pre", "add"):
        if key not in spec:
            errs.append(f"missing field '{key}'")
    if errs:
        return errs
    spec.setdefault("delete", [])
    for field in ("pre", "add", "delete"):
        if not isinstance(spec[field], list) or not all(isinstance(f, str) for f in spec[field]):
            return [f"{field} must be a list of fact names"]
    if not isinstance(spec["name"], str) or not NAME_RE.match(spec["name"]):
        errs.append(f"name '{spec['name']}' must be snake_case")
    elif any(a["name"] == spec["name"] for a in library):
        errs.append(f"an action called '{spec['name']}' already exists")
    if not isinstance(spec["title"], str) or not (2 <= len(spec["title"]) <= 60):
        errs.append("title must be a short phrase (2-60 characters)")
    if spec["who"] not in ROLES:
        errs.append("who must be anyone, adult or none")
    if isinstance(spec["minutes"], bool) or not isinstance(spec["minutes"], int) or spec["minutes"] < 1:
        errs.append("minutes must be a positive whole number")
    else:
        limit = MAX_WAIT_MINUTES if spec["who"] == "none" else MAX_PERSON_MINUTES
        if spec["minutes"] > limit:
            errs.append(f"{spec['minutes']} min is too big for one step (limit {limit}); split it into smaller actions")
    for field in ("pre", "add", "delete"):
        for f in spec[field]:
            if not FACT_RE.match(f):
                errs.append(f"bad fact name '{f}' in {field}")
            elif spec["who"] == "none" and f.endswith("(p)"):
                errs.append(f"'{f}' is per-person but who is none")
    if not spec["add"]:
        errs.append("the action must make at least one fact true")
    if set(spec["add"]) & EXTERNAL_FACTS:
        errs.append(f"cannot produce {sorted(set(spec['add']) & EXTERNAL_FACTS)}; the world decides those")
    if set(spec["pre"]) & set(spec["add"]):
        errs.append("a fact cannot be both a precondition and an effect")
    if must_add and must_add not in spec["add"]:
        errs.append(f"it was asked for to produce '{must_add}' but doesn't")
    return errs


def abstract(fact: str) -> str:
    """at_home(p3) -> at_home(p); plain facts unchanged."""
    return re.sub(r"\([a-z0-9_]+\)$", "(p)", fact)


def reachable_facts(library: list[dict], world: dict) -> set[str]:
    """Facts that could ever become true, ignoring deletes."""
    known = {abstract(f) for f in world["true"]}
    if any(p.get("adult") for p in world["people"].values()):
        known.add("is_adult(p)")
    if any(p.get("can_drive") for p in world["people"].values()):
        known.add("can_drive(p)")
    has_adult = "is_adult(p)" in known
    changed = True
    while changed:
        changed = False
        for a in library:
            if a["who"] == "adult" and not has_adult:
                continue
            if all(f in known for f in a["pre"]) and not set(a["add"]) <= known:
                known |= set(a["add"])
                changed = True
    return known


def missing_facts(library: list[dict], world: dict, goal: list[str]) -> dict:
    """Why a goal can't be reached.

    no_action_produces: nothing in the library makes it true -> ask the LLM for an action
    external_blockers:  the world has to change (weather, car) -> wait, or plan another way
    """
    known = reachable_facts(library, world)
    producers = {f for a in library for f in a["add"]}
    gaps: list[str] = []
    external: list[str] = []
    seen: set[str] = set()

    def walk(fact: str) -> None:
        if fact in known or fact in seen:
            return
        seen.add(fact)
        if fact in EXTERNAL_FACTS:
            external.append(fact)
            return
        if fact not in producers:
            gaps.append(fact)
            return
        for a in library:
            if fact in a["add"]:
                for pre in a["pre"]:
                    walk(pre)

    for g in goal:
        walk(abstract(g))
    return {"no_action_produces": gaps, "external_blockers": external}


def fact_vocabulary(library: list[dict]) -> list[str]:
    """Plain (not per-person, not external) facts an action can produce: what a goal can ask for."""
    out = set()
    for a in library:
        for f in a["add"]:
            if not f.endswith("(p)") and f not in EXTERNAL_FACTS and not f.startswith(("bagged_", "wash_running", "drying_", "dried_")):
                out.add(f)
    return sorted(out)
