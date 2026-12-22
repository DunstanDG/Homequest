/**
 * The Sunday catch-up (0.23): the family's weekly get-together on one phone. It reads the round table's notes, agenda and
 * suggestions, and writes only what those screens already do (notes, votes, plans, tasks, and the summit's "done").
 */
import type { AppEvent } from '@/engine/types'
import { dumpList, dumpState } from '../dump'
import { addDays } from '../dates'
import type { CalCtx } from '../calendar'
import { addRoundTableNote } from '../travel/actions'
import { notesFor } from '../travel/roundTable'
import type { RoundTableNoteEvent } from '../travel/types'
import type { DumpEvent, FamilyState, MemberId, TaskEvent, Ymd } from '../types'
import { timesFor } from './look'

/** A good thing to share is an ordinary round-table note that starts with a star, so every version of the app shows it. */
const STAR = '🌟 '
export const goodNote = (text: string): string => `${STAR}${text.trim()}`

export function gather(f: FamilyState, weekOf: Ymd): { good: RoundTableNoteEvent[]; raised: RoundTableNoteEvent[] } {
  const all = notesFor(f, weekOf)
  return { good: all.filter((n) => n.text.startsWith(STAR)), raised: all.filter((n) => !n.text.startsWith(STAR)) }
}
export const goodText = (n: Pick<RoundTableNoteEvent, 'text'>): string => n.text.slice(STAR.length)

/** Sharing tonight's best bit with the family: the note to add, or nothing if it's empty or already there. */
export function shareBest(f: FamilyState, memberId: MemberId, weekOf: Ymd, text: string): AppEvent[] {
  const t = goodNote(text)
  return !text.trim() || notesFor(f, weekOf).some((n) => n.learnerId === memberId && n.text === t) ? [] : addRoundTableNote(memberId, weekOf, t)
}

export type Job = { ref: string; title: string; minutes: number; dump: DumpEvent; task?: undefined } | { ref: string; title: string; minutes: number; task: TaskEvent; dump?: undefined }

/** Jobs with no day yet that anyone could pick up: shared brain-dump things, then undated tasks. Never a private one. */
export function jobsToShare(f: FamilyState, max = 6): Job[] {
  const dumps = dumpList(f, { show: 'open' })
    .filter((d) => dumpState(f, d) === 'open' && !d.priv && d.priority !== 'someday')
    .sort((a, b) => Number(b.priority === 'high') - Number(a.priority === 'high'))
    .map((dump): Job => ({ ref: `dump:${dump.itemId}`, title: dump.title, minutes: dump.minutes ?? 30, dump }))
  const tasks = Object.values(f.tasks)
    .filter((t) => !t.deleted && !t.dropped && !t.recur && !t.priv && !t.date && t.kind !== 'homework' && !f.done[`${t.taskId}|any`])
    .map((task): Job => ({ ref: `task:${task.taskId}`, title: task.title, minutes: task.minutes ?? 30, task }))
  return [...dumps, ...tasks].slice(0, max)
}

/** A day in the week for each job, spreading one person's jobs out and preferring days they have room. */
export function daysForJobs(ctx: CalCtx, weekOf: Ymd, jobs: readonly { ref: string; who: MemberId; minutes: number }[]): Record<string, Ymd> {
  const out: Record<string, Ymd> = {}
  const used = new Map<MemberId, Ymd[]>()
  const end = addDays(weekOf, 6)
  for (const j of jobs) {
    const mine = used.get(j.who) ?? []
    const free = timesFor(ctx, j.who, addDays(weekOf, -1), j.minutes, 7).map((t) => t.date).filter((d) => d <= end)
    const day = free.find((d) => !mine.includes(d)) ?? [0, 1, 2, 3, 4, 5, 6].map((n) => addDays(weekOf, n)).find((d) => !mine.includes(d)) ?? weekOf
    out[j.ref] = day
    used.set(j.who, [...mine, day])
  }
  return out
}
