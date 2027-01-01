/** Builders for the planner events the app writes. Each returns the event(s) to append via `act()`. */
import type { AppEvent } from '@/engine/types'
import { makeEvent, type EventBody } from '@/engine/make'
import { uid } from '@/engine/rng'
import type { MemberId, Ymd } from '../types'
import type { BriefItem, PlannerAnswerEvent, PlannerGoalEvent, PlannerState, PrepMode, StepLead } from './types'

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

export const savePlannerSettings = (actor: MemberId, s: { drivers?: MemberId[]; carOut?: Ymd[]; prep?: PrepMode }, now = Date.now()): AppEvent[] => [
  ev(actor, { type: 'planner-settings', ...s }, now),
]

/** Change some planner settings and keep the rest (the latest event replaces the whole lot). */
export const changePlannerSettings = (actor: MemberId, st: PlannerState, patch: { drivers?: MemberId[]; carOut?: Ymd[]; prep?: PrepMode }, now = Date.now()): AppEvent[] => {
  const { drivers, carOut, prep } = { ...st.settings, ...patch }
  return savePlannerSettings(actor, { ...(drivers ? { drivers } : {}), ...(carOut ? { carOut } : {}), ...(prep ? { prep } : {}) }, now)
}

/** Answer a step in the brief. scope 'always' applies to every item of this kind ("the swim bag is always in the car"). */
export const answerStep = (
  actor: MemberId,
  item: Pick<BriefItem, 'occKey' | 'kitKey'>,
  a: { itemId: string; answer: PlannerAnswerEvent['answer']; scope: 'once' | 'always'; title?: string; lead?: StepLead; who?: 'anyone' | 'adult'; note?: string },
  now = Date.now(),
): AppEvent[] => [
  ev(
    actor,
    {
      type: 'planner-answer',
      occKey: item.occKey,
      kitKey: item.kitKey,
      itemId: a.itemId,
      answer: a.answer,
      scope: a.scope,
      ...(a.title ? { title: a.title.trim().slice(0, 60) } : {}),
      ...(a.lead ? { lead: a.lead } : {}),
      ...(a.who ? { who: a.who } : {}),
      ...(a.note ? { note: a.note.trim().slice(0, 120) } : {}),
      by: actor,
    },
    now,
  ),
]

/** Add a step to an item ("get lunch on the way"). */
export const addStep = (actor: MemberId, item: Pick<BriefItem, 'occKey' | 'kitKey'>, title: string, lead: StepLead, scope: 'once' | 'always', who: 'anyone' | 'adult' = 'anyone', now = Date.now()): AppEvent[] =>
  answerStep(actor, item, { itemId: `add_${uid('').replace(/[^a-z0-9]/gi, '').toLowerCase().slice(-8)}`, answer: 'add', scope, title, lead, who }, now)

/** Answer a goal check-in: keep going, or stop the goal. */
export const answerCheckin = (actor: MemberId, goalId: string, keep: boolean, now = Date.now()): AppEvent[] => [
  ev(actor, { type: 'planner-answer', occKey: `checkin:${goalId}`, itemId: 'checkin', answer: keep ? 'keep' : 'stop', scope: 'once', by: actor }, now),
]
