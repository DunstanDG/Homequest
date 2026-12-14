/**
 * The planner (homeplanner, on the home server's planner container). A person writes a goal in their own words; the
 * planner works out the steps (what has to happen first, what to buy, what can happen at the same time) and writes a
 * plan. Nothing happens until someone accepts it. Then each step becomes an ordinary task on the right person's Today
 * only once everything before it is done, and the home server's day planner fits it in like any other task.
 *
 * All of it is ordinary family events, synced like everything else. No new tables.
 */
import type { EventBase } from '@/engine/types'
import type { MemberId, Ymd } from '../types'

/** A goal in the family's own words. Latest wins per goalId; deleted cancels it (and its open steps). */
export interface PlannerGoalEvent extends EventBase {
  type: 'planner-goal'
  goalId: string
  text: string
  /** By when, if it has a day. */
  date?: Ymd
  by: MemberId
  deleted?: boolean
}

/** Someone accepted (or turned down) a plan. Applies to that planId only, so an older answer never accepts a newer plan. */
export interface PlannerAcceptEvent extends EventBase {
  type: 'planner-accept'
  goalId: string
  planId: string
  decision: 'accept' | 'reject'
  by: MemberId
}

/** Household facts the planner can't see: who drives, and days the car is out. Latest wins. */
export interface PlannerSettingsEvent extends EventBase {
  type: 'planner-settings'
  drivers?: MemberId[]
  carOut?: Ymd[]
}

export type StepWho = 'anyone' | 'adult' | 'none'
export type StepState = 'pending' | 'running' | 'task' | 'done'

export interface PlannerStep {
  stepId: string
  action: string
  title: string
  /** none = nobody (a machine running, washing drying). */
  who: StepWho
  minutes: number
  /** Steps that must be done first. */
  after: string[]
  suggested?: MemberId
  state: StepState
  taskId?: string
  assignee?: MemberId
  /** A waiting step: when the wait started (ms). */
  readyAt?: number
  doneAt?: number
  skipped?: boolean
  /** A step that buys this (it also goes on the shopping list). */
  shop?: string
}

export type PlanStatus = 'thinking' | 'ready' | 'active' | 'blocked' | 'failed' | 'rejected' | 'cancelled' | 'done'

/** Written by the planner. Latest wins per goalId. */
export interface PlannerPlanEvent extends EventBase {
  type: 'planner-plan'
  goalId: string
  planId: string
  goalTs?: number
  status: PlanStatus
  title?: string
  date?: Ymd
  steps: PlannerStep[]
  /** Hands-on minutes (waiting steps not counted). */
  minutes?: number
  message?: string
  /** Kinds of step the planner had to learn for this plan. */
  learned?: string[]
  acceptedBy?: MemberId
}

/** A kind of step the planner learned (kept so the next plan doesn't need the language model). */
export interface PlannerActionEvent extends EventBase {
  type: 'planner-action'
  action: { name: string; title: string; who: StepWho; minutes: number; pre: string[]; add: string[]; delete?: string[] }
  goalId?: string
  deleted?: boolean
}

export type PlannerEvent = PlannerGoalEvent | PlannerAcceptEvent | PlannerSettingsEvent | PlannerPlanEvent | PlannerActionEvent

export interface PlannerState {
  goals: Record<string, PlannerGoalEvent>
  plans: Record<string, PlannerPlanEvent>
  decisions: Record<string, PlannerAcceptEvent>
  settings?: PlannerSettingsEvent
  /** Learned kinds of step, by name. */
  learned: Record<string, PlannerActionEvent>
}

export const emptyPlanner = (): PlannerState => ({ goals: {}, plans: {}, decisions: {}, learned: {} })
