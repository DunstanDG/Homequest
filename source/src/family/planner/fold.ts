/**
 * Folding planner events into PlannerState. Plans come from the planner over the network, so their shape is checked
 * here (like travel/fold.ts): a malformed plan or step is dropped rather than breaking the screen.
 */
import type { AppEvent } from '@/engine/types'
import type { PlannerEvent, PlannerPlanEvent, PlannerState, PlannerStep, PlanStatus, StepState, StepWho } from './types'

const TYPES = new Set<string>(['planner-goal', 'planner-accept', 'planner-settings', 'planner-plan', 'planner-action'])
export const isPlannerEvent = (ev: AppEvent): ev is AppEvent & PlannerEvent => TYPES.has(ev.type)

const STATUSES = new Set<string>(['thinking', 'ready', 'active', 'blocked', 'failed', 'rejected', 'cancelled', 'done'])
const WHO = new Set<string>(['anyone', 'adult', 'none'])
const STATES = new Set<string>(['pending', 'running', 'task', 'done'])
const YMD = /^\d{4}-\d{2}-\d{2}$/
const str = (v: unknown, max = 80): string | undefined => (typeof v === 'string' && v.length ? v.slice(0, max) : undefined)
const num = (v: unknown, lo: number, hi: number): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : undefined)

export function cleanStep(s: unknown): PlannerStep | undefined {
  if (!s || typeof s !== 'object') return undefined
  const o = s as Record<string, unknown>
  const stepId = str(o.stepId, 12)
  const title = str(o.title, 60)
  const action = str(o.action, 60)
  const minutes = num(o.minutes, 0, 1440)
  if (!stepId || !title || !action || minutes === undefined || !WHO.has(o.who as string)) return undefined
  return {
    stepId,
    action,
    title,
    who: o.who as StepWho,
    minutes,
    after: Array.isArray(o.after) ? o.after.filter((a): a is string => typeof a === 'string').slice(0, 20) : [],
    suggested: str(o.suggested),
    state: STATES.has(o.state as string) ? (o.state as StepState) : 'pending',
    taskId: str(o.taskId, 120),
    assignee: str(o.assignee),
    readyAt: num(o.readyAt, 0, 9e15),
    doneAt: num(o.doneAt, 0, 9e15),
    skipped: o.skipped === true || undefined,
    shop: str(o.shop, 40),
  }
}

function cleanPlan(ev: PlannerPlanEvent): PlannerPlanEvent | undefined {
  if (!str(ev.goalId, 80) || !str(ev.planId, 80) || !STATUSES.has(ev.status)) return undefined
  const steps = Array.isArray(ev.steps) ? ev.steps.slice(0, 60).map(cleanStep).filter((s): s is PlannerStep => !!s) : []
  return {
    ...ev,
    status: ev.status as PlanStatus,
    title: str(ev.title, 60),
    date: typeof ev.date === 'string' && YMD.test(ev.date) ? ev.date : undefined,
    steps,
    minutes: num(ev.minutes, 0, 100_000),
    message: str(ev.message, 300),
    learned: Array.isArray(ev.learned) ? ev.learned.filter((l): l is string => typeof l === 'string').slice(0, 20) : undefined,
  }
}

export function applyPlannerEvent(prev: PlannerState, ev: AppEvent & PlannerEvent): PlannerState {
  switch (ev.type) {
    case 'planner-goal':
      if (!str(ev.goalId) || typeof ev.text !== 'string') return prev
      return { ...prev, goals: { ...prev.goals, [ev.goalId]: ev } }
    case 'planner-accept':
      if (!str(ev.goalId) || !str(ev.planId)) return prev
      return { ...prev, decisions: { ...prev.decisions, [ev.goalId]: ev } }
    case 'planner-settings':
      return { ...prev, settings: ev }
    case 'planner-plan': {
      const p = cleanPlan(ev)
      return p ? { ...prev, plans: { ...prev.plans, [p.goalId]: p } } : prev
    }
    case 'planner-action':
      if (!ev.action || typeof ev.action.name !== 'string') return prev
      return { ...prev, learned: { ...prev.learned, [ev.action.name]: ev } }
    default:
      return prev
  }
}

/** Has this plan's latest version been answered (for this planId)? */
export const decisionFor = (st: PlannerState, plan: PlannerPlanEvent) => {
  const d = st.decisions[plan.goalId]
  return d && d.planId === plan.planId ? d : undefined
}

/** Goals to show, newest first: live ones, then finished in the last 14 days. */
export function goalList(st: PlannerState, now: number): { goal: PlannerState['goals'][string]; plan?: PlannerPlanEvent }[] {
  const rows = Object.values(st.goals)
    .filter((g) => !g.deleted)
    .map((goal) => ({ goal, plan: st.plans[goal.goalId] }))
  const old = (p?: PlannerPlanEvent) => !!p && ['done', 'rejected', 'cancelled'].includes(p.status) && now - p.ts > 14 * 86_400_000
  return rows.filter((r) => !old(r.plan)).sort((a, b) => b.goal.ts - a.goal.ts)
}
