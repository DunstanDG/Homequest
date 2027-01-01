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

# The brief (0.22): scheduled, not on demand

The planner shares the home server's language model with Hermes, Mail Radar and Hindsight, so it doesn't promise
instant answers. It works through a queue, ordered by urgency and by what the server can do right now, and hands the
family a **brief** to correct rather than a finished plan.

Plan → **Brief** (`/plan/brief`), Today and Tomorrow.

## What's in a brief

- **What's on:** each calendar item starting that day (meals and work are skipped), with the **prep steps** the planner
  has assumed: pack the swim bag the evening before, a snack just before, buy a present two days before a party.
- **Getting ready for later:** early steps for later items that fall on this day.
- **New to me:** a kind of item the planner hasn't seen. It learns a prep list (the language model proposes up to 4
  small steps, checked like everything else) and flags those steps **new** until someone says they look right.
- **Check-ins:** a started goal that hasn't moved for 3 days, or a long goal's weekly check-in: **Still on** or **Stop it**.

**Ask first, by default.** `planner-settings.prep` (bottom of the Brief, parents only, one choice for the family):

| `prep` | An unanswered step | Learning new kinds of item |
| --- | --- | --- |
| `ask` (or missing) | a suggestion: no task until a parent ticks it | yes |
| `auto` | silence means yes: becomes a task unless unticked | yes |
| `off` | no suggestions; only steps people add themselves | no |

Switching away from `auto` takes back unapproved tasks that aren't done yet. A step approved after its usual time is
added straight away, as long as the item hasn't started. Answers are
`planner-answer` events: skip, keep, change (new wording and when), add, for **just this time** (one occurrence) or
**always** (every item of that kind: "the swim bag lives in the car"). "Always" answers are how the brief asks less
over time. Children can see the brief; parents answer it.

## Steps become tasks, with the existing alerts

Within 6 hours of its time, a wanted step becomes an ordinary task (`pb-…` id, source `planner:brief:<occKey>:<step>`) on
the right person's Today: the person going does "anyone" steps (they pack their own bag), a parent does grown-up ones.
Unticking it later, or deleting the calendar item, takes the task back.

Alerts all go through the family's existing `scheduled_notifications` table, so the send function's calm rules apply
(daily caps, morning summary, quiet while paused, bundling):

| Alert | When | Tag | Opens |
| --- | --- | --- | --- |
| Step coming up | 15 minutes before the step | `task:<taskId>`, the app's own task reminder tag, so editing or finishing the task in the app replaces or cancels it | Today |
| Tomorrow's brief | `BRIEF_AT` (19:00), to each parent, if anything's on | `planner-brief:<day>:<member>` | Brief |
| Coming up (fast lane) | at once, for something added today that starts within 4 hours and no brief covered | `planner-soon:<occKey>:<member>` | Brief |

With `READ_OUT=on` the step tasks are also marked `announce`, so a read-out tablet or the speakers say them at their
time (docs/ANNOUNCEMENTS.md). Each alert is recorded as a `planner-alerted` event, so a restart never repeats one.

## Capacity and urgency

| Work | Local model (Ollama) | Cloud model (Gemini) |
| --- | --- | --- |
| Brief, steps, alerts | not needed | not needed |
| Learning a prep list | whenever it's free | only within 12 hours of the item, or after 06:00 on its day |
| A "Work it out" goal | whenever it's free | at once for a goal due today or tomorrow; otherwise from 06:00 after it was asked |

When the local model fails (busy, timeout) it's left alone for 15 minutes (`OLLAMA_BUSY_MINUTES`). A goal that has to
wait shows **queued** with the time it'll be ready by ("by 06:00 tomorrow, sooner if it frees up"). Names never go to
the cloud model (Person 1, Person 2…).

## Limits

- Prep timing is fixed per kind of lead (19:30 the evening before, 07:30 in the morning…).
- School-pack repeats (Week A/B, term dates) aren't read by the planner: school-day items fall back to Monday to Friday.
- "On the way" steps are timed 30 minutes before the start; the planner doesn't route a stop into the journey.
