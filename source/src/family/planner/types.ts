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

/** ask = nothing is added until a parent says yes; auto = added unless unticked; off = no suggestions. */
export type PrepMode = 'ask' | 'auto' | 'off'

/** Household facts the planner can't see: who drives, and days the car is out. Latest wins. */
export interface PlannerSettingsEvent extends EventBase {
  type: 'planner-settings'
  drivers?: MemberId[]
  carOut?: Ymd[]
  /** What happens to prep steps the planner suggests. Missing = ask. */
  prep?: PrepMode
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

export type PlanStatus = 'queued' | 'thinking' | 'ready' | 'active' | 'blocked' | 'failed' | 'rejected' | 'cancelled' | 'done'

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

// ------------------------------------------------------------------ the brief (scheduled planner, 0.22)

/** When a prep step happens. days-before:N = 17:00, N days before. */
export type StepLead = 'evening-before' | 'morning' | 'before' | 'on-the-way' | `days-before:${number}`

/** assumed = nobody has answered yet: a suggestion when the brief's prep is "ask", going ahead when it's "auto". */
export type BriefStepState = 'assumed' | 'kept' | 'skipped' | 'changed' | 'added'

export interface BriefStep {
  id: string
  title: string
  who: 'anyone' | 'adult'
  minutes: number
  lead: StepLead
  /** When it should happen (ms). */
  at: number
  assignee?: MemberId
  state: BriefStepState
  /** Learned by the planner and not yet confirmed: worth a look. */
  check: boolean
  source: 'starter' | 'learned' | 'added'
  /** The task it becomes, once it's within a few hours. */
  taskId: string
}

export interface BriefItem {
  /** `${calId}|${day}`: one occurrence. */
  occKey: string
  calId: string
  title: string
  start?: string | null
  end?: string | null
  allDay: boolean
  members: MemberId[]
  everyone?: boolean
  /** The kind of item, for "always" answers. */
  kitKey: string
  kitSource: 'starter' | 'learned' | 'unknown'
  steps: BriefStep[]
}

export interface BriefCheckin {
  goalId: string
  title: string
  done: number
  total: number
  question: string
}

/** Written by the planner, rebuilt whenever the calendar or an answer changes. Latest wins per forDay. */
export interface PlannerBriefEvent extends EventBase {
  type: 'planner-brief'
  forDay: Ymd
  /** The mode this brief was built with. Missing (planner before 0.26) = auto. */
  prep?: PrepMode
  items: BriefItem[]
  /** New kinds of item the planner is still learning about. */
  unknown: { occKey: string; calId: string; title: string; kitKey: string; start?: string | null }[]
  checkins: BriefCheckin[]
  /** Early steps for later items that fall on this day ("buy a present" two days before a party). */
  ahead?: { occKey: string; title: string; day: Ymd; start?: string | null; step: BriefStep }[]
  toCheck: number
  builtAt: number
}

/** Someone's answer to the brief. "always" applies to every item of that kind (kitKey); "once" to one occurrence. */
export interface PlannerAnswerEvent extends EventBase {
  type: 'planner-answer'
  occKey: string
  kitKey?: string
  itemId?: string
  answer: 'skip' | 'keep' | 'change' | 'add' | 'remove' | 'stop'
  scope: 'once' | 'always'
  title?: string
  lead?: StepLead
  who?: 'anyone' | 'adult'
  note?: string
  by: MemberId
}

export type PlannerEvent = PlannerGoalEvent | PlannerAcceptEvent | PlannerSettingsEvent | PlannerPlanEvent | PlannerActionEvent | PlannerBriefEvent | PlannerAnswerEvent

export interface PlannerState {
  goals: Record<string, PlannerGoalEvent>
  plans: Record<string, PlannerPlanEvent>
  decisions: Record<string, PlannerAcceptEvent>
  settings?: PlannerSettingsEvent
  /** Learned kinds of step, by name. */
  learned: Record<string, PlannerActionEvent>
  briefs: Record<Ymd, PlannerBriefEvent>
  /** Answers to the brief, oldest first (the last 300). */
  answers: PlannerAnswerEvent[]
}

export const emptyPlanner = (): PlannerState => ({ goals: {}, plans: {}, decisions: {}, learned: {}, briefs: {}, answers: [] })
