"""The family event log in Supabase, through PostgREST, exactly as the app talks to it (anon key + x-family-key).

The planner never needs the service-role key: it can read and add the family's events and nothing else.
"""

from __future__ import annotations

import json
import time
import urllib.request
import uuid
from datetime import datetime
from zoneinfo import ZoneInfo

PAGE = 500


class EventLog:
    def __init__(self, url: str, anon_key: str, family_key: str, tz: str = "Europe/London", timeout: float = 30):
        self.base = url.rstrip("/") + "/rest/v1/events"
        self.anon, self.family, self.tz, self.timeout = anon_key, family_key, ZoneInfo(tz), timeout
        self.cursor = 0
        self.events: dict[str, dict] = {}

    def _headers(self, extra: dict | None = None) -> dict:
        return {"apikey": self.anon, "Authorization": f"Bearer {self.anon}", "x-family-key": self.family, **(extra or {})}

    def pull(self) -> int:
        """Fetch everything new since the last pull. Returns how many events arrived."""
        n = 0
        while True:
            url = f"{self.base}?select=seq,body&seq=gt.{self.cursor}&order=seq.asc&limit={PAGE}"
            with urllib.request.urlopen(urllib.request.Request(url, headers=self._headers()), timeout=self.timeout) as r:
                rows = json.loads(r.read())
            for row in rows:
                body = row["body"]
                if isinstance(body, dict) and "id" in body:
                    self.events[body["id"]] = body
                    n += 1
                self.cursor = max(self.cursor, int(row["seq"]))
            if len(rows) < PAGE:
                return n

    def push(self, events: list[dict]) -> None:
        if not events:
            return
        rows = [{"id": e["id"], "family_key": self.family, "learner_id": e["learnerId"], "ts": e["ts"], "type": e["type"], "body": e} for e in events]
        req = urllib.request.Request(
            f"{self.base}?on_conflict=id", json.dumps(rows).encode(), method="POST",
            headers=self._headers({"Content-Type": "application/json", "Prefer": "resolution=ignore-duplicates,return=minimal"}))
        with urllib.request.urlopen(req, timeout=self.timeout):
            pass
        for e in events:
            self.events[e["id"]] = e

    def all(self) -> list[dict]:
        """Every event, in the app's replay order (ts, then id)."""
        return sorted(self.events.values(), key=lambda e: (e.get("ts", 0), e.get("id", "")))

    def day(self, ms: int) -> str:
        return datetime.fromtimestamp(ms / 1000, self.tz).strftime("%Y-%m-%d")


def uid(prefix: str) -> str:
    return f"{prefix}{int(time.time() * 1000):x}{uuid.uuid4().hex[:6]}"


def make_event(log_or_tz, actor: str, body: dict, now_ms: int, event_id: str | None = None) -> dict:
    """Same shape as the app's makeEvent: body + id, ts, day (local), learnerId (the acting member), v."""
    tz = log_or_tz.tz if isinstance(log_or_tz, EventLog) else ZoneInfo(log_or_tz)
    day = datetime.fromtimestamp(now_ms / 1000, tz).strftime("%Y-%m-%d")
    return {**body, "id": event_id or uid("e"), "ts": now_ms, "day": day, "learnerId": actor, "v": 1}
