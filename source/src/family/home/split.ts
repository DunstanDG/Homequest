/**
 * Splitting a task into small steps (0.23). It writes what "Plan a thing" already does: a project, an activity per
 * step, and an ordinary task per step on its own day (see planThing.ts), so ticking, coins, Plan > Projects and older
 * versions of the app all understand it. The task that was split goes; its steps take its place.
 */
import type { AppEvent } from '@/engine/types'
import * as A from '../actions'
import { addDays, daysBetween } from '../dates'
import { makeEvent } from '@/engine/make'
import { saveDump } from '../planActions'
import { planTaskId } from '../planThing'
import * as PA from '../projectActions'
import { projectTree } from '../projects'
import type { FamilyState, MemberId, TaskEvent, Ymd } from '../types'

export interface SplitStep {
  title: string
  minutes: number
}

export type Pace = 'daily' | 'one-sitting'

/** Steps longer than this are worth offering to split again. */
export const BIG_STEP_MIN = 20

/** Only a plain one-off job can be split. Homework belongs to the school tracker, planner steps to the home server,
 * and a private task must never turn into a shared project (or be sent to the AI). */
export const canSplit = (t: TaskEvent): boolean =>
  !t.deleted && !t.dropped && !t.recur && !t.priv && !t.petLink && t.kind !== 'homework' && t.kind !== 'routine' && !t.source?.startsWith('planner:')

/** The day each step lands on: spread evenly up to the task's day, or one a day if it has none. */
export function stepDays(n: number, pace: Pace, today: Ymd, due?: Ymd): Ymd[] {
  const last = due && due > today ? due : undefined
  if (pace === 'one-sitting') return Array.from({ length: n }, () => last ?? today)
  if (!last) return Array.from({ length: n }, (_, i) => addDays(today, i))
  const span = daysBetween(today, last)
  return Array.from({ length: n }, (_, i) => addDays(today, n <= span + 1 ? i : Math.floor((i * (span + 1)) / n)))
}

const activityIdOf = (e: AppEvent): string => (e as unknown as { activityId: string }).activityId

/** The plan a step belongs to, and how far along it is. */
export function planOf(f: FamilyState, t: Pick<TaskEvent, 'source'>): { projectId: string; title: string; done: number; total: number } | undefined {
  if (!t.source?.startsWith('plan:')) return undefined
  const projectId = t.source.slice(5)
  const tree = projectTree(f, projectId)
  if (!tree || tree.project.deleted) return undefined
  return { projectId, title: tree.project.title, done: tree.stepsDone, total: tree.stepsTotal }
}

export function splitTask(actor: MemberId, f: FamilyState, t: TaskEvent, steps: readonly SplitStep[], days: readonly Ymd[], now = Date.now()): AppEvent[] {
  const clean = steps.map((s) => ({ title: s.title.trim(), minutes: s.minutes })).filter((s) => s.title)
  if (clean.length < 2 || !canSplit(t)) return []
  const out: AppEvent[] = []
  // A step of a plan is split where it is; anything else becomes a plan of its own.
  const parentId = t.source?.startsWith('plan:') && t.taskId.startsWith('plan-') ? t.taskId.slice(5) : undefined
  let projectId = parentId && f.activities[parentId] && !f.activities[parentId]!.deleted ? f.activities[parentId]!.projectId : undefined
  const inside = projectId ? parentId : undefined
  if (!projectId) {
    const p = PA.saveProject(actor, { title: t.title, goal: `${t.title}, one small step at a time.`, context: t.notes, ownerId: t.assignee, status: 'active' }, now)
    projectId = p.projectId
    out.push(...p.events)
  }
  const acts = PA.addActivities(actor, f, projectId, inside, clean, now + 1)
  out.push(...acts)
  acts.forEach((a, i) => {
    const last = i === acts.length - 1
    out.push(
      ...A.saveTask(
        actor,
        {
          taskId: planTaskId(activityIdOf(a)),
          title: clean[i]!.title,
          assignee: t.assignee,
          kind: 'chore',
          part: 'any',
          date: days[i],
          minutes: clean[i]!.minutes,
          // What the whole job was worth comes with its last step, checked the way the job was.
          coins: last ? t.coins : 0,
          check: last ? t.check : 'self',
          notes: `Part of “${t.title}”`,
          source: `plan:${projectId}`,
        },
        now + 100 + i,
      ),
    )
  })
  out.push(...A.deleteTask(actor, t, now + 500))
  // It came from the brain dump: the plan carries it now, so it doesn't turn up there again as something to do.
  const dump = t.source?.startsWith('dump:') ? f.dump[t.source.slice(5)] : undefined
  if (dump && !dump.deleted) out.push(...saveDump(actor, dump, { status: 'done', taskId: undefined }, now + 501))
  return out
}

/** Put a split back: the steps go, and the job returns as it was. `f` is the family as it is now. */
export function unsplit(actor: MemberId, f: FamilyState, original: TaskEvent, split: readonly AppEvent[], at = Date.now()): AppEvent[] {
  // The split's own events run up to half a second ahead: an undo tapped straight away still has to come after them.
  const now = Math.max(at, ...split.map((e) => e.ts + 1))
  const out: AppEvent[] = []
  let n = 0
  for (const e of split) {
    if (e.type === 'task' && e.taskId !== original.taskId) {
      const t = f.tasks[e.taskId]
      if (t && !t.deleted) out.push(...A.deleteTask(actor, t, now + n++))
    }
    if (e.type === 'activity') {
      const a = f.activities[e.activityId]
      if (a && !a.deleted) out.push(...PA.deleteActivity(actor, f, a, now + n++))
    }
    if (e.type === 'project') {
      const p = f.projects[e.projectId]
      if (p && !p.deleted) out.push(...PA.deleteProject(actor, f, p, now + n++))
    }
    if (e.type === 'dump') {
      const d = f.dump[e.itemId]
      if (d) out.push(...saveDump(actor, d, { status: 'open', taskId: original.taskId }, now + n++))
    }
  }
  const { type: _y, id: _i, ts: _t, day: _d, learnerId: _l, v: _v, ...body } = original
  out.push(makeEvent(actor, { type: 'task', ...body, deleted: undefined }, now + n + 10))
  return out
}
