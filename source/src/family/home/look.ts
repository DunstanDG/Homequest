/**
 * What the assistant view (/home, 0.23) works out from the family's data: the shape of the day, the headline, the next
 * journey, what to offer for "your three", an open space for something nice, and the one thing worth settling this
 * month. Pure: nothing here is stored or sent, and nothing needs the home server (it is only used when it's there).
 */
import { freeSlots, itemsBetween, itemsOn, peopleOf, type AgendaItem, type CalCtx, type FreeSlot, type TaskRow } from '../calendar'
import { configOf } from '../checkin/checkin'
import { addDays, dayName, daysBetween, endOfMonth, fromMin, hmOf, startOfMonth, toMin, weekday } from '../dates'
import { dumpList, dumpState } from '../dump'
import { openHomework } from '../homeworkCore'
import { EVENT_REMINDER_LEAD_MIN, TASK_REMINDER_LEAD_MIN } from '../notify'
import { dailyPrefsOf, dayPlanOf } from '../travel/daily'
import { legsFor, serverOn } from '../travel/travel'
import type { PlanBlock, TravelLeg } from '../travel/types'
import type { DumpEvent, FamilyState, Hm, MemberId, TaskEvent, Ymd } from '../types'

// ------------------------------------------------------------------ the shape of a day

/** fixed: has to happen then. do: a job. fun and together: the good bits. go: travelling. */
export type BandKind = 'fixed' | 'do' | 'fun' | 'together' | 'go'

export interface Band {
  key: string
  start: Hm
  end: Hm
  kind: BandKind
  title: string
}

const PLAN_KIND: Partial<Record<PlanBlock['kind'], BandKind>> = { travel: 'go', homework: 'do', task: 'do', cook: 'do', walk: 'do', care: 'do', meal: 'together' }

function kindOfItem(i: AgendaItem): BandKind {
  if (i.source === 'travel') return 'go'
  if (i.source === 'task' || i.source === 'routine' || i.source === 'house') return 'do'
  if (i.source === 'meal' || i.everyone) return 'together'
  if (i.source === 'cal' && i.category === 'social') return 'fun'
  return 'fixed'
}

const endOf = (i: Pick<AgendaItem, 'start' | 'end'>): Hm => {
  if (i.end && i.end > i.start!) return i.end
  const m = Math.min(24 * 60 - 1, toMin(i.start!) + 30)
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` as Hm
}

/** Someone's timed day, in order: the calendar, plus what the home server has planned around it when it has. */
export function bandsFor(ctx: CalCtx, m: MemberId, date: Ymd): Band[] {
  const f = ctx.family
  const out: Band[] = itemsOn(ctx, date, { members: [m] })
    .filter((i) => !i.allDay && i.start && !i.taskDone)
    .map((i) => ({ key: i.key, start: i.start!, end: endOf(i), kind: kindOfItem(i), title: i.title }))
  const overlaps = (b: PlanBlock) => out.some((x) => x.start < b.end && b.start < x.end)
  for (const b of dayPlanOf(f, m, date)?.blocks ?? []) {
    // Free time is shown by leaving it open. Anything already on the calendar wins over the plan's copy of it.
    if (b.kind === 'free' || overlaps(b)) continue
    out.push({ key: `plan:${b.start}:${b.title}`, start: b.start, end: b.end, kind: PLAN_KIND[b.kind] ?? 'fixed', title: b.title })
  }
  return out.sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end))
}

/** The next journey still to leave for today. */
export function nextJourney(f: FamilyState, m: MemberId, date: Ymd, now: number): TravelLeg | undefined {
  const t = hmOf(now)
  return legsFor(f, m, date)
    .filter((l) => l.leaveBy && l.leaveBy >= t)
    .sort((a, b) => a.leaveBy!.localeCompare(b.leaveBy!))[0]
}

// ------------------------------------------------------------------ the headline

export type DayPhase = 'morning' | 'day' | 'evening'

export const phaseOf = (now: number): DayPhase => {
  const h = new Date(now).getHours()
  return h >= 4 && h < 12 ? 'morning' : h >= 12 && h < 18 ? 'day' : 'evening'
}

export const NUMBER = ['No', 'One', 'Two', 'Three', 'Four', 'Five']
const count = (n: number, one: string, many = `${one}s`) => `${NUMBER[n] ?? n} ${n === 1 ? one : many}`

/** One plain sentence or two about the rest of the day. Never a list of what's late. */
export function headline(name: string, bands: readonly Band[], now: number): string {
  const t = hmOf(now)
  const phase = phaseOf(now)
  const on = bands.find((b) => b.start <= t && t < b.end && b.kind !== 'do')
  const later = bands.filter((b) => b.start > t && b.kind !== 'do')
  const next = later[0]
  if (phase === 'morning') {
    const trips = later.filter((b) => b.kind === 'go').length
    const things = later.filter((b) => b.kind === 'fixed' || b.kind === 'fun').length
    const eveningFree = !later.some((b) => b.end > '19:30')
    const what = trips ? `${count(trips, 'journey')} today` : things ? `${count(things, 'thing')} on today` : 'Nothing fixed today'
    return `Morning, ${name}. ${what}${(trips || things) && eveningFree ? ', then a free evening' : ''}.`
  }
  if (on) return `${on.title} until ${on.end}.`
  if (next) return phase === 'evening' ? `Free until ${next.start}. Then it’s ${next.title}.` : `You’re free until ${next.start}.`
  return phase === 'evening' ? 'That’s the day done. The rest is yours.' : 'Nothing else fixed today.'
}

// ------------------------------------------------------------------ the week and the month

const NOTABLE = new Set<AgendaItem['source']>(['cal', 'school-event', 'closure', 'birthday', 'arrival', 'house', 'club'])

export interface DayLine {
  date: Ymd
  bands: Band[]
  /** The things that make the day different, in a few words. */
  text: string
}

export function weekLines(ctx: CalCtx, m: MemberId, from: Ymd, days = 7): DayLine[] {
  const by = itemsBetween(ctx, from, addDays(from, days - 1), { members: [m], skipTasks: true })
  return Array.from({ length: days }, (_, n) => {
    const date = addDays(from, n)
    const titles = [...new Set((by[date] ?? []).filter((i) => NOTABLE.has(i.source)).map((i) => (i.start ? `${i.title}, ${i.start}` : i.title)))]
    const text = titles.length > 2 ? `${titles.slice(0, 2).join('. ')}. ${titles.length - 2} more` : titles.join('. ')
    const bands = bandsFor(ctx, m, date)
    // No event stands out, so say what the day is (work, school), not that it's empty.
    const usual = [...new Set(bands.filter((b) => b.kind === 'fixed').map((b) => b.title))].slice(0, 2).join('. ')
    return { date, bands, text: text || usual || 'Nothing fixed' }
  })
}

/** What's coming in the rest of the next month, after this week: a few lines, for orientation only. */
export function monthAhead(ctx: CalCtx, m: MemberId, today: Ymd, max = 4): { date: Ymd; title: string }[] {
  const out: { date: Ymd; title: string }[] = []
  const seen = new Set<string>()
  for (const [date, items] of Object.entries(itemsBetween(ctx, addDays(today, 7), addDays(today, 34), { members: [m], skipTasks: true })).sort(([a], [b]) => a.localeCompare(b))) {
    for (const i of items) {
      // Something that happens every week isn't news: once is enough.
      if (!NOTABLE.has(i.source) || seen.has(i.title) || (i.calId && ctx.family.cal[i.calId]?.recur?.freq === 'weekly')) continue
      seen.add(i.title)
      out.push({ date, title: i.title })
      if (out.length === max) return out
    }
  }
  return out
}

const WEEKEND = { start: '10:00', end: '18:00' } as const
const EVENING = { start: '19:00', end: '21:30' } as const

/** The next open space worth keeping for something nice: a weekend stretch first, otherwise an evening. */
export function openSpace(ctx: CalCtx, members: MemberId[], today: Ymd): FreeSlot | undefined {
  const from = addDays(today, 1)
  const weekend = freeSlots(ctx, { members, from, days: 7, minMinutes: 120, window: WEEKEND }).filter((s) => weekday(s.date) >= 5)
  const best = [...weekend].sort((a, b) => a.date.localeCompare(b.date) || b.minutes - a.minutes)[0]
  return best ?? freeSlots(ctx, { members, from, days: 7, minMinutes: 90, window: EVENING })[0]
}

/** A couple of open spaces this week, on different days: the weekend, and an evening. */
export function openSpaces(ctx: CalCtx, m: MemberId, today: Ymd, max = 2): FreeSlot[] {
  const evenings = freeSlots(ctx, { members: [m], from: today, days: 7, minMinutes: 90, window: EVENING })
  const weekend = freeSlots(ctx, { members: [m], from: addDays(today, 1), days: 7, minMinutes: 120, window: WEEKEND }).filter((s) => weekday(s.date) >= 5)
  const best = [...weekend].sort((a, b) => b.minutes - a.minutes || a.date.localeCompare(b.date))[0]
  const out: FreeSlot[] = best ? [best] : []
  // Tonight only counts if there's still time to plan it.
  for (const e of evenings) if (out.length < max && e.date !== today && !out.some((x) => x.date === e.date)) out.push(e)
  return out.sort((a, b) => a.date.localeCompare(b.date))
}

/** "Saturday afternoon", "Thursday evening". */
export function spaceName(s: Pick<FreeSlot, 'date' | 'start' | 'end'>): string {
  const part = s.start >= '17:00' ? ' evening' : s.end <= '13:00' ? ' morning' : s.start >= '12:00' ? ' afternoon' : ''
  return `${dayName(s.date, true)}${part}`
}

/** Where something sits in an open space: a film or a dinner at the end of it, anything else at the start. */
export function whenIn(s: Pick<FreeSlot, 'start' | 'end'>, what: { title: string; kind?: string }, minutes: number): { start: Hm; end: Hm } {
  const from = toMin(s.start)
  const to = toMin(s.end)
  const late = what.kind === 'movie' || what.kind === 'dinner' || /\b(night|dinner|film|movie|takeaway)\b/i.test(what.title)
  const start = late ? Math.max(from, to - minutes) : from
  return { start: fromMin(start), end: fromMin(Math.min(to, start + minutes)) }
}

export type Settle = { ref: string; title: string; minutes: number; kind: 'dump'; item: DumpEvent } | { ref: string; title: string; minutes: number; kind: 'task'; task: TaskEvent }

const PRI = { high: 0, normal: 1, someday: 9 } as const

/** One loose thing without a day, to ask about in a morning look: important things first, then the longest waiting.
 * Anything asked about in the last week (`asked`: ref to the day it was asked) waits its turn. */
export const oneToSettle = (f: FamilyState, m: MemberId, today: Ymd, asked: Record<string, Ymd> = {}): Settle | undefined => settleQueue(f, m, today, asked)[0]

export function settleQueue(f: FamilyState, m: MemberId, today: Ymd, asked: Record<string, Ymd> = {}): Settle[] {
  const rested = (ref: string) => !asked[ref] || asked[ref] === today || daysBetween(asked[ref]!, today) >= 7
  const dumps = dumpList(f, { show: 'open' })
    .filter((d) => dumpState(f, d) === 'open' && d.priority !== 'someday' && (!d.ownerId || d.ownerId === m) && !(d.priv && d.priv !== m))
    .map((item) => ({ rank: PRI[item.priority ?? 'normal'], since: item.created ?? item.ts, s: { ref: `dump:${item.itemId}`, title: item.title, minutes: item.minutes ?? 30, kind: 'dump' as const, item } }))
  const tasks = Object.values(f.tasks)
    .filter((t) => !t.deleted && !t.dropped && !t.recur && !t.date && t.assignee === m && !f.done[`${t.taskId}|any`])
    .map((task) => ({ rank: 1, since: task.ts, s: { ref: `task:${task.taskId}`, title: task.title, minutes: task.minutes ?? 30, kind: 'task' as const, task } }))
  return [...dumps, ...tasks]
    .filter((x) => rested(x.s.ref))
    .sort((a, b) => Number(asked[b.s.ref] === today) - Number(asked[a.s.ref] === today) || a.rank - b.rank || a.since - b.since || a.s.ref.localeCompare(b.s.ref))
    .map((x) => x.s)
}

/** Two times that fit, on different days: a lunchtime or an evening in the week, daytime at the weekend. */
export function timesFor(ctx: CalCtx, m: MemberId, today: Ymd, minutes: number, max = 2): { date: Ymd; time: Hm }[] {
  const out: { date: Ymd; time: Hm }[] = []
  for (let n = 1; n <= 10 && out.length < max; n++) {
    const date = addDays(today, n)
    const windows = weekday(date) >= 5 ? [WEEKEND] : [{ start: '12:00', end: '13:30' } as const, { start: '19:00', end: '21:00' } as const]
    for (const window of windows) {
      const s = freeSlots(ctx, { members: [m], from: date, days: 1, minMinutes: Math.min(minutes, 90), window })[0]
      if (!s) continue
      out.push({ date, time: s.start })
      break
    }
  }
  return out
}

// ------------------------------------------------------------------ your three

export const rowId = (r: TaskRow): string => `${r.task.taskId}|${r.date}`

/** Today's three, in the order picked, leaving out anything since removed. */
export const threeRows = (rows: readonly TaskRow[], keys: readonly string[]): TaskRow[] => keys.map((k) => rows.find((r) => rowId(r) === k)).filter((r): r is TaskRow => !!r)

// ------------------------------------------------------------------ the month

export interface DayMark {
  kind: BandKind
  title: string
  start?: Hm
}

/** What's on each day of a month for one person: the things that make a day different, not every week's shape. */
export function monthMarks(ctx: CalCtx, m: MemberId, month: Ymd): Record<Ymd, DayMark[]> {
  const out: Record<Ymd, DayMark[]> = {}
  for (const [date, items] of Object.entries(itemsBetween(ctx, startOfMonth(month), endOfMonth(month), { members: [m], skipTasks: true }))) {
    const marks = items.filter((i) => NOTABLE.has(i.source) && !(i.calId && ctx.family.cal[i.calId]?.recur?.freq === 'weekly')).map((i) => ({ kind: kindOfItem(i), title: i.title, start: i.start }))
    if (marks.length) out[date] = marks
  }
  return out
}

// ------------------------------------------------------------------ the family

/** What someone is up to, in a few words: "Work until 17:00", "free until 15:00", "nothing else on". */
export function doingNow(bands: readonly Band[], now: number): string {
  const t = hmOf(now)
  const on = bands.find((b) => b.start <= t && t < b.end && b.kind !== 'do')
  if (on) return on.kind === 'go' ? `on the way, there by ${on.end}` : `${on.title} until ${on.end}`
  const next = bands.find((b) => b.start > t && b.kind !== 'do')
  return next ? `free until ${next.start}` : 'nothing else on'
}

/** When the last of everyone's fixed things and journeys is over, so the family is free together. */
export function allFreeFrom(ctx: CalCtx, today: Ymd, now: number): { at: Hm } | 'now' | undefined {
  const t = hmOf(now)
  let last: Hm | undefined
  for (const m of peopleOf(ctx.family)) for (const b of bandsFor(ctx, m, today)) if ((b.kind === 'fixed' || b.kind === 'go' || b.kind === 'fun') && b.end > t && (!last || b.end > last)) last = b.end
  return !last ? 'now' : last <= '20:30' ? { at: last } : undefined
}

/** Detentions in the next two weeks: anything on the child's calendar that says so, however it got there. */
export const detentionsFor = (ctx: CalCtx, childId: MemberId, today: Ymd): AgendaItem[] =>
  Object.values(itemsBetween(ctx, today, addDays(today, 13), { members: [childId], skipTasks: true, schoolDetail: 'block' }))
    .flat()
    .filter((i) => /\bdetention\b/i.test(i.title))

export interface PlanLine {
  key: string
  date: Ymd
  start?: Hm
  title: string
  kind: BandKind
  everyone: boolean
}

/** The week as a child needs it: what they're part of. Not the grown-ups' work or errands. */
export function plansFor(ctx: CalCtx, childId: MemberId, from: Ymd, days = 7): PlanLine[] {
  return Object.entries(itemsBetween(ctx, from, addDays(from, days - 1), { members: [childId], skipTasks: true }))
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([date, items]) => items.filter((i) => NOTABLE.has(i.source) && !/\bdetention\b/i.test(i.title)).map((i) => ({ key: i.key, date, start: i.start, title: i.title, kind: kindOfItem(i), everyone: i.everyone })))
}

// ------------------------------------------------------------------ a child's day

export function kidHeadline(name: string, bands: readonly Band[], left: number, now: number): string {
  if (phaseOf(now) === 'morning') {
    const club = bands.find((b) => b.start > hmOf(now) && b.kind === 'fixed' && !/^school\b/i.test(b.title))
    const school = bands.some((b) => /^school\b/i.test(b.title))
    return `Morning, ${name}. ${club ? `${club.title} today.` : school ? 'Just school today.' : 'No school today.'}`
  }
  return left === 0 ? 'All done. The rest is yours.' : left === 1 ? 'One thing, then you’re free.' : `${NUMBER[left] ?? left} things, one at a time.`
}

/** What to have in the bag: the school's kit for the day, and homework to hand in. */
export function bagFor(ctx: CalCtx, childId: MemberId, date: Ymd): { id: string; title: string; sub?: string }[] {
  const sc = ctx.schools[childId]
  if (!sc?.isSchoolDay(date)) return []
  const kit = sc.kit(date).map((k) => ({ id: `kit:${k}`, title: k }))
  const due = Object.values(ctx.family.tasks)
    .filter((t) => !t.deleted && !t.dropped && t.kind === 'homework' && t.assignee === childId && t.date === date)
    .map((t) => ({ id: `hw:${t.taskId}`, title: t.title, sub: `${t.subject ? `${t.subject} homework` : 'Homework'} to hand in` }))
  return [...kit, ...due]
}

// ------------------------------------------------------------------ alerts

export interface AlertLine {
  key: string
  at: Hm
  title: string
  body?: string
  where: 'phone' | 'speakers'
}

/** What is due to make a noise for this person today, from the same settings and lead times the senders use. It says
 * what's planned: a quiet hour, a pause or the daily limit can still hold something back. */
export function alertsFor(ctx: CalCtx, m: MemberId, date: Ymd, on: (kind: 'tasks' | 'events' | 'homework') => boolean): AlertLine[] {
  const f = ctx.family
  const out: AlertLine[] = []
  const before = (t: Hm, min: number): Hm => fromMin(Math.max(0, toMin(t) - min))
  if (serverOn(f)) {
    const p = dailyPrefsOf(f, m)
    if (p.morning) out.push({ key: 'overview', at: p.morningAt, title: 'Your day ahead', where: 'phone' })
    for (const l of legsFor(f, m, date)) if (l.leaveBy && l.direction === 'out') out.push({ key: `leg:${l.key}`, at: before(l.leaveBy, 15), title: `Leave at ${l.leaveBy}`, body: `For ${l.toName}. Said out loud until your phone leaves home.`, where: 'speakers' })
  }
  const c = configOf(f, m)
  if (c.enabled && c.remind) out.push({ key: 'am', at: c.morningFrom, title: 'Your morning look', where: 'phone' }, { key: 'pm', at: c.eveningFrom, title: 'Your evening look', where: 'phone' })
  if (on('events')) for (const i of itemsOn(ctx, date, { members: [m], skipTasks: true })) if (i.start && !i.allDay && i.source !== 'travel' && i.source !== 'routine' && i.source !== 'meal') out.push({ key: i.key, at: before(i.start, EVENT_REMINDER_LEAD_MIN), title: i.title, body: `At ${i.start}`, where: 'phone' })
  if (on('tasks')) for (const t of Object.values(f.tasks)) if (!t.deleted && !t.dropped && t.assignee === m && t.time && t.date === date && !t.recur && !f.done[`${t.taskId}|${date}`]) out.push({ key: t.taskId, at: before(t.time, TASK_REMINDER_LEAD_MIN), title: t.title, body: `At ${t.time}`, where: 'phone' })
  if (on('homework')) for (const t of openHomework(f, m)) if (t.date === addDays(date, 1)) out.push({ key: `hw:${t.taskId}`, at: '18:00', title: `Due tomorrow: ${t.title}`, where: 'phone' })
  return out.sort((a, b) => a.at.localeCompare(b.at) || a.title.localeCompare(b.title))
}
