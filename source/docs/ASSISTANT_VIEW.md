# The assistant view (0.23): a second front end

A calmer HomeQuest for parents and children, next to the classic one. It is a different set of screens on the same data,
actions, sync and notifications, in the same build. There are no new event types or tables. One server function changed
(see *Reminders during a countdown*).

**Turning it on:** More → Settings → **New look** (`/settings/view`), for a parent or a child. The choice is
`settings.view` on that phone only; missing means classic (`src/app/view.ts`).

**Trying it with made-up data:** `?demo=1&view=assistant`, or as a child `?demo=maya&view=assistant`.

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
| `/home/ahead`, `/home/month` | The week and the month | the calendar's items |
| `/home/make` | An open space, and what it's for | `freeSlots`, ideas, brain dump; writes a calendar entry or a dated task |
| `/home/family`, `/home/child/:id` | Everyone's day; one child's calendar and homework | homework tracker, `checkTask` |
| `/home/catchup` | Sunday: gather, the week, fun, jobs | round-table notes and suggestions, offers to help, votes, `completeSummit` |
| `/home/journey` | When to leave and what to catch | travel legs and their "on track?" replies |
| `/home/alerts` | What will buzz today, and which kinds should | this phone's notification choices, daily prefs |

Children have their own `/home`, `/home/morning`, `/home/evening` and `/home/family`, plus:

| Address | Screen | Reuses |
| --- | --- | --- |
| `/home/homework` | What's due, and a day for each | the same homework parents see |
| `/home/bits/:taskId` | One piece in small bits, with the countdown (parents can open it too) | a project named `hw-<taskId>` |
| `/home/play`, `/home/shop` | StudyQuest, coins, treats and the family goal | the classic games and `redeemTreat` |

Tabs are Today, Ahead, Family, Care, More for parents, and Today, Homework, Play, Family, More for children. Care, More,
Settings, the full calendar and the games are the shared screens in the new look's colours. All other addresses are unchanged, so
notification links still work.

Screens are in `src/screens/home/` (a lazy chunk, with its fonts inlined so it works offline). The logic is in
`src/family/home/` and is tested in `home.test.ts` and `family.test.ts`. Styles sit under `.hh`, or `html.hh-on` while one of its pages is
open, so classic screens can't be affected.

## Things to know

- **Nothing changes until the button at the bottom.** In both looks, choices start empty. "Later" leaves without saving.
- **Your three** and what the month step has asked about are kept on the phone (`settings.home`).
- **Splitting** replaces the task with a project and one ordinary task per step. Coins and any parent check go on the last
  step. Repeating jobs, private tasks and the home planner's steps can't be split here. The message afterwards has an Undo.
- **Homework in bits** leaves the homework as it is: same due day, coins and check. Finishing every bit doesn't hand it in;
  the child still says it's done, and that closes the project.
- **Good things for Sunday** are ordinary round-table notes that start with 🌟, so the classic screen shows them too.
- **Detentions** show on the child's page for parents and on the child's own Family page, when something on the calendar
  has "detention" in its title. No reason is shown. HomeQuest doesn't fetch them from a school system.
- **One phone at the catch-up.** Votes and notes are saved for the person whose name is tapped, on trust.
- **Suggested steps** send only the task's title and length to the breakdown function, and only when someone taps
  *Suggest the steps* or *Split*. Its notes are not sent. Without the function, people write their own steps.
- **Older phones** on 0.22 see all of this as ordinary tasks, projects, timers and check-ins.

## Reminders during a countdown

While someone's focus countdown is running, `send-notifications` keeps back their task, homework and check-in reminders
and sends them once it's done, paused or stopped. Appointments, travel, medicine, feeds and sleep still come through.
This needs the function deploying again: `supabase functions deploy send-notifications`. Until then reminders arrive as
they do now. It applies in both looks. Breaks and count-up timers don't hold anything back.

## The look on every screen (0.24)

While a phone uses the new look, `useNewLook` (`src/app/theme.ts`) puts classes on `<html>` and `src/newlook.css` styles
every other screen from them: Care, More, Settings, the calendar, Plan, School, Travel, the shop, the Parent area, sheets,
timers and StudyQuest. The screens and what they do are the same as in classic; classic gets none of the classes.

| Class | When |
| --- | --- |
| `nl` | the new look is on |
| `nl-kid` | a child is using the phone |
| `nl-dark` | from 18:00 to 04:00, whenever night mode is on, and always in the games |

- Use the colour tokens from `styles.css` in new CSS and it will work in both looks. Text on a filled button is
  `--on-accent`. `--fill-xp`, `--fill-good` and `--fill-warn` are for bars and rings, not words.
- The palettes are repeated in `screens/home/home.css` for the `/home` pages: change both.
- The Calm button and its sheet were removed in 0.24, in both looks. Text size, font, contrast, low stimulation and the
  rest are still at `/settings/calm`.

## Not in yet

Fetching detentions from school.
