import { describe, expect, it } from 'vitest'
import type { AppEvent } from '@/engine/types'
import { canWaitForTimer, focusingNow, planMember } from '../../../supabase/functions/_shared/notifyPlan'
import * as A from '../actions'
import { makeCalCtx } from '../calendar'
import { tsOf } from '../dates'
import * as P from '../planActions'
import { projectFamily } from '../project'
import { tickActivity } from '../projectActions'
import type { TaskEvent } from '../types'
import { bitOfTimer, bitsOf, bitTimerTaskId, closeBits, saveBits, splitBit } from './bits'
import { daysForJobs, gather, goodText, jobsToShare, shareBest } from './catchup'
import { alertsFor, detentionsFor, doingNow, kidHeadline, plansFor, whenIn, type Band } from './look'
import { splitTask, unsplit } from './split'

// Tuesday 12 January 2027; the week being planned starts on Monday 18th.
const TODAY = '2027-01-12'
const WEEK = '2027-01-18'
const T0 = tsOf('2027-01-01', '09:00')
const people: AppEvent[] = [
  ...A.saveMember('sam', { id: 'sam', name: 'Sam', role: 'parent', colour: '#fff', active: true }, T0),
  ...A.saveMember('sam', { id: 'alex', name: 'Alex', role: 'parent', colour: '#fff', active: true }, T0 + 1),
  ...A.saveMember('sam', { id: 'maya', name: 'Maya', role: 'child', colour: '#fff', active: true }, T0 + 2),
]
const cal = (title: string, date: string, start: string, end: string, o: object = {}) =>
  A.saveCal('sam', { calId: title, title, date, start, end, allDay: false, members: ['sam'], category: 'work', busy: true, ...o } as Parameters<typeof A.saveCal>[1], T0 + 10)
const task = (taskId: string, o: object = {}) => A.saveTask('sam', { taskId, title: taskId, assignee: 'sam', kind: 'chore', part: 'any', ...o } as Parameters<typeof A.saveTask>[1], T0 + 20)
const essay = task('Essay', { kind: 'homework', assignee: 'maya', subject: 'English', date: '2027-01-15', coins: 5 })
const steps = [{ title: 'Pick a scene', minutes: 10 }, { title: 'Write the opening', minutes: 10 }]
const all = (...evs: AppEvent[][]) => [...people, ...evs.flat()]

describe('homework in bits', () => {
  it('leaves the homework as it is, and ticking every bit does not hand it in', () => {
    const base = all(essay)
    const f = projectFamily(base)
    const t = f.tasks.Essay as TaskEvent
    const evs = [...base, ...saveBits('maya', f, t, steps, T0 + 100)]
    let g = projectFamily(evs)
    expect(bitsOf(g, 'Essay').map((b) => [b.a.title, b.done])).toEqual([['Pick a scene', false], ['Write the opening', false]])
    expect(g.tasks.Essay).toMatchObject({ kind: 'homework', date: '2027-01-15', coins: 5 })
    for (const b of bitsOf(g, 'Essay')) evs.push(...tickActivity('maya', projectFamily(evs), b.a, true, T0 + 200))
    g = projectFamily(evs)
    expect(bitsOf(g, 'Essay').every((b) => b.done)).toBe(true)
    expect(g.done['Essay|2027-01-15']).toBeUndefined()
    // Splitting twice does nothing; closing takes it off the list of projects.
    expect(saveBits('maya', g, t, steps)).toEqual([])
    expect(projectFamily([...evs, ...closeBits('maya', g, 'Essay', T0 + 300)]).projects['hw-Essay']!.status).toBe('done')
  })
  it('splits one bit again in its place, and finds the bit a timer is for', () => {
    const base = all(essay)
    const f = projectFamily(base)
    const evs = [...base, ...saveBits('maya', f, f.tasks.Essay as TaskEvent, steps, T0 + 100)]
    const g = projectFamily(evs)
    const second = bitsOf(g, 'Essay')[1]!.a
    expect(bitOfTimer(g, bitTimerTaskId(second.activityId))).toMatchObject({ homeworkId: 'Essay' })
    expect(bitOfTimer(g, 'Essay')).toBeUndefined()
    const h = projectFamily([...evs, ...splitBit('maya', g, second, [{ title: 'First line', minutes: 5 }, { title: 'Next three', minutes: 5 }], T0 + 200)])
    expect(bitsOf(h, 'Essay').map((b) => b.a.title)).toEqual(['Pick a scene', 'First line', 'Next three'])
  })
  it('never makes a shared project from something private', () => {
    const f = projectFamily(all(essay))
    expect(saveBits('maya', f, { ...(f.tasks.Essay as TaskEvent), priv: 'x' } as unknown as TaskEvent, steps)).toEqual([])
  })
})

describe('undoing a split', () => {
  it.each([10, 5000])('puts the task back and takes the plan away, %i ms later', (wait) => {
    const base = all(task('Birthday', { date: '2027-01-23', coins: 10 }))
    const f = projectFamily(base)
    const t = f.tasks.Birthday as TaskEvent
    const split = splitTask('sam', f, t, steps, ['2027-01-12', '2027-01-13'], T0 + 100)
    const mid = projectFamily([...base, ...split])
    const g = projectFamily([...base, ...split, ...unsplit('sam', mid, t, split, T0 + 100 + wait)])
    expect(Object.values(g.tasks).filter((x) => !x.deleted).map((x) => [x.title, x.date, x.coins])).toEqual([['Birthday', '2027-01-23', 10]])
    expect(Object.values(g.projects).filter((p) => !p.deleted)).toEqual([])
  })
})

describe('the Sunday catch-up', () => {
  it('keeps good things apart from things to talk about, and shares each once', () => {
    const base = all(A.saveMember('sam', { id: 'x', name: 'X', role: 'pet', colour: '#fff', active: true }, T0 + 5))
    const f = projectFamily(base)
    const f2 = projectFamily([...base, ...shareBest(f, 'maya', WEEK, ' We won the match ')])
    expect(gather(f2, WEEK).good.map(goodText)).toEqual(['We won the match'])
    expect(gather(f2, WEEK).raised).toEqual([])
    expect(shareBest(f2, 'maya', WEEK, 'We won the match')).toEqual([])
    expect(shareBest(f2, 'maya', WEEK, '  ')).toEqual([])
  })
  it('offers jobs with no day, never private ones, someday ones or homework', () => {
    const dump = P.addDump('sam', [{ title: 'Sort the loft' }, { title: 'Learn the banjo', priority: 'someday' }], T0 + 30)
    const f = projectFamily(all(dump, task('Bins'), task('Dated', { date: TODAY }), task('Reading', { kind: 'homework' })))
    expect(jobsToShare(f).map((j) => j.title)).toEqual(['Sort the loft', 'Bins'])
  })
  it('spreads one person’s jobs over the week', () => {
    const jobs = ['a', 'b', 'c'].map((ref) => ({ ref, who: 'sam', minutes: 30 }))
    const days = Object.values(daysForJobs(makeCalCtx(projectFamily(all())), WEEK, jobs))
    expect(new Set(days).size).toBe(3)
    expect(days.every((d) => d >= WEEK && d <= '2027-01-24')).toBe(true)
  })
})

describe('what a child sees', () => {
  const f = projectFamily(all(cal('Work', TODAY, '09:00', '17:00'), cal('Film night', '2027-01-15', '19:00', '21:00', { everyone: true, members: [] }), cal('Detention', '2027-01-13', '15:00', '16:00', { members: ['maya'] })))
  const ctx = makeCalCtx(f)
  it('leaves out the grown-ups’ own things, and says a detention once, in its own card', () => {
    expect(plansFor(ctx, 'maya', TODAY).map((p) => [p.title, p.everyone])).toEqual([['Film night', true]])
    expect(detentionsFor(ctx, 'maya', TODAY).map((d) => [d.date, d.start])).toEqual([['2027-01-13', '15:00']])
    expect(detentionsFor(ctx, 'sam', TODAY)).toEqual([])
  })
  it('keeps the headline short and kind', () => {
    expect(kidHeadline('Maya', [], 2, tsOf(TODAY, '16:30'))).toBe('Two things, one at a time.')
    expect(kidHeadline('Maya', [], 0, tsOf(TODAY, '16:30'))).toBe('All done. The rest is yours.')
    const football = { key: 'f', start: '15:15', end: '16:15', kind: 'fixed', title: 'Football' } as Band
    expect(kidHeadline('Maya', [football], 0, tsOf(TODAY, '07:30'))).toBe('Morning, Maya. Football today.')
    expect(doingNow([football], tsOf(TODAY, '14:00'))).toBe('free until 15:15')
  })
})

describe('where something nice sits', () => {
  it('puts a film or a dinner at the end of an open day, and a walk at the start', () => {
    const s = { start: '10:00', end: '18:00' } as const
    expect(whenIn(s, { title: 'Pizza', kind: 'dinner' }, 120)).toEqual({ start: '16:00', end: '18:00' })
    expect(whenIn(s, { title: 'Movie night' }, 120).start).toBe('16:00')
    expect(whenIn(s, { title: 'Bike ride', kind: 'outing' }, 120)).toEqual({ start: '10:00', end: '12:00' })
    expect(whenIn({ start: '19:00', end: '20:00' }, { title: 'Movie night' }, 120)).toEqual({ start: '19:00', end: '20:00' })
  })
})

describe('alerts', () => {
  it('lists what will buzz, at the time it will', () => {
    const f = projectFamily(all(cal('Dentist', TODAY, '11:00', '11:30'), task('Call the garage', { date: TODAY, time: '14:00' })))
    const list = alertsFor(makeCalCtx(f), 'sam', TODAY, () => true)
    expect(list.filter((a) => !['am', 'pm'].includes(a.key)).map((a) => [a.at, a.title])).toEqual([['10:30', 'Dentist'], ['13:45', 'Call the garage']])
    expect(alertsFor(makeCalCtx(f), 'sam', TODAY, () => false).some((a) => a.title === 'Dentist')).toBe(false)
  })
})

describe('holding reminders while a countdown runs', () => {
  const now = tsOf(TODAY, '14:00')
  const min = 60_000
  const start = { ts: now - 10 * min, body: { timerId: 't', action: 'start', memberId: 'sam', plannedSec: 1200, purpose: 'focus' } }
  const ev = (action: string, ago: number, o: object = {}) => ({ ts: now - ago * min, body: { timerId: 't', action, ...o } })
  it('counts only a focus countdown with time left', () => {
    expect([...focusingNow([start], now)]).toEqual(['sam'])
    expect(focusingNow([start], now + 11 * min).size).toBe(0)
    expect([...focusingNow([start, ev('extend', 1, { sec: 300 })], now + 11 * min)]).toEqual(['sam'])
    expect(focusingNow([start, ev('pause', 5)], now).size).toBe(0)
    expect([...focusingNow([start, ev('pause', 5), ev('resume', 2)], now)]).toEqual(['sam'])
    expect(focusingNow([start, ev('stop', 5)], now).size).toBe(0)
    expect(focusingNow([{ ts: now, body: { ...start.body, purpose: 'other' } }], now).size).toBe(0)
  })
  it('keeps jobs back until it is done, and lets appointments and medicine through', () => {
    expect(['task:a', 'hw:a', 'checkin:a', 'event:a', 'med:a', 'feed:a'].map(canWaitForTimer)).toEqual([true, true, true, false, false, false])
    const item = (id: number, tag: string) => ({ id, tag, title: 'Coming up', body: tag, fireAt: now })
    const input = { items: [item(1, 'task:a'), item(2, 'event:b'), item(3, 'med:c')], prefs: {}, now, sentToday: 0, summaryDone: false, paused: false, repeatOk: true, toldTags: new Set<string>() }
    expect(planMember({ ...input, focusing: true }).done.map((d) => d.id).sort()).toEqual([2, 3])
    expect(planMember(input).done.map((d) => d.id).sort()).toEqual([1, 2, 3])
  })
})
