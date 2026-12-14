import { describe, expect, it } from 'vitest'
import { makeEvent } from '@/engine/make'
import type { AppEvent } from '@/engine/types'
import { projectFamily } from '../project'
import { decidePlan, deleteGoal, saveGoal } from './actions'
import { cleanStep, decisionFor, goalList } from './fold'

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
