"""Push alerts, through the family's existing scheduled_notifications table (see the app's docs/PUSH_NOTIFICATIONS.md).

The planner only queues rows, exactly as the app does; the family's send-notifications Edge Function sends them and
applies the calm rules (daily caps, morning summary, quiet while someone has paused, bundling with `label`).

Tags follow the app's conventions so nothing doubles up:
    task:<taskId>             a step's "coming up" reminder: the same tag the app uses, so editing, finishing or
                              deleting the task in the app replaces or cancels it as usual
    planner-brief:<day>       "Tomorrow's brief is ready", one per parent (tag + ':' + memberId)
    planner-soon:<occKey>     a late addition: "Coming up" with its prep, one per parent
"""

from __future__ import annotations

import json
import logging
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

log = logging.getLogger("homeplanner.notify")

TASK_REMINDER_LEAD_MIN = 15


class Push:
    def __init__(self, url: str, anon_key: str, family_key: str, timeout: float = 20):
        self.base = url.rstrip("/") + "/rest/v1/scheduled_notifications"
        self.family, self.timeout = family_key, timeout
        self.headers = {"apikey": anon_key, "Authorization": f"Bearer {anon_key}", "x-family-key": family_key}

    def _req(self, method: str, url: str, body: list | None = None, extra: dict | None = None) -> int:
        data = json.dumps(body).encode() if body is not None else None
        h = {**self.headers, **(extra or {})}
        if data is not None:
            h["Content-Type"] = "application/json"
        try:
            with urllib.request.urlopen(urllib.request.Request(url, data, h, method=method), timeout=self.timeout) as r:
                return r.status
        except urllib.error.HTTPError as e:
            return e.code
        except (urllib.error.URLError, OSError) as e:  # offline: the alert is skipped, the tick carries on
            log.warning("alerts unreachable: %s", type(e).__name__)
            return 0

    def check(self) -> int:
        """HTTP status of reading the table with the family key (200 = alerts can be queued)."""
        return self._req("GET", f"{self.base}?select=id&limit=1")

    def cancel(self, tag: str, prefix: bool = False) -> None:
        q = urllib.parse.quote(tag + ("*" if prefix else ""), safe="")
        op = "like" if prefix else "eq"
        self._req("DELETE", f"{self.base}?tag={op}.{q}&family_key=eq.{urllib.parse.quote(self.family, safe='')}&sent_at=is.null")

    def schedule(self, tag: str, fire_at_ms: int, title: str, body: str, label: str | None = None, members: list[str] | None = None) -> None:
        """Replace any pending reminder with this tag. members=None: every device (like the app's task reminders)."""
        self.cancel(tag)
        if members is not None:
            self.cancel(tag + ":", prefix=True)
        when = datetime.fromtimestamp(fire_at_ms / 1000, timezone.utc).isoformat()
        rows = [{"family_key": self.family, "member_id": m, "fire_at": when, "title": title[:120], "body": body[:400],
                 "tag": tag if m is None else f"{tag}:{m}", "label": (label or body)[:120]} for m in (members if members is not None else [None])]
        if not rows:
            return
        status = self._req("POST", self.base, rows, {"Prefer": "return=minimal"})
        if status == 400:  # project without schema_v7 (no label column): same as the app, retry without it
            status = self._req("POST", self.base, [{k: v for k, v in r.items() if k != "label"} for r in rows], {"Prefer": "return=minimal"})
        if status >= 300:
            log.warning("queueing an alert failed: %s", status)


def task_reminder_at(at_ms: int, now_ms: int) -> int | None:
    """Same rule as the app's taskReminderAt: 15 minutes before, or at the time itself, or not at all."""
    lead = at_ms - TASK_REMINDER_LEAD_MIN * 60_000
    if lead > now_ms:
        return lead
    return at_ms if at_ms > now_ms else None
