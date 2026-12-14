# Work it out: the planner (0.21)

Say what you want done, in your own words ("friends round for dinner on Saturday"). The planner works out the steps:
what has to happen first, what to buy, what can happen at the same time and what needs a grown-up. Nothing happens
until a parent taps **Start this plan**. Then each step becomes an ordinary task on the right person's Today, but only
once everything before it is done, so nobody sees a wall of jobs. The home server's day planner fits each one into the
day like any other task.

Plan → **Work it out** (`/plan/work-it-out`).

## Pieces

| Piece | Where | Job |
| --- | --- | --- |
| The screen | `src/screens/plan/Planner.tsx` | Add a goal, see plans, start or stop one, planner settings. |
| Events and fold | `src/family/planner/` | `planner-*` events and `FamilyState.planner`. Plans from the server are shape-checked like travel events. |
| homeplanner | planner container (CT 107), `/opt/homeplanner`, service `homeplanner` | Reads the family log, works plans out, writes plans and tasks. Separate repository. |

## Events

All ordinary family events in the existing `events` table. No new tables, no schema change.

| Event | Written by | Holds |
| --- | --- | --- |
| `planner-goal` | app | The goal text, optional day, who asked. Latest wins per goalId; `deleted` stops it. |
| `planner-accept` | app | Accept or not now, for one `planId` (an answer to an older plan never accepts a newer one). |
| `planner-settings` | app | Who can drive; days the car is out. |
| `planner-plan` | server | Status (thinking, ready, active, blocked, failed, rejected, cancelled, done), steps with their order and state, hands-on minutes, a message. Latest wins per goalId. |
| `planner-action` | server | A kind of step the planner learned, kept so the next plan doesn't need the language model. |
| `task` | server | One per step, when it's due. Id `pl-<goalId>-<stepId>`, source `planner:<goalId>:<action>`, no coins, self-checked. |
| `shop-item` | server | Something a plan has to buy, added to the first shopping list if it isn't on it already. |

## How a plan is worked out

1. A language model turns the goal into facts that should be true at the end (`dinner_ready`, `table_set`). It never
   plans or schedules. The local model (Ollama) goes first; Gemini is only asked if the local answer fails the checks,
   and family names are swapped for "Person 1", "Person 2"... before anything leaves the house.
2. A symbolic planner (Unified Planning with Fast Downward) chains back through the household's actions to the
   quickest set of steps that gets there, given what's true now: who's home, who drives, the weather that day, and
   stock. **Stock is the shopping list**: anything on an open list counts as missing.
3. If no action produces a needed fact, the language model proposes one, a validator checks it (at most 60 minutes of
   hands-on time, sensible names, can't claim to control the weather), it's added, and the planner tries again, up to
   six rounds. That's how it finds prerequisites nobody wrote down.
4. If only the world is in the way (rain, no car), the plan is **blocked** with a plain message and retried hourly.

Steps with no person (a wash cycle, drying) run on their own: the next step comes out when the time is up.

## Limits

- It plans one goal at a time and doesn't weigh goals against each other; the day planner does the fitting-in.
- Stock is only as good as the shopping list. Something not on the list is assumed to be in the house, unless the
  planner learned about it (garden bags, say), in which case it is bought once before it counts.
- Weather beyond about two weeks counts as not dry, so plans far ahead may show as blocked until the forecast covers them.
- Private calendar events are never seen by the planner (it has no member keys).
