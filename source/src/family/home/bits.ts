/**
 * Homework in bits (0.23). Homework stays one piece in the school tracker (its due day, coins and check are untouched);
 * the bits are steps of a small project beside it, `hw-<taskId>`, ticked off one at a time. Doing every bit doesn't hand
 * the homework in: the child still says it's done.
 */
import type { AppEvent } from '@/engine/types'
import { planTaskId } from '../planThing'
import * as PA from '../projectActions'
import { activityTicked, projectTree } from '../projects'
import type { ActivityEvent, FamilyState, MemberId, TaskEvent } from '../types'
import type { SplitStep } from './split'

const PREFIX = 'hw-'
export const bitsProjectId = (taskId: string): string => `${PREFIX}${taskId}`

export interface Bit {
  a: ActivityEvent
  done: boolean
}

/** The bits, in order, with groups (a bit split again) opened out. Empty when the piece hasn't been split. */
export function bitsOf(f: FamilyState, taskId: string): Bit[] {
  const tree = projectTree(f, bitsProjectId(taskId))
  if (!tree || tree.project.deleted) return []
  const out: Bit[] = []
  const walk = (a: ActivityEvent) => {
    const n = tree.info.get(a.activityId)
    if (n?.isGroup) n.kids.forEach(walk)
    else out.push({ a, done: activityTicked(f, a) })
  }
  tree.roots.forEach(walk)
  return out
}

export function saveBits(actor: MemberId, f: FamilyState, t: TaskEvent, steps: readonly SplitStep[], now = Date.now()): AppEvent[] {
  const clean = steps.filter((s) => s.title.trim())
  if (t.kind !== 'homework' || t.priv || !clean.length || bitsOf(f, t.taskId).length) return []
  const projectId = bitsProjectId(t.taskId)
  const title = t.subject ? `${t.subject}: ${t.title}` : t.title
  return [...PA.saveProject(actor, { projectId, title, goal: `${title}, one bit at a time.`, ownerId: t.assignee, status: 'active' }, now).events, ...PA.addActivities(actor, f, projectId, undefined, clean, now + 1)]
}

/** A bit that's still too big becomes a few smaller ones, in its place. */
export const splitBit = (actor: MemberId, f: FamilyState, a: ActivityEvent, steps: readonly SplitStep[], now = Date.now()): AppEvent[] =>
  steps.filter((s) => s.title.trim()).length > 1 ? PA.addActivities(actor, f, a.projectId, a.activityId, steps, now) : []

/** The timer for a bit points at the bit, not the homework, so finishing it can't hand the whole piece in. */
export const bitTimerTaskId = planTaskId

/** The bit (and its homework) a timer is for, if it is for one. */
export function bitOfTimer(f: FamilyState, timerTaskId: string | undefined): { a: ActivityEvent; homeworkId: string } | undefined {
  if (!timerTaskId?.startsWith('plan-') || f.tasks[timerTaskId]) return undefined
  const a = f.activities[timerTaskId.slice(5)]
  return a && !a.deleted && a.projectId.startsWith(PREFIX) ? { a, homeworkId: a.projectId.slice(PREFIX.length) } : undefined
}

/** Once the piece is handed in, its bits leave the list of projects. */
export function closeBits(actor: MemberId, f: FamilyState, taskId: string, now = Date.now()): AppEvent[] {
  const p = f.projects[bitsProjectId(taskId)]
  if (!p || p.deleted || p.status === 'done') return []
  const { type: _y, id: _i, ts: _t, day: _d, learnerId: _l, v: _v, ...body } = p
  return PA.saveProject(actor, { ...body, status: 'done' }, now).events
}
