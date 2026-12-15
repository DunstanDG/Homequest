"""Fold the family event log into what the planner needs. Same rules as the app: latest upsert wins, `void` undoes."""

from __future__ import annotations

from dataclasses import dataclass, field

FOOD_AISLES = {"produce", "bakery", "meat", "dairy", "frozen", "cupboard", "drinks"}


@dataclass
class Family:
    members: dict[str, dict] = field(default_factory=dict)        # memberId -> member event
    tasks: dict[str, dict] = field(default_factory=dict)          # taskId -> latest task event
    done: dict[str, int] = field(default_factory=dict)            # taskId -> ts of a (not voided) task-done
    shop_lists: dict[str, dict] = field(default_factory=dict)
    shop_items: dict[str, dict] = field(default_factory=dict)
    goals: dict[str, dict] = field(default_factory=dict)          # goalId -> latest planner-goal
    plans: dict[str, dict] = field(default_factory=dict)          # goalId -> latest planner-plan
    decisions: dict[str, dict] = field(default_factory=dict)      # goalId -> latest planner-accept
    learned: dict[str, dict] = field(default_factory=dict)        # action name -> latest planner-action body
    settings: dict = field(default_factory=dict)                  # latest planner-settings
    cal: dict[str, dict] = field(default_factory=dict)            # calId -> latest cal event
    briefs: dict[str, dict] = field(default_factory=dict)         # day -> latest planner-brief
    answers: list[dict] = field(default_factory=list)             # planner-answer events, in order
    kits: dict[str, dict] = field(default_factory=dict)           # kit key -> latest planner-kit (learned prep lists)
    alerts: dict[str, int] = field(default_factory=dict)          # planner-alerted key -> ts (alerts already sent)

    def people(self) -> dict[str, dict]:
        """Active parents and children (babies and pets don't do steps)."""
        return {mid: m for mid, m in self.members.items() if m.get("active", True) and m.get("role") in ("parent", "child")}

    def open_shop_items(self) -> list[dict]:
        return [i for i in self.shop_items.values() if not i.get("done") and not i.get("deleted")]

    def default_list(self) -> str | None:
        live = [l for l in self.shop_lists.values() if not l.get("deleted")]
        return live[0]["listId"] if live else None


def fold(events: list[dict]) -> Family:
    f = Family()
    done_event: dict[str, str] = {}   # task-done event id -> taskId, so a void can undo it
    for e in events:
        t = e.get("type")
        if t == "member" and e.get("memberId"):
            f.members[e["memberId"]] = e
        elif t == "task" and e.get("taskId"):
            f.tasks[e["taskId"]] = e
        elif t == "task-done" and e.get("taskId"):
            f.done[e["taskId"]] = e["ts"]
            done_event[e["id"]] = e["taskId"]
        elif t == "void" and e.get("targetId") in done_event:
            f.done.pop(done_event[e["targetId"]], None)
        elif t == "shop-list" and e.get("listId"):
            f.shop_lists[e["listId"]] = e
        elif t == "shop-item" and e.get("itemId"):
            f.shop_items[e["itemId"]] = e
        elif t == "planner-goal" and e.get("goalId"):
            f.goals[e["goalId"]] = e
        elif t == "planner-plan" and e.get("goalId"):
            f.plans[e["goalId"]] = e
        elif t == "planner-accept" and e.get("goalId"):
            f.decisions[e["goalId"]] = e
        elif t == "planner-action" and isinstance(e.get("action"), dict) and e["action"].get("name"):
            f.learned[e["action"]["name"]] = {**e["action"], "deleted": bool(e.get("deleted"))}
        elif t == "planner-settings":
            f.settings = e
        elif t == "cal" and e.get("calId"):
            f.cal[e["calId"]] = e
        elif t == "planner-brief" and e.get("forDay"):
            f.briefs[e["forDay"]] = e
        elif t == "planner-answer" and e.get("occKey"):
            f.answers.append(e)
        elif t == "planner-kit" and e.get("key"):
            f.kits[e["key"]] = e
        elif t == "planner-alerted" and e.get("key"):
            f.alerts[e["key"]] = e["ts"]
    return f
