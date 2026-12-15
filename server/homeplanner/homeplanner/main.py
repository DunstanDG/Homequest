"""Run the planner: pull the family log, tick, sleep. Settings come from the environment (see deploy/env.example).

    python -m homeplanner.main            run forever
    python -m homeplanner.main --once     one pull and tick, then exit (for testing)
    python -m homeplanner.main --check    check the settings and connections, then exit

Logs record counts and outcomes only, never goal text, titles or names (the same rule as the home server).
Each tick: goals (engine.py), then briefs, steps into tasks, alerts and learning (scheduler.py).
A tiny health endpoint answers GET /health on HEALTH_PORT (default 8795) with the last tick time.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer

from . import __version__
from .engine import Planner
from .llm import Brain, Capacity, Gemini, Ollama
from .notify import Push
from .scheduler import Scheduler
from .supa import EventLog
from .world import Weather

log = logging.getLogger("homeplanner")
STATE = {"lastTick": 0, "lastError": None, "version": __version__}


def env(name: str, default: str | None = None) -> str | None:
    v = os.environ.get(name, default)
    return v.strip() if isinstance(v, str) else v


def build() -> tuple[EventLog, Planner, Scheduler]:
    missing = [n for n in ("SUPABASE_URL", "SUPABASE_ANON_KEY", "FAMILY_KEY") if not env(n)]
    if missing:
        sys.exit(f"Missing settings: {', '.join(missing)} (see /etc/homeplanner/env)")
    tz = env("TZ_NAME", "Europe/London")
    events = EventLog(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), env("FAMILY_KEY"), tz)
    models = []
    if env("OLLAMA_URL"):
        models.append(Ollama(env("OLLAMA_URL"), env("OLLAMA_MODEL", "qwen3:30b"), float(env("OLLAMA_TIMEOUT", "360"))))
    if env("GEMINI_API_KEY"):
        models.append(Gemini(env("GEMINI_API_KEY"), (env("GEMINI_MODELS", "gemini-3.8-flash,gemini-3.1-flash-lite") or "").split(",")))
    brain = Brain(models, Capacity(float(env('OLLAMA_BUSY_MINUTES', '15')))) if models else None
    lat, lon = env("WEATHER_LAT"), env("WEATHER_LON")
    weather = Weather(float(lat) if lat else None, float(lon) if lon else None, tz)
    planner = Planner(events, brain, weather)
    push = Push(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), env("FAMILY_KEY")) if env("ALERTS", "on") != "off" else None
    sched = Scheduler(events, brain, push, planner.now, brief_at=env("BRIEF_AT", "19:00"), read_out=env("READ_OUT", "off") == "on")
    return events, planner, sched


class Health(BaseHTTPRequestHandler):
    def do_GET(self):  # noqa: N802
        if self.path != "/health":
            self.send_response(404)
            self.end_headers()
            return
        ok = time.time() - STATE["lastTick"] < 300
        body = json.dumps({"ok": ok, **STATE}).encode()
        self.send_response(200 if ok else 503)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):  # keep the journal quiet
        pass


def check(events: EventLog, planner: Planner, sched: Scheduler) -> int:
    ok = True
    try:
        n = events.pull()
        print(f"Supabase: OK, {n} family events")
    except Exception as e:
        ok = False
        print(f"Supabase: FAILED ({e})")
    if planner.brain is None:
        print("Language model: none set (OLLAMA_URL and/or GEMINI_API_KEY)")
        ok = False
    for m in (planner.brain.models if planner.brain else []):
        try:
            ans = m.ask('Reply with JSON only: {"ok": true}', {"type": "object", "properties": {"ok": {"type": "boolean"}}, "required": ["ok"]})
            print(f"{m.name}: OK" if ans.get("ok") is True else f"{m.name}: answered, but oddly")
        except Exception as e:
            ok = False
            print(f"{m.name}: FAILED ({type(e).__name__}: {e})")
    from .engine import Planner as _P  # noqa: F401
    from .solver import solve
    st, plan = solve([{"name": "a", "title": "A", "who": "anyone", "minutes": 1, "pre": [], "add": ["x"]}], {"people": {"m1": {"adult": True}}, "true": []}, ["x"])
    print("Fast Downward: OK" if plan else f"Fast Downward: FAILED ({st})")
    ok = ok and bool(plan)
    if sched.push:
        st = sched.push.check()
        print("Alerts (push): OK" if st == 200 else f"Alerts (push): FAILED ({st}) - is push set up in Supabase? See the app's docs/PUSH_NOTIFICATIONS.md")
    else:
        print("Alerts (push): off (ALERTS=off)")
    d = planner.weather.dry(events.day(int(time.time() * 1000)))
    print(f"Weather: {'not set' if planner.weather.lat is None else ('dry today' if d else 'not dry today' if d is False else 'unavailable')}")
    return 0 if ok else 1


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--once", action="store_true")
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args()
    logging.basicConfig(level=env("LOG_LEVEL", "INFO"), format="%(levelname)s %(name)s: %(message)s")
    events, planner, sched = build()
    if a.check:
        return check(events, planner, sched)
    if not a.once:
        port = int(env("HEALTH_PORT", "8795"))
        threading.Thread(target=HTTPServer(("0.0.0.0", port), Health).serve_forever, daemon=True).start()
    every = float(env("POLL_SECONDS", "20"))
    log.info("homeplanner %s starting", __version__)
    while True:
        try:
            events.pull()
            n = planner.tick() + sched.tick()
            if n:
                log.info("wrote %d events", n)
            STATE["lastTick"], STATE["lastError"] = time.time(), None
        except Exception as e:
            STATE["lastError"] = type(e).__name__
            log.warning("tick failed: %s", type(e).__name__)
        if a.once:
            return 0
        time.sleep(every)


if __name__ == "__main__":
    sys.exit(main())
