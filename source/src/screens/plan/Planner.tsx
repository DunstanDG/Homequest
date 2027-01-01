import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useApp, useFamily, useMe, useNow } from '@/app/context'
import { fmtDuration, friendlyDay, hmOf, ymdOf } from '@/family/dates'
import { decidePlan, deleteGoal, changePlannerSettings, retryGoal, saveGoal } from '@/family/planner/actions'
import { decisionFor, goalList } from '@/family/planner/fold'
import type { PlannerGoalEvent, PlannerPlanEvent, PlannerStep } from '@/family/planner/types'
import type { Member, Ymd } from '@/family/types'
import { ScreenHead } from '@/ui/fam'
import { Icon } from '@/ui/icons'
import { usePeople } from '@/screens/family/shared'

const EXAMPLES = ['Washing done and put away', 'Friends round for dinner on Saturday', 'Spare room ready for visitors', 'Tidy the garden']

/**
 * "Work it out": say what you want done and the planner (on the home server) works out the steps: what has to come
 * first, what to buy, what can happen at the same time. Nothing happens until someone accepts the plan; then each step
 * turns up on the right person's Today only when everything before it is done.
 */
export function Planner() {
  const nav = useNavigate()
  const { act, toast } = useApp()
  const f = useFamily()
  const me = useMe()!
  const people = usePeople()
  const now = useNow(30_000)
  const today = ymdOf(now)
  const [text, setText] = useState('')
  const [byDay, setByDay] = useState<Ymd | ''>('')
  const rows = goalList(f.planner, now)
  const isParent = me.role === 'parent'
  const name = (id?: string) => (id ? (f.members[id]?.name ?? 'Someone') : 'Someone')

  const add = () => {
    const t = text.trim()
    if (t.length < 3) return
    act(saveGoal(me.id, { text: t, date: byDay || undefined }))
    setText('')
    setByDay('')
    toast('Working it out. The plan will appear here.')
  }

  return (
    <div className="screen plan planner">
      <ScreenHead eyebrow="Plan" title="Work it out" onBack={() => nav(-1)} />
      <p className="note">Say what you want done. The planner works out the steps, what has to come first and what to buy, and only shows each step when it’s ready to do.</p>

      <section className="card planner-new">
        <label className="field">
          <span>What do you want done?</span>
          <input value={text} maxLength={200} placeholder={EXAMPLES[0]} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        </label>
        <div className="chips">
          {EXAMPLES.map((x) => (
            <button key={x} type="button" className="chip" onClick={() => setText(x)}>
              {x}
            </button>
          ))}
        </div>
        <label className="field">
          <span>By (optional)</span>
          <input type="date" value={byDay} min={today} onChange={(e) => setByDay(e.target.value as Ymd)} />
        </label>
        <button type="button" className="btn primary" disabled={text.trim().length < 3} onClick={add}>
          <Icon name="compass" size={16} /> Work it out
        </button>
      </section>

      {rows.length === 0 && <p className="muted planner-empty">Nothing yet. Plans you make show up here.</p>}
      <ul className="planner-goals">
        {rows.map(({ goal, plan }) => (
          <li key={goal.goalId}>
            <GoalCard goal={goal} plan={plan} now={now} today={today} isParent={isParent} name={name}
              onAccept={(p, yes) => act(decidePlan(me.id, goal.goalId, p.planId, yes))}
              onRetry={() => act(retryGoal(me.id, goal))}
              onStop={() => act(deleteGoal(me.id, goal))} />
          </li>
        ))}
      </ul>

      {isParent && <PlannerSettings people={people} today={today} onSave={(s) => act(changePlannerSettings(me.id, f.planner, s))} />}
    </div>
  )
}

function stepLine(s: PlannerStep, name: (id?: string) => string, now: number): { icon: string; text: string } {
  if (s.state === 'done') return { icon: '✓', text: s.skipped ? 'skipped' : 'done' }
  if (s.state === 'running' && s.readyAt) {
    const until = s.readyAt + s.minutes * 60_000
    return { icon: '⏳', text: until > now ? `until about ${hmOf(until)}` : 'nearly done' }
  }
  if (s.state === 'task') return { icon: '▶', text: `on ${name(s.assignee)}’s list` }
  if (s.who === 'none') return { icon: '⏳', text: `waits ${fmtDuration(s.minutes)}` }
  const who = s.who === 'adult' ? 'a grown-up' : 'anyone'
  return { icon: '·', text: `${who}, ${fmtDuration(s.minutes)}` }
}

function GoalCard(props: {
  goal: PlannerGoalEvent
  plan?: PlannerPlanEvent
  now: number
  today: Ymd
  isParent: boolean
  name: (id?: string) => string
  onAccept: (p: PlannerPlanEvent, yes: boolean) => void
  onRetry: () => void
  onStop: () => void
}) {
  const { goal, plan, now, today, isParent, name } = props
  const f = useFamily()
  const [open, setOpen] = useState(plan?.status === 'ready')
  const fresh = plan && plan.goalTs === goal.ts
  const status = fresh ? plan.status : undefined
  const title = (fresh && plan.title) || goal.text
  const steps = fresh ? plan.steps : []
  const done = steps.filter((s) => s.state === 'done').length
  const waitingTooLong = !fresh && now - goal.ts > 3 * 60_000
  const answered = fresh && plan ? decisionFor(f.planner, plan) : undefined

  let line: string
  switch (status) {
    case undefined:
      line = waitingTooLong ? 'The planner hasn’t picked this up yet. It runs on the home server; check it’s running.' : 'Sent to the planner…'
      break
    case 'thinking':
      line = 'Working it out. This can take a minute or two.'
      break
    case 'ready':
      line = `${steps.length} steps, about ${fmtDuration(plan!.minutes ?? 0)} of hands-on time${plan!.date ? `, for ${friendlyDay(plan!.date, today)}` : ''}.`
      break
    case 'active':
      line = `${done} of ${steps.length} steps done.`
      break
    case 'done':
      line = 'All done. 🎉'
      break
    case 'rejected':
      line = 'Not now.'
      break
    case 'cancelled':
      line = 'Stopped.'
      break
    default:
      line = plan!.message ?? (status === 'blocked' ? 'Waiting for something outside the house.' : 'The planner couldn’t do this one.')
  }

  return (
    <article className={`card planner-goal is-${status ?? 'sent'}`}>
      <button type="button" className="planner-goal-head" aria-expanded={open} onClick={() => setOpen(!open)} disabled={!steps.length}>
        <span className="grow">
          <strong>{title}</strong>
          <small className="muted">{line}</small>
        </span>
        {steps.length > 0 && <Icon name="chevron" size={18} />}
      </button>
      {status === 'active' && steps.length > 0 && (
        <div className="progress" aria-hidden="true">
          <span style={{ width: `${Math.round((done / steps.length) * 100)}%` }} />
        </div>
      )}
      {open && steps.length > 0 && (
        <ol className="planner-steps">
          {steps.map((s) => {
            const l = stepLine(s, name, now)
            return (
              <li key={s.stepId} className={`step is-${s.state}`}>
                <span className="step-icon" aria-hidden="true">
                  {l.icon}
                </span>
                <span className="grow">
                  {s.title}
                  <small className="muted"> {l.text}</small>
                </span>
              </li>
            )
          })}
        </ol>
      )}
      {fresh && plan!.learned && plan!.learned.length > 0 && status === 'ready' && (
        <p className="muted small">New to the planner: {plan!.learned.length === 1 ? 'one kind of step' : `${plan!.learned.length} kinds of step`}. Have a look they make sense.</p>
      )}
      <div className="row-actions">
        {status === 'ready' && isParent && !answered && (
          <>
            <button type="button" className="btn primary small" onClick={() => props.onAccept(plan!, true)}>
              <Icon name="check" size={16} /> Start this plan
            </button>
            <button type="button" className="btn ghost small" onClick={() => props.onAccept(plan!, false)}>
              Not now
            </button>
          </>
        )}
        {status === 'ready' && !isParent && <small className="muted">A grown-up can start this plan.</small>}
        {(status === 'failed' || status === 'blocked' || status === 'rejected' || waitingTooLong) && (
          <button type="button" className="btn ghost small" onClick={props.onRetry}>
            <Icon name="refresh" size={16} /> Try again
          </button>
        )}
        {status !== 'done' && status !== 'cancelled' && (
          <button type="button" className="btn ghost small" onClick={props.onStop}>
            <Icon name="trash" size={16} /> {status === 'active' ? 'Stop this plan' : 'Remove'}
          </button>
        )}
      </div>
    </article>
  )
}

function PlannerSettings({ people, today, onSave }: { people: Member[]; today: Ymd; onSave: (s: { drivers?: string[]; carOut?: Ymd[] }) => void }) {
  const f = useFamily()
  const s = f.planner.settings
  const parents = people.filter((m) => m.role === 'parent')
  const drivers = s?.drivers ?? parents.map((m) => m.id)
  const carOut = (s?.carOut ?? []).filter((d) => d >= today)
  const outToday = carOut.includes(today)
  const toggleDriver = (id: string) => onSave({ drivers: drivers.includes(id) ? drivers.filter((d) => d !== id) : [...drivers, id], carOut })
  return (
    <details className="card planner-settings">
      <summary>What the planner should know</summary>
      <p className="muted small">Who can drive to the shops:</p>
      <div className="chips">
        {parents.map((m) => (
          <button key={m.id} type="button" className={`chip${drivers.includes(m.id) ? ' selected' : ''}`} aria-pressed={drivers.includes(m.id)} onClick={() => toggleDriver(m.id)}>
            {m.emoji ?? ''} {m.name}
          </button>
        ))}
      </div>
      <button type="button" className={`chip${outToday ? ' selected' : ''}`} aria-pressed={outToday} onClick={() => onSave({ drivers, carOut: outToday ? carOut.filter((d) => d !== today) : [...carOut, today] })}>
        🚗 The car is out today
      </button>
    </details>
  )
}
