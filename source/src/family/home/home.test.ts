import { describe, expect, it } from 'vitest'
import type { AppEvent } from '@/engine/types'
import { demoView, viewFor } from '@/app/view'
import { activeTab, FULLSCREEN, isUnder, tabsFor } from '@/app/nav'
import * as A from '../actions'
import { makeCalCtx, tasksFor } from '../calendar'
import { tsOf } from '../dates'
import * as P from '../planActions'
import { projectFamily } from '../project'
import { projectTree } from '../projects'
import type { TaskEvent } from '../types'
import { bandsFor, headline, monthAhead, oneToSettle, openSpace, rowId, spaceName, threeRows, timesFor, weekLines, type Band } from './look'
import { canSplit, planOf, splitTask, stepDays } from './split'

// Tuesday 12 January 2027
const TODAY = '2027-01-12'
const T0 = tsOf('2027-01-01', '09:00')
const people: AppEvent[] = [
  ...A.saveMember('sam', { id: 'sam', name: 'Sam', role: 'parent', colour: '#fff', active: true }, T0),
  ...A.saveMember('sam', { id: 'alex', name: 'Alex', role: 'parent', colour: '#fff', active: true }, T0 + 1),
]
const cal = (title: string, date: string, start: string, end: string, o: object = {}) =>
  A.saveCal('sam', { calId: title, title, date, start, end, allDay: false, members: ['sam'], category: 'work', busy: true, ...o } as Parameters<typeof A.saveCal>[1], T0 + 10)
const task = (taskId: string, o: object = {}) => A.saveTask('sam', { taskId, title: taskId, assignee: 'sam', kind: 'chore', part: 'any', ...o } as Parameters<typeof A.saveTask>[1], T0 + 20)
const fam = (...evs: AppEvent[][]) => projectFamily([...people, ...evs.flat()])
const band = (start: string, end: string, kind: Band['kind'], title = 'Work'): Band => ({ key: start, start: start as Band['start'], end: end as Band['end'], kind, title })

describe('which front end', () => {
  it('is classic until this phone switches, for parents and children alike', () => {
    expect(viewFor({}, { role: 'parent' })).toBe('classic')
    expect(viewFor({ view: 'assistant' }, { role: 'parent' })).toBe('assistant')
    expect(viewFor({ view: 'assistant' }, { role: 'child' })).toBe('assistant')
    expect(viewFor({}, { role: 'child' })).toBe('classic')
    expect(viewFor({ view: 'assistant' }, undefined)).toBe('classic')
    expect(demoView('?demo=1&view=assistant')).toEqual({ view: 'assistant' })
    expect(demoView('?demo=1')).toEqual({})
  })
  it('has its own five tabs, and leaves classic alone', () => {
    const classic = tabsFor('parent')
    const next = tabsFor('parent', 'assistant')
    expect(classic.map((t) => t.label)).toEqual(['Today', 'Calendar', 'Plan', 'Care', 'More'])
    expect(next.map((t) => t.label)).toEqual(['Today', 'Ahead', 'Family', 'Care', 'More'])
    expect(tabsFor('child', 'assistant').map((t) => t.label)).toEqual(['Today', 'Homework', 'Play', 'Family', 'More'])
    expect(activeTab(next, '/home/month')).toBe('/home/ahead')
    expect(activeTab(next, '/home/child/maya')).toBe('/home/family')
    expect(activeTab(next, '/home')).toBe('/home')
    expect(activeTab(next, '/today')).toBe('/home')
    expect(activeTab(classic, '/today')).toBe('/')
    expect(FULLSCREEN.some((p) => isUnder('/home', p))).toBe(false)
    expect(FULLSCREEN.some((p) => isUnder('/home/timer/x', p))).toBe(true)
  })
})

describe('the headline', () => {
  const day = [band('08:12', '08:55', 'go'), band('09:00', '17:00', 'fixed'), band('17:02', '17:45', 'go'), band('18:30', '19:15', 'together', 'Dinner')]
  it('says what the day holds in the morning', () => {
    expect(headline('Sam', day, tsOf(TODAY, '07:10'))).toBe('Morning, Sam. Two journeys today, then a free evening.')
    expect(headline('Sam', [], tsOf(TODAY, '07:10'))).toBe('Morning, Sam. Nothing fixed today.')
  })
  it('says what is on, or how long is free, later', () => {
    expect(headline('Sam', day, tsOf(TODAY, '12:30'))).toBe('Work until 17:00.')
    expect(headline('Sam', [band('15:00', '16:00', 'fixed')], tsOf(TODAY, '12:30'))).toBe('You’re free until 15:00.')
    expect(headline('Sam', day, tsOf(TODAY, '20:30'))).toBe('That’s the day done. The rest is yours.')
  })
})

describe('the shape of a day', () => {
  it('puts the calendar in order and tells family things apart', () => {
    const f = fam(cal('Work', TODAY, '09:00', '17:00'), cal('Film night', TODAY, '19:00', '21:00', { everyone: true, members: [] }))
    expect(bandsFor(makeCalCtx(f), 'sam', TODAY).map((b) => [b.title, b.kind])).toEqual([['Work', 'fixed'], ['Film night', 'together']])
  })
  it('always gives seven days, and leaves weekly things out of the month', () => {
    const f = fam(cal('Football', '2027-01-20', '19:00', '20:00', { recur: { freq: 'weekly', byWeekday: [2] } }), cal('MOT', '2027-01-29', '08:30', '09:30'))
    const ctx = makeCalCtx(f)
    expect(weekLines(ctx, 'sam', TODAY)).toHaveLength(7)
    expect(monthAhead(ctx, 'sam', TODAY)).toEqual([{ date: '2027-01-29', title: 'MOT' }])
  })
})

describe('making time', () => {
  it('offers the weekend first, when everyone asked is free', () => {
    const f = fam(cal('Lunch out', '2027-01-16', '10:00', '13:00', { members: ['alex'] }))
    const s = openSpace(makeCalCtx(f), ['sam', 'alex'], TODAY)!
    expect(s).toMatchObject({ date: '2027-01-16', start: '13:00', end: '18:00' })
    expect(spaceName(s)).toBe('Saturday afternoon')
  })
  it('suggests free times on different days, clear of what is on', () => {
    const f = fam(cal('Work', '2027-01-13', '09:00', '17:00'))
    const times = timesFor(makeCalCtx(f), 'sam', TODAY, 30)
    expect(times).toEqual([{ date: '2027-01-13', time: '19:00' }, { date: '2027-01-14', time: '12:00' }])
  })
})

describe('one thing to settle', () => {
  const dump = P.addDump('sam', [{ title: 'Sort the loft' }, { title: 'Renew passport', priority: 'high' }, { title: 'Learn the banjo', priority: 'someday' }], T0 + 30)
  it('asks about the important thing first, and gives each a week off once asked', () => {
    const f = fam(dump)
    const first = oneToSettle(f, 'sam', TODAY)!
    expect(first.title).toBe('Renew passport')
    const second = oneToSettle(f, 'sam', TODAY, { [first.ref]: '2027-01-10' })!
    expect(second.title).toBe('Sort the loft')
    expect(oneToSettle(f, 'sam', TODAY, { [first.ref]: '2027-01-10', [second.ref]: '2027-01-11' })).toBeUndefined()
    // Opening the look again the same day asks the same thing.
    expect(oneToSettle(f, 'sam', TODAY, { [second.ref]: TODAY })!.title).toBe('Sort the loft')
  })
  it('never offers someone else’s', () => {
    expect(oneToSettle(fam(task('Undated', { assignee: 'alex' })), 'sam', TODAY)).toBeUndefined()
    expect(oneToSettle(fam(task('Undated')), 'sam', TODAY)?.title).toBe('Undated')
  })
})

describe('your three', () => {
  it('keeps the order picked and drops what has gone', () => {
    const f = fam(task('A', { date: TODAY }), task('B', { date: TODAY }))
    const rows = tasksFor(makeCalCtx(f), 'sam', TODAY, tsOf(TODAY, '09:00'))
    const keys = [`B|${TODAY}`, `gone|${TODAY}`, `A|${TODAY}`]
    expect(threeRows(rows, keys).map(rowId)).toEqual([`B|${TODAY}`, `A|${TODAY}`])
  })
})

describe('splitting', () => {
  const steps = [{ title: 'Find two places', minutes: 10 }, { title: 'Everyone votes', minutes: 5 }, { title: 'Book it', minutes: 10 }]
  const get = (f: ReturnType<typeof fam>, id: string) => f.tasks[id] as TaskEvent

  it('spreads steps up to the day it is due, never past it', () => {
    expect(stepDays(3, 'daily', TODAY)).toEqual(['2027-01-12', '2027-01-13', '2027-01-14'])
    expect(stepDays(4, 'daily', TODAY, '2027-01-13')).toEqual(['2027-01-12', '2027-01-12', '2027-01-13', '2027-01-13'])
    expect(stepDays(2, 'one-sitting', TODAY, '2027-01-16')).toEqual(['2027-01-16', '2027-01-16'])
    // Already past its day: start from today.
    expect(stepDays(2, 'daily', TODAY, '2027-01-02')).toEqual(['2027-01-12', '2027-01-13'])
  })

  it('replaces the task with a plan whose steps are ordinary tasks, coins on the last', () => {
    const base = [...people, ...task('Birthday', { date: '2027-01-23', coins: 10, check: 'parent' })]
    const f = projectFamily(base)
    const days = stepDays(3, 'daily', TODAY, '2027-01-23')
    const evs = splitTask('sam', f, get(f, 'Birthday'), steps, days, T0 + 100)
    const g = projectFamily([...base, ...evs])
    expect(g.tasks['Birthday']?.deleted ?? true).toBe(true)
    const made = Object.values(g.tasks).filter((t) => !t.deleted)
    expect(made.map((t) => [t.title, t.date, t.coins, t.check])).toEqual([
      ['Find two places', '2027-01-12', 0, 'self'],
      ['Everyone votes', '2027-01-13', 0, 'self'],
      ['Book it', '2027-01-14', 10, 'parent'],
    ])
    expect(planOf(g, made[0]!)).toMatchObject({ title: 'Birthday', done: 0, total: 3 })
    // Ticking a step counts towards the plan.
    const h = projectFamily([...base, ...evs, ...A.completeTask('sam', g, made[0]!, made[0]!.date!, {}, T0 + 9_000)])
    expect(planOf(h, made[1]!)).toMatchObject({ done: 1, total: 3 })
  })

  it('splits a step again inside the same plan', () => {
    const base = [...people, ...task('Birthday')]
    const f = projectFamily(base)
    const one = splitTask('sam', f, get(f, 'Birthday'), steps, stepDays(3, 'daily', TODAY), T0 + 100)
    const g = projectFamily([...base, ...one])
    const step = Object.values(g.tasks).find((t) => t.title === 'Book it')!
    const two = splitTask('sam', g, step, [{ title: 'Ring them', minutes: 5 }, { title: 'Tell everyone', minutes: 5 }], [TODAY, TODAY], T0 + 5_000)
    const h = projectFamily([...base, ...one, ...two])
    expect(Object.values(h.projects)).toHaveLength(1)
    const tree = projectTree(h, Object.keys(h.projects)[0]!)!
    expect(tree.stepsTotal).toBe(4)
    expect(Object.values(h.tasks).filter((t) => !t.deleted).map((t) => t.title)).toEqual(['Find two places', 'Everyone votes', 'Ring them', 'Tell everyone'])
  })

  it('leaves alone anything that is not a plain one-off job', () => {
    const f = fam(task('Homework', { kind: 'homework', date: TODAY }), task('Bins', { recur: { freq: 'daily' }, date: TODAY }), task('Server', { source: 'planner:g:x' }), task('Plain'))
    expect(['Homework', 'Bins', 'Server', 'Plain'].map((id) => canSplit(get(f, id)))).toEqual([false, false, false, true])
    expect(canSplit({ ...get(f, 'Plain'), priv: 'sam' } as TaskEvent)).toBe(false)
    expect(splitTask('sam', f, get(f, 'Plain'), steps.slice(0, 1), [TODAY])).toEqual([])
  })

  it('takes a brain-dump thing off the dump, so it is not asked about again', () => {
    const d = P.addDump('sam', [{ title: 'Sort the loft' }], T0 + 30)
    const f0 = fam(d)
    const item = Object.values(f0.dump)[0]!
    const sched = P.scheduleDump('sam', f0, item, { date: TODAY, assignee: 'sam' }, T0 + 40)
    const f = fam(d, sched)
    const t = Object.values(f.tasks)[0]!
    const g = fam(d, sched, splitTask('sam', f, t, steps, stepDays(3, 'daily', TODAY), T0 + 100))
    expect(oneToSettle(g, 'sam', TODAY)).toBeUndefined()
  })
})
