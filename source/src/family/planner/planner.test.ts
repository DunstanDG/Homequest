import { describe, expect, it } from 'vitest'
import { makeEvent } from '@/engine/make'
import type { AppEvent } from '@/engine/types'
import { projectFamily } from '../project'
import { addStep, answerCheckin, answerStep, changePlannerSettings, decidePlan, deleteGoal, saveGoal } from './actions'
import { cleanStep, decisionFor, goalList, liveStep, pendingAdds, prepMode, stepIsOn } from './fold'

const T = 1_766_000_000_000
const server = (body: Record<string, unknown>, ts: number): AppEvent => makeEvent('dad', body as never, ts)

const plan = (over: Record<string, unknown> = {}) =>
  server(
    {
      type: 'planner-plan',
      goalId: 'g1',
      planId: 'p1',
      goalTs: T,
      status: 'ready',
      title: 'Washing done',
      minutes: 50,
      steps: [
        { stepId: 's1', action: 'load_washing', title: 'Put a wash on', who: 'anyone', minutes: 5, after: [], state: 'pending' },
        { stepId: 's2', action: 'wash_cycle', title: 'Washing machine running', who: 'none', minutes: 90, after: ['s1'], state: 'pending' },
      ],
      ...over,
    },
    T + 1000,
  )

describe('planner events', () => {
  it('folds goals, plans and answers into family state', () => {
    const [goal] = saveGoal('dad', { goalId: 'g1', text: '  Washing done  ' }, T)
    const f = projectFamily([goal!, plan(), ...decidePlan('mum', 'g1', 'p1', true, T + 2000)])
    expect(f.planner.goals.g1!.text).toBe('Washing done')
    expect(f.planner.plans.g1!.steps.map((s) => s.title)).toEqual(['Put a wash on', 'Washing machine running'])
    expect(decisionFor(f.planner, f.planner.plans.g1!)?.decision).toBe('accept')
  })

  it('an answer to an older plan never accepts a newer one', () => {
    const [goal] = saveGoal('dad', { goalId: 'g1', text: 'Washing' }, T)
    const f = projectFamily([goal!, ...decidePlan('mum', 'g1', 'p0', true, T + 500), plan()])
    expect(decisionFor(f.planner, f.planner.plans.g1!)).toBeUndefined()
  })

  it('drops malformed plans and steps from the network instead of breaking', () => {
    const [goal] = saveGoal('dad', { goalId: 'g1', text: 'Washing' }, T)
    const bad = server({ type: 'planner-plan', goalId: 'g1', planId: 'p9', status: 'exploded', steps: [] }, T + 3000)
    const f = projectFamily([goal!, plan({ steps: [{ stepId: 's1', title: 'No who', minutes: 5 }, 'junk'] }), bad])
    expect(f.planner.plans.g1!.planId).toBe('p1')
    expect(f.planner.plans.g1!.steps).toEqual([])
    expect(cleanStep({ stepId: 's1', action: 'a', title: 'T', who: 'adult', minutes: 99999, after: ['s0', 3] })).toMatchObject({ minutes: 1440, after: ['s0'], state: 'pending' })
  })

  it('lists live goals newest first and hides stopped ones', () => {
    const [a] = saveGoal('dad', { goalId: 'a', text: 'First' }, T)
    const [b] = saveGoal('dad', { goalId: 'b', text: 'Second' }, T + 10)
    const [c] = saveGoal('dad', { goalId: 'c', text: 'Third' }, T + 20)
    const f = projectFamily([a!, b!, c!, ...deleteGoal('dad', c as never, T + 30)])
    expect(goalList(f.planner, T + 40).map((r) => r.goal.goalId)).toEqual(['b', 'a'])
  })
})

const brief = (over: Record<string, unknown> = {}) =>
  server(
    {
      type: 'planner-brief',
      forDay: '2026-12-17',
      builtAt: T + 5000,
      toCheck: 1,
      unknown: [],
      checkins: [{ goalId: 'g1', title: 'Garden', done: 1, total: 4, question: 'Still on?' }],
      items: [
        {
          occKey: 'swim|2026-12-17',
          calId: 'swim',
          title: 'Swimming',
          start: '17:30',
          allDay: false,
          members: ['kid'],
          kitKey: 'swimming',
          kitSource: 'starter',
          steps: [
            { id: 'pack_swim_bag', title: 'Pack the swim bag', who: 'anyone', minutes: 10, lead: 'evening-before', at: T, state: 'assumed', check: false, source: 'starter', taskId: 'pb-1-pack_swim_bag' },
            { id: 'pack_apron', title: 'Pack the apron', who: 'anyone', minutes: 5, lead: 'evening-before', at: T, state: 'assumed', check: true, source: 'learned', taskId: 'pb-1-pack_apron' },
            { id: 'bad', title: 'No state', at: T, taskId: 'x' },
          ],
        },
      ],
      ...over,
    },
    T + 5000,
  )

describe('the brief', () => {
  it('folds the latest brief per day and drops malformed steps', () => {
    const f = projectFamily([brief()])
    const b = f.planner.briefs['2026-12-17']!
    expect(b.items[0]!.steps.map((s) => s.id)).toEqual(['pack_swim_bag', 'pack_apron'])
    expect(b.checkins[0]!.title).toBe('Garden')
    expect(projectFamily([brief({ forDay: 'nope' })]).planner.briefs).toEqual({})
  })

  it('shows an answer straight away, before the planner rebuilds', () => {
    const item = { occKey: 'swim|2026-12-17', kitKey: 'swimming' }
    const events = [
      brief(),
      ...answerStep('dad', item, { itemId: 'pack_swim_bag', answer: 'skip', scope: 'always' }, T + 6000),
      ...answerStep('dad', item, { itemId: 'pack_apron', answer: 'change', scope: 'once', title: 'Get lunch on the way', lead: 'on-the-way' }, T + 7000),
      ...addStep('dad', item, 'Find the goggles', 'evening-before', 'once', 'anyone', T + 8000),
    ]
    const f = projectFamily(events)
    const b = f.planner.briefs['2026-12-17']!
    const [bag, apron] = b.items[0]!.steps.map((s) => liveStep(f.planner, b, b.items[0]!, s))
    expect(bag!.state).toBe('skipped')
    expect(apron).toMatchObject({ state: 'changed', title: 'Get lunch on the way', check: false })
    expect(pendingAdds(f.planner, b, b.items[0]!).map((a) => a.title)).toEqual(['Find the goggles'])
  })

  it('ignores answers the brief already includes', () => {
    const item = { occKey: 'swim|2026-12-17', kitKey: 'swimming' }
    const f = projectFamily([...answerStep('dad', item, { itemId: 'pack_swim_bag', answer: 'skip', scope: 'once' }, T + 1000), brief()])
    const b = f.planner.briefs['2026-12-17']!
    expect(liveStep(f.planner, b, b.items[0]!, b.items[0]!.steps[0]!).state).toBe('assumed')
  })

  it('asks first: a suggestion is off until someone says yes', () => {
    const item = { occKey: 'swim|2026-12-17', kitKey: 'swimming' }
    const on = (prep: string | undefined, answers: AppEvent[]) => {
      const f = projectFamily([brief({ prep }), ...answers])
      const b = f.planner.briefs['2026-12-17']!
      return stepIsOn(b, liveStep(f.planner, b, b.items[0]!, b.items[0]!.steps[0]!))
    }
    const say = (answer: 'keep' | 'skip', ts: number) => answerStep('dad', item, { itemId: 'pack_swim_bag', answer, scope: 'once' }, ts)
    expect(on('ask', [])).toBe(false)
    expect(on('ask', say('keep', T + 6000))).toBe(true)
    expect(on('ask', [...say('skip', T + 6000), ...say('keep', T + 7000)])).toBe(true)
    expect(on('auto', [])).toBe(true)
    expect(on(undefined, [])).toBe(true) // a planner that hasn't been updated yet
  })

  it('changing one planner setting keeps the others', () => {
    const a = projectFamily(changePlannerSettings('dad', projectFamily([]).planner, { drivers: ['mum'] }, T))
    expect(prepMode(a.planner)).toBe('ask')
    const b = projectFamily(changePlannerSettings('dad', a.planner, { prep: 'off' }, T + 1))
    expect(b.planner.settings).toMatchObject({ drivers: ['mum'], prep: 'off' })
  })

  it('records check-in answers', () => {
    const f = projectFamily(answerCheckin('dad', 'g1', false, T))
    expect(f.planner.answers[0]).toMatchObject({ occKey: 'checkin:g1', answer: 'stop' })
  })
})
