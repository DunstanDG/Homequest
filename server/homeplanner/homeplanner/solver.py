"""Compile the action library to Unified Planning, solve with Fast Downward, and turn the plan into steps.

A step is what the family sees and what becomes a HomeQuest task:
    {"stepId": "s3", "action": "buy_washing_powder", "title": "Buy washing powder", "who": "adult",
     "minutes": 3, "after": ["s2"], "suggested": "<memberId>", "shop": "washing_powder"}
"""

from __future__ import annotations

import logging
import re

log = logging.getLogger("homeplanner.solver")

_FACT_INST = re.compile(r"^([a-z0-9_]+)\(([A-Za-z0-9_\-]+)\)$")


def solve(library: list[dict], world: dict, goal: list[str], timeout: float = 30.0) -> tuple[str, list[dict]]:
    """Return (status, ordered actions [{action, person}]). Person is a member id or None."""
    import unified_planning as up
    from unified_planning.model.metrics import MinimizeActionCosts
    from unified_planning.shortcuts import BoolType, Fluent, InstantaneousAction, Object, OneshotPlanner, Problem, UserType

    up.shortcuts.get_environment().credits_stream = None
    person_t = UserType("Person")
    fluents: dict[str, Fluent] = {}

    def fl(fact: str) -> Fluent:
        per = fact.endswith("(p)")
        base = fact[:-3] if per else fact
        if base not in fluents:
            fluents[base] = Fluent(base, BoolType(), p=person_t) if per else Fluent(base, BoolType())
        return fluents[base]

    # Member ids can contain characters UP doesn't allow in names, so people are p0, p1, ...
    ids = list(world["people"])
    obj_of = {mid: Object(f"p{i}", person_t) for i, mid in enumerate(ids)}
    id_of = {f"p{i}": mid for i, mid in enumerate(ids)}

    problem = Problem("home")
    costs = {}
    for spec in library:
        if spec["who"] == "none":
            act = InstantaneousAction(spec["name"])
            p = None
        else:
            act = InstantaneousAction(spec["name"], p=person_t)
            p = act.parameter("p")
            if spec["who"] == "adult":
                act.add_precondition(fl("is_adult(p)")(p))

        def term(fact: str, p=p):
            f = fl(fact)
            return f(p) if fact.endswith("(p)") else f()

        for f in spec["pre"]:
            act.add_precondition(term(f))
        for f in spec["add"]:
            act.add_effect(term(f), True)
        for f in spec.get("delete", []):
            act.add_effect(term(f), False)
        problem.add_action(act)
        costs[act] = spec["minutes"]

    def abstract(f: str) -> str:
        m = _FACT_INST.match(f)
        return f"{m.group(1)}(p)" if m else f

    for f in list(world["true"]) + list(goal) + ["is_adult(p)", "can_drive(p)"]:
        fl(abstract(f))
    for f in fluents.values():
        problem.add_fluent(f, default_initial_value=False)
    problem.add_objects(obj_of.values())

    for mid, attrs in world["people"].items():
        if attrs.get("adult"):
            problem.set_initial_value(fluents["is_adult"](obj_of[mid]), True)
        if attrs.get("can_drive"):
            problem.set_initial_value(fluents["can_drive"](obj_of[mid]), True)

    def ground(fact: str):
        m = _FACT_INST.match(fact)
        if m:
            return fluents[m.group(1)](obj_of[m.group(2)])
        return fluents[fact]()

    for f in world["true"]:
        problem.set_initial_value(ground(f), True)
    for g in goal:
        problem.add_goal(ground(g))
    problem.add_quality_metric(MinimizeActionCosts(costs))

    # The optimal search finds the plan with the fewest total minutes; household problems are small enough.
    with OneshotPlanner(name="fast-downward-opt") as planner:
        try:
            result = planner.solve(problem, timeout=timeout)
        except TypeError:
            result = planner.solve(problem)
    status = result.status.name
    if result.plan is None:
        return status, []
    out = []
    for ai in result.plan.actions:
        person = id_of.get(str(ai.actual_parameters[0])) if ai.actual_parameters else None
        out.append({"action": ai.action.name, "person": person})
    return status, out


def to_steps(library: list[dict], plan: list[dict]) -> list[dict]:
    """Ordered plan -> steps with dependencies.

    A step depends on the most recent earlier step that produced one of its preconditions (for that person, for
    per-person facts), so the family can do independent steps in any order or at the same time.
    """
    by = {a["name"]: a for a in library}
    steps: list[dict] = []
    last: dict[str, str] = {}
    for i, item in enumerate(plan):
        spec = by[item["action"]]
        sid = f"s{i + 1}"

        def concrete(f: str) -> str:
            return f.replace("(p)", f"({item['person']})") if item["person"] else f

        after = sorted({last[concrete(f)] for f in spec["pre"] if concrete(f) in last}, key=lambda s: int(s[1:]))
        step = {"stepId": sid, "action": spec["name"], "title": spec.get("title") or spec["name"].replace("_", " "),
                "who": spec["who"], "minutes": int(spec["minutes"]), "after": after}
        if item["person"]:
            step["suggested"] = item["person"]
        if spec.get("shop"):
            step["shop"] = spec["shop"]
        steps.append(step)
        for f in spec["add"]:
            last[concrete(f)] = sid
    return steps
