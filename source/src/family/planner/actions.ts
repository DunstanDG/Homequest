/** Builders for the planner events the app writes. Each returns the event(s) to append via `act()`. */
import type { AppEvent } from '@/engine/types'
import { makeEvent, type EventBody } from '@/engine/make'
import { uid } from '@/engine/rng'
import type { MemberId, Ymd } from '../types'
import type { PlannerGoalEvent } from './types'

const ev = (actor: MemberId, body: EventBody, now: number): AppEvent => makeEvent(actor, body, now)

export const saveGoal = (actor: MemberId, g: { goalId?: string; text: string; date?: Ymd }, now = Date.now()): AppEvent[] => [
  ev(actor, { type: 'planner-goal', goalId: g.goalId ?? uid('pg'), text: g.text.trim().slice(0, 200), ...(g.date ? { date: g.date } : {}), by: actor }, now),
]

/** Stop a goal. The planner removes its steps that aren't done yet. */
export const deleteGoal = (actor: MemberId, g: PlannerGoalEvent, now = Date.now()): AppEvent[] => [
  ev(actor, { type: 'planner-goal', goalId: g.goalId, text: g.text, ...(g.date ? { date: g.date } : {}), by: g.by, deleted: true }, now),
]

/** Ask the planner to work a goal out again (a new version of the same goal). */
export const retryGoal = (actor: MemberId, g: PlannerGoalEvent, now = Date.now()): AppEvent[] => [
  ev(actor, { type: 'planner-goal', goalId: g.goalId, text: g.text, ...(g.date ? { date: g.date } : {}), by: g.by }, now),
]

export const decidePlan = (actor: MemberId, goalId: string, planId: string, accept: boolean, now = Date.now()): AppEvent[] => [
  ev(actor, { type: 'planner-accept', goalId, planId, decision: accept ? 'accept' : 'reject', by: actor }, now),
]

export const savePlannerSettings = (actor: MemberId, s: { drivers?: MemberId[]; carOut?: Ymd[] }, now = Date.now()): AppEvent[] => [
  ev(actor, { type: 'planner-settings', ...s }, now),
]
