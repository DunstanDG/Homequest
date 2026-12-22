# The assistant view (0.23): a second front end

A calmer Today for parents, next to the classic one. It is a different set of screens on the same data, actions, sync
and notifications, in the same build. Nothing about it is stored for the family: no new events, tables or server work.

**Turning it on:** More → Settings → **New look for Today** (`/settings/view`). The choice is `settings.view` on that
phone only; missing means classic. Children always get classic for now (`src/app/view.ts`).

**Trying it with made-up data:** `?demo=1&view=assistant`.

## Where things are

| Address | Screen | Reuses |
| --- | --- | --- |
| `/` | Classic Today, or goes to `/home` when the new look is on | |
| `/today` | Classic Today, from either look | |
| `/home` | A sentence about the day, its shape, when to leave, the running timer, and one next thing | `tasksFor`, `nextUpOrder`, day plan, travel legs |
| `/home/morning` | Today, Week, Month, Your three | finishes the morning check-in |
| `/home/evening` | Today, Left over, Tomorrow, Ahead | finishes the evening check-in; Fresh start's moves; the Brief's answers; `planIdea` |
| `/home/split/:taskId` | Split a job into small steps and give each a day | the Projects breakdown; writes what Plan a thing writes |
| `/home/timer/:id` | The countdown | the classic timer events |

All other addresses are unchanged, so notification links still work. The tab bar only swaps where **Today** goes.

Screens are in `src/screens/home/` (a lazy chunk, with its fonts inlined so it works offline). The logic is in
`src/family/home/` and is tested in `home.test.ts`. Styles sit under `.hh`, or `html.hh-on` while one of its pages is
open, so classic screens can't be affected.

## Things to know

- **Nothing changes until the button at the bottom.** In both looks, choices start empty. "Later" leaves without saving.
- **Your three** and what the month step has asked about are kept on the phone (`settings.home`).
- **Splitting** replaces the task with a project and one ordinary task per step. Coins and any parent check go on the last
  step. Homework, repeating jobs, private tasks and the home planner's steps can't be split here.
- **Suggested steps** send only the task's title and length to the breakdown function, and only when someone taps
  *Suggest the steps* or *Split*. Its notes are not sent. Without the function, people write their own steps.
- **Older phones** on 0.22 see all of this as ordinary tasks, projects, timers and check-ins.

## Not in yet

The Family tab, the month calendar, the Sunday catch-up, children's own screens, and holding back other reminders while a
timer runs (that last one needs a change to the notification function).
