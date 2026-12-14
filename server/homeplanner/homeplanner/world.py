"""What is true right now, as far as the planner can tell.

- People: active parents (adults) and children, all assumed at home when planning starts.
- Drivers: planner-settings.drivers if set, else every parent. The car is available unless the plan's day is in
  planner-settings.carOut.
- Stock: have_<item> is true unless that item is on an open shopping list - the shopping list is the family's
  record of what's missing. have_ingredients is false while any food is on the list.
- Weather: Open-Meteo for the plan's day. Unknown weather counts as not dry, so plans never rely on a guess.
- A few facts are simply assumed (there is always washing to do).
"""

from __future__ import annotations

import json
import logging
import time
import urllib.request

from .library import item_title
from .state import FOOD_AISLES, Family

log = logging.getLogger("homeplanner.world")

ASSUMED = ["laundry_dirty"]


class Weather:
    def __init__(self, lat: float | None, lon: float | None, tz: str = "Europe/London"):
        self.lat, self.lon, self.tz = lat, lon, tz
        self.cache: dict[str, tuple[float, bool | None]] = {}

    def dry(self, day: str) -> bool | None:
        if self.lat is None or self.lon is None:
            return None
        hit = self.cache.get(day)
        if hit and time.time() - hit[0] < 3600:
            return hit[1]
        url = (f"https://api.open-meteo.com/v1/forecast?latitude={self.lat}&longitude={self.lon}"
               f"&daily=precipitation_sum,precipitation_probability_max&timezone={self.tz}&start_date={day}&end_date={day}")
        try:
            with urllib.request.urlopen(url, timeout=15) as r:
                d = json.loads(r.read())["daily"]
            rain = (d.get("precipitation_sum") or [None])[0]
            prob = (d.get("precipitation_probability_max") or [None])[0]
            val = None if rain is None else (rain < 1.0 and (prob is None or prob < 40))
        except Exception as e:  # beyond the 16-day forecast, offline...
            log.info("weather unavailable for %s: %s", day, type(e).__name__)
            val = None
        self.cache[day] = (time.time(), val)
        return val


def missing_items(fam: Family) -> set[str]:
    return {i.get("name", "").strip().lower() for i in fam.open_shop_items()}


def bought_before(fam: Family, item: str) -> bool:
    """Has a planner step ever put this item away? (Task source is planner:<goalId>:<action>.)"""
    return any(t.get("source", "").endswith(f":unpack_{item}") and tid in fam.done for tid, t in fam.tasks.items())


def world_for(fam: Family, day: str, weather: Weather, stock_items: set[str], usual_items: set[str] | None = None) -> dict:
    """usual_items: things a household normally has (the starter library's). Anything else - an item a learned
    action introduced - only counts as in stock once a plan has bought it."""
    people = fam.people()
    drivers = fam.settings.get("drivers")
    world: dict = {"people": {}, "true": list(ASSUMED)}
    for mid, m in people.items():
        adult = m.get("role") == "parent"
        can_drive = (mid in drivers) if isinstance(drivers, list) else adult
        world["people"][mid] = {"adult": adult, "can_drive": can_drive}
        world["true"].append(f"at_home({mid})")
    if any(p["can_drive"] for p in world["people"].values()) and day not in (fam.settings.get("carOut") or []):
        world["true"].append("car_available")
    if weather.dry(day):
        world["true"].append("dry_weather")

    missing = missing_items(fam)
    food_missing = any(i.get("aisle") in FOOD_AISLES for i in fam.open_shop_items())
    for item in stock_items:
        if item == "ingredients":
            if not food_missing:
                world["true"].append("have_ingredients")
            continue
        name = item_title(item)
        on_list = any(name in m or m in name for m in missing if m)
        usual = usual_items is None or item in usual_items
        if not on_list and (usual or bought_before(fam, item)):
            world["true"].append(f"have_{item}")
    return world
