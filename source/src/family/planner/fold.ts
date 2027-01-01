/**
 * Folding planner events into PlannerState. Plans come from the planner over the network, so their shape is checked
 * here (like travel/fold.ts): a malformed plan or step is dropped rather than breaking the screen.
 */
import type { AppEvent } from '@/engine/types'
import type { BriefItem, BriefStep, PlannerAnswerEvent, PlannerBriefEvent, PlannerEvent, PlannerPlanEvent, PlannerState, PlannerStep, PlanStatus, PrepMode, StepState, StepWho } from './types'

const TYPES = new Set<string>(['planner-goal', 'planner-accept', 'planner-settings', 'planner-plan', 'planner-action', 'planner-brief', 'planner-answer'])
export const isPlannerEvent = (ev: AppEvent): ev is AppEvent & PlannerEvent => TYPES.has(ev.type)

const STATUSES = new Set<string>(['queued', 'thinking', 'ready', 'active', 'blocked', 'failed', 'rejected', 'cancelled', 'done'])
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
      return { ...prev, settings: { ...ev, prep: PREPS.has(ev.prep as string) ? ev.prep : undefined } }
    case 'planner-plan': {
      const p = cleanPlan(ev)
      return p ? { ...prev, plans: { ...prev.plans, [p.goalId]: p } } : prev
    }
    case 'planner-action':
      if (!ev.action || typeof ev.action.name !== 'string') return prev
      return { ...prev, learned: { ...prev.learned, [ev.action.name]: ev } }
    case 'planner-brief': {
      const b = cleanBrief(ev)
      return b ? { ...prev, briefs: { ...prev.briefs, [b.forDay]: b } } : prev
    }
    case 'planner-answer':
      if (!str(ev.occKey, 200) || !ANSWERS.has(ev.answer)) return prev
      return { ...prev, answers: [...prev.answers, ev].slice(-300) }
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

// ------------------------------------------------------------------ the brief

const ANSWERS = new Set<string>(['skip', 'keep', 'change', 'add', 'remove', 'stop'])
const BRIEF_STATES = new Set<string>(['assumed', 'kept', 'skipped', 'changed', 'added'])
const PREPS = new Set<string>(['ask', 'auto', 'off'])
const LEAD = /^(evening-before|morning|before|on-the-way|days-before:[1-7])$/

function cleanBriefStep(s: unknown): BriefStep | undefined {
  if (!s || typeof s !== 'object') return undefined
  const o = s as Record<string, unknown>
  const id = str(o.id, 60)
  const title = str(o.title, 60)
  const at = num(o.at, 0, 9e15)
  const taskId = str(o.taskId, 120)
  if (!id || !title || at === undefined || !taskId || !BRIEF_STATES.has(o.state as string)) return undefined
  return {
    id,
    title,
    who: o.who === 'adult' ? 'adult' : 'anyone',
    minutes: num(o.minutes, 1, 1440) ?? 10,
    lead: (typeof o.lead === 'string' && LEAD.test(o.lead) ? o.lead : 'before') as BriefStep['lead'],
    at,
    assignee: str(o.assignee),
    state: o.state as BriefStep['state'],
    check: o.check === true,
    source: o.source === 'learned' ? 'learned' : o.source === 'added' ? 'added' : 'starter',
    taskId,
  }
}

function cleanBriefItem(i: unknown): BriefItem | undefined {
  if (!i || typeof i !== 'object') return undefined
  const o = i as Record<string, unknown>
  const occKey = str(o.occKey, 200)
  const calId = str(o.calId, 120)
  const title = str(o.title, 120)
  if (!occKey || !calId || !title) return undefined
  return {
    occKey,
    calId,
    title,
    start: str(o.start, 5) ?? null,
    end: str(o.end, 5) ?? null,
    allDay: o.allDay === true,
    members: Array.isArray(o.members) ? o.members.filter((m): m is string => typeof m === 'string').slice(0, 20) : [],
    everyone: o.everyone === true,
    kitKey: str(o.kitKey, 80) ?? '',
    kitSource: o.kitSource === 'learned' ? 'learned' : o.kitSource === 'unknown' ? 'unknown' : 'starter',
    steps: Array.isArray(o.steps) ? o.steps.slice(0, 12).map(cleanBriefStep).filter((s): s is BriefStep => !!s) : [],
  }
}

function cleanBrief(ev: PlannerBriefEvent): PlannerBriefEvent | undefined {
  if (typeof ev.forDay !== 'string' || !YMD.test(ev.forDay)) return undefined
  const items = Array.isArray(ev.items) ? ev.items.slice(0, 40).map(cleanBriefItem).filter((i): i is BriefItem => !!i) : []
  const unknown = Array.isArray(ev.unknown)
    ? ev.unknown.filter((u) => u && typeof u.title === 'string' && typeof u.occKey === 'string').slice(0, 20)
    : []
  const checkins = Array.isArray(ev.checkins)
    ? ev.checkins.filter((c) => c && typeof c.goalId === 'string' && typeof c.title === 'string').slice(0, 10)
    : []
  const ahead = Array.isArray(ev.ahead)
    ? ev.ahead
        .map((a) => (a && typeof a.title === 'string' && typeof a.occKey === 'string' ? { ...a, step: cleanBriefStep(a.step) } : undefined))
        .filter((a): a is NonNullable<PlannerBriefEvent['ahead']>[number] => !!a && !!a.step)
        .slice(0, 20)
    : []
  return { ...ev, prep: PREPS.has(ev.prep as string) ? ev.prep : undefined, items, unknown, checkins, ahead, toCheck: num(ev.toCheck, 0, 99) ?? 0, builtAt: num(ev.builtAt, 0, 9e15) ?? ev.ts }
}

/** The latest answer for a step that the brief hasn't caught up with yet, so a tap shows straight away. */
export function pendingAnswer(st: PlannerState, brief: PlannerBriefEvent, item: BriefItem, stepId: string): PlannerAnswerEvent | undefined {
  let found: PlannerAnswerEvent | undefined
  for (const a of st.answers) {
    if (a.ts <= brief.builtAt || a.itemId !== stepId) continue
    if (a.occKey === item.occKey || (a.scope === 'always' && a.kitKey === item.kitKey)) found = a
  }
  return found
}

/** A step as it should look now: the brief's view, with any newer answer laid on top. */
export function liveStep(st: PlannerState, brief: PlannerBriefEvent, item: BriefItem, step: BriefStep): BriefStep {
  const a = pendingAnswer(st, brief, item, step.id)
  if (!a) return step
  if (a.answer === 'skip' || a.answer === 'remove') return { ...step, state: 'skipped', check: false }
  if (a.answer === 'keep') return { ...step, state: 'kept', check: false }
  if (a.answer === 'change') return { ...step, state: 'changed', title: a.title?.trim() || step.title, check: false }
  return step
}

/** The family's choice for suggested prep. The planner reads a missing one the same way. */
export const prepMode = (st: PlannerState): PrepMode => st.settings?.prep ?? 'ask'

/** Nobody has said yes or no yet, and it won't be added until they do. */
export const isSuggestion = (brief: PlannerBriefEvent, step: BriefStep): boolean => brief.prep === 'ask' && step.state === 'assumed'

/** Will this step become a task as things stand? */
export const stepIsOn = (brief: PlannerBriefEvent, step: BriefStep): boolean => step.state !== 'skipped' && !isSuggestion(brief, step)

/** Steps added since the brief was built (shown greyed until the planner rebuilds). */
export function pendingAdds(st: PlannerState, brief: PlannerBriefEvent, item: BriefItem): PlannerAnswerEvent[] {
  return st.answers.filter(
    (a) => a.ts > brief.builtAt && a.answer === 'add' && (a.occKey === item.occKey || (a.scope === 'always' && a.kitKey === item.kitKey)) && !item.steps.some((s) => s.id === a.itemId),
  )
}
