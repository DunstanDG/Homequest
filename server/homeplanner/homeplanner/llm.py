"""The language-model side: turn a goal into facts, and propose an action for a missing fact.

The model never plans or schedules. Everything it returns is checked; a bad answer is sent back once with the
exact problems, then the next model is tried: the local Ollama model first, Gemini only if a key is set.

Before anything goes to Gemini, family members' names are swapped for "Person 1", "Person 2"... (as the round table
does) and swapped back in the answer.
"""

from __future__ import annotations

import json
import logging
import re
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import Callable

from .library import EXTERNAL_FACTS, FACT_RE, validate_action

log = logging.getLogger("homeplanner.llm")

GOAL_PROMPT = """You turn a household goal into the facts that must be true when it is done.
Today is {today}. The goal: "{goal}"

Known facts (prefer these, use the exact names): {vocab}

Rules:
- Pick 1 to 5 facts. Use a known fact whenever one fits.
- If nothing fits, invent a short snake_case fact for the outcome (for example "garden_tidy"); never describe steps.
- Never use these, the world decides them: {external}
- If the goal names a day or date, give it as YYYY-MM-DD in "date", otherwise null.
Reply with JSON only: {{"goal": ["fact", ...], "date": "YYYY-MM-DD" or null, "title": "a short name for the plan"}}"""

ACTION_PROMPT = """You are extending a household action library used by an automatic planner.
The planner cannot reach a goal because no action produces the fact: {fact}
The goal being planned: "{goal}"
Facts that already exist (use these names for preconditions where they fit): {facts}

Propose ONE realistic household action that makes '{fact}' true.
- "who": "anyone" (adults or children), "adult", or "none" (no person: machine time or waiting).
- "minutes": hands-on time, at most 60 unless who is "none". A bigger job needs a smaller action plus new preconditions.
- Per-person facts end in (p), like at_home(p). Things that must be bought are have_<item>, like have_garden_bags.
- Most jobs at home need at_home(p) as a precondition.
- Only add a precondition if it is genuinely needed first; each new one becomes another step.
- Never put these in "add": {external}
Reply with JSON only:
{{"name": "snake_case", "title": "Short imperative title", "who": "anyone|adult|none", "minutes": 20,
  "pre": ["at_home(p)", ...], "add": ["{fact}"], "delete": []}}"""

GOAL_SCHEMA = {
    "type": "object",
    "properties": {"goal": {"type": "array", "items": {"type": "string"}}, "date": {"type": ["string", "null"]}, "title": {"type": "string"}},
    "required": ["goal", "date", "title"],
}
ACTION_SCHEMA = {
    "type": "object",
    "properties": {
        "name": {"type": "string"}, "title": {"type": "string"}, "who": {"type": "string", "enum": ["anyone", "adult", "none"]},
        "minutes": {"type": "integer"}, "pre": {"type": "array", "items": {"type": "string"}},
        "add": {"type": "array", "items": {"type": "string"}}, "delete": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["name", "title", "who", "minutes", "pre", "add", "delete"],
}

YMD = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def check_goal(ans: dict) -> list[str]:
    errs = []
    if not isinstance(ans, dict) or not isinstance(ans.get("goal"), list):
        return ["reply must be an object with a 'goal' list"]
    facts = ans["goal"]
    if not 1 <= len(facts) <= 5:
        errs.append("goal must list 1 to 5 facts")
    for f in facts:
        if not isinstance(f, str) or not FACT_RE.match(f) or f.endswith("(p)"):
            errs.append(f"'{f}' is not a plain snake_case fact")
        elif f in EXTERNAL_FACTS:
            errs.append(f"'{f}' is decided by the world and can't be a goal")
    d = ans.get("date")
    if d is not None and not (isinstance(d, str) and YMD.match(d)):
        errs.append("date must be YYYY-MM-DD or null")
    if not isinstance(ans.get("title"), str) or not ans["title"].strip():
        errs.append("title must be a short phrase")
    return errs


@dataclass
class Names:
    """Swap family names for Person N and back."""
    names: list[str] = field(default_factory=list)

    def hide(self, text: str) -> str:
        for i, n in enumerate(sorted(self.names, key=len, reverse=True)):
            if n.strip():
                text = re.sub(rf"\b{re.escape(n)}\b", f"Person {self.names.index(n) + 1}", text, flags=re.I)
        return text

    def show(self, text: str) -> str:
        for i, n in enumerate(self.names):
            text = text.replace(f"Person {i + 1}", n)
        return text


def _post(url: str, body: dict, headers: dict, timeout: float) -> dict:
    req = urllib.request.Request(url, json.dumps(body).encode(), {"Content-Type": "application/json", **headers})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read())


def _parse_json(text: str) -> dict:
    text = text.strip()
    text = re.sub(r"^```(?:json)?|```$", "", text, flags=re.M).strip()
    m = re.search(r"\{.*\}", text, re.S)
    return json.loads(m.group(0) if m else text)


class Model:
    name = "model"
    cloud = False

    def ask(self, prompt: str, schema: dict) -> dict:  # pragma: no cover - interface
        raise NotImplementedError


class Ollama(Model):
    cloud = False

    def __init__(self, url: str, model: str, timeout: float = 360):
        self.url, self.model, self.timeout = url.rstrip("/"), model, timeout
        self.name = f"ollama:{model}"

    def ask(self, prompt: str, schema: dict) -> dict:
        body = {"model": self.model, "stream": False, "format": schema, "think": False,
                "options": {"temperature": 0.2}, "messages": [{"role": "user", "content": prompt}]}
        out = _post(f"{self.url}/api/chat", body, {}, self.timeout)
        return _parse_json(out["message"]["content"])


class Gemini(Model):
    cloud = True

    def __init__(self, key: str, models: list[str], timeout: float = 60):
        self.key, self.models, self.timeout = key, models, timeout
        self.name = f"gemini:{models[0]}"

    def ask(self, prompt: str, schema: dict) -> dict:
        last: Exception | None = None
        for model in self.models:
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
            body = {"contents": [{"role": "user", "parts": [{"text": prompt}]}],
                    "generationConfig": {"responseMimeType": "application/json", "temperature": 0.2}}
            try:
                out = _post(url, body, {"x-goog-api-key": self.key}, self.timeout)
                return _parse_json(out["candidates"][0]["content"]["parts"][0]["text"])
            except urllib.error.HTTPError as e:
                last = e
                if e.code in (429, 500, 502, 503, 504, 404):
                    continue  # busy, out of quota or not available: try the next model
                raise
        raise last or RuntimeError("no Gemini model answered")


class Capacity:
    """Is the local model free? A failure (busy, timeout, refused) marks it busy for a while; nothing waits on it."""

    def __init__(self, busy_minutes: float = 15, clock=None):
        import time as _t
        self.busy_until = 0.0
        self.busy_minutes = busy_minutes
        self.clock = clock or _t.time

    def local_free(self) -> bool:
        return self.clock() >= self.busy_until

    def mark_busy(self) -> None:
        self.busy_until = self.clock() + self.busy_minutes * 60


class Brain:
    """Ask each allowed model in turn; each gets one retry with its mistakes pointed out.

    The local model is skipped while Capacity says it's busy. Cloud models are only asked when the caller allows it
    (urgent work, or work past its deadline). `last_waiting` says whether the last call gave up only because the
    allowed models were busy, so the caller can queue the job instead of calling it failed.
    """

    def __init__(self, models: list[Model], capacity: Capacity | None = None):
        self.models = models
        self.capacity = capacity or Capacity()
        self.last_waiting = False

    def has_cloud(self) -> bool:
        return any(m.cloud for m in self.models)

    def _ask_checked(self, prompt: str, schema: dict, check: Callable[[dict], list[str]], names: Names, allow_cloud: bool = True) -> tuple[dict | None, str]:
        self.last_waiting = False
        tried_any = False
        held_back = False
        for m in self.models:
            if m.cloud and not allow_cloud:
                held_back = True
                continue
            if not m.cloud and not self.capacity.local_free():
                continue
            tried_any = True
            p = names.hide(prompt) if m.cloud else prompt
            for attempt in range(2):
                try:
                    ans = m.ask(p, schema)
                except Exception as e:  # network, timeout, busy, bad JSON
                    log.warning("model %s failed: %s", m.name, type(e).__name__)
                    if not m.cloud:
                        self.capacity.mark_busy()
                        self.last_waiting = True
                    break
                errs = check(ans)
                if not errs:
                    if m.cloud:
                        ans = json.loads(names.show(json.dumps(ans)))
                    self.last_waiting = False
                    return ans, m.name
                log.info("model %s answer rejected (%d problems)", m.name, len(errs))
                p = p + "\n\nYour last answer had these problems, fix them:\n- " + "\n- ".join(errs) + "\nLast answer: " + json.dumps(ans)[:1500]
        if not tried_any or held_back:
            self.last_waiting = True  # a model we're allowed to use later may still answer
        return None, ""

    def formalise(self, goal: str, vocab: list[str], today: str, names: Names, allow_cloud: bool = True) -> tuple[dict | None, str]:
        prompt = GOAL_PROMPT.format(today=today, goal=goal.replace('"', "'"), vocab=", ".join(vocab), external=", ".join(sorted(EXTERNAL_FACTS)))
        return self._ask_checked(prompt, GOAL_SCHEMA, check_goal, names, allow_cloud)

    def propose_action(self, fact: str, goal: str, library: list[dict], names: Names, allow_cloud: bool = True) -> tuple[dict | None, str]:
        facts = sorted({f for a in library for f in a["pre"] + a["add"]})
        prompt = ACTION_PROMPT.format(fact=fact, goal=goal.replace('"', "'"), facts=", ".join(facts), external=", ".join(sorted(EXTERNAL_FACTS)))
        return self._ask_checked(prompt, ACTION_SCHEMA, lambda a: validate_action(dict(a), library, must_add=fact), names, allow_cloud)

    def propose_kit(self, title: str, category: str, when: str, names: Names, allow_cloud: bool = True) -> tuple[dict | None, str]:
        from .kits import KIT_PROMPT, KIT_SCHEMA, check_kit
        prompt = KIT_PROMPT.format(title=title.replace('"', "'"), category=category or "other", when=f", {when}" if when else "")
        return self._ask_checked(prompt, KIT_SCHEMA, check_kit, names, allow_cloud)
