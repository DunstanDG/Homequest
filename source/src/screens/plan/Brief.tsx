import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useApp, useFamily, useMe, useNow } from '@/app/context'
import { addDays, hmOf, shortDay, ymdOf } from '@/family/dates'
import { addStep, answerCheckin, answerStep, changePlannerSettings } from '@/family/planner/actions'
import { isSuggestion, liveStep, pendingAdds, prepMode, stepIsOn } from '@/family/planner/fold'
import type { BriefItem, BriefStep, PlannerBriefEvent, PrepMode, StepLead } from '@/family/planner/types'
import type { Ymd } from '@/family/types'
import { ScreenHead, Seg } from '@/ui/fam'
import { Icon } from '@/ui/icons'
import { Sheet } from '@/ui/primitives'

const LEADS: { value: StepLead; label: string }[] = [
  { value: 'evening-before', label: 'The evening before' },
  { value: 'morning', label: 'That morning' },
  { value: 'before', label: 'Just before' },
  { value: 'on-the-way', label: 'On the way' },
  { value: 'days-before:2', label: 'Two days before' },
]

const PREP: { id: PrepMode; label: string }[] = [
  { id: 'ask', label: 'Ask me first' },
  { id: 'auto', label: 'Add them' },
  { id: 'off', label: 'Off' },
]
const PREP_NOTE: Record<PrepMode, string> = {
  ask: 'Nothing becomes a task until a parent ticks it.',
  auto: 'Steps become tasks unless someone unticks them.',
  off: 'No suggestions. You can still add your own steps.',
}

/**
 * The brief (0.22): what's on, the prep the planner on the home server suggests, and goal check-ins. It's rebuilt
 * each evening (and whenever the calendar or an answer changes). The family picks what happens to suggestions: ask
 * first (nothing is added until a parent ticks it), add them unless unticked, or off. "Always" answers apply to every item of that kind, so the brief asks
 * less as it learns the household.
 */
export function Brief() {
  const nav = useNavigate()
  const f = useFamily()
  const me = useMe()!
  const now = useNow(60_000)
  const today = ymdOf(now)
  const tomorrow = addDays(today, 1)
  const [day, setDay] = useState<Ymd>(new Date(now).getHours() >= 15 ? tomorrow : today)
  const brief = f.planner.briefs[day]
  const canAnswer = me.role === 'parent'
  const name = (id?: string) => (id ? (f.members[id]?.name ?? 'Someone') : 'Someone')
  const when = (at: number) => {
    const d = ymdOf(at)
    const t = hmOf(at)
    return d === today ? `today ${t}` : d === tomorrow ? (Number(t.slice(0, 2)) >= 17 ? `tomorrow evening ${t}` : `tomorrow ${t}`) : `${shortDay(d)} ${t}`
  }

  return (
    <div className="screen plan brief">
      <ScreenHead eyebrow="Plan" title="Brief" onBack={() => nav(-1)} />
      <div className="chips brief-days" role="tablist" aria-label="Which day">
        {[
          [today, 'Today'],
          [tomorrow, 'Tomorrow'],
        ].map(([d, label]) => (
          <button key={d} type="button" role="tab" aria-selected={day === d} className={`chip${day === d ? ' selected' : ''}`} onClick={() => setDay(d as Ymd)}>
            {label}
          </button>
        ))}
      </div>
      {!brief ? (
        <p className="note">The planner on the home server writes this each evening. Nothing for this day yet.</p>
      ) : (
        <BriefBody brief={brief} canAnswer={canAnswer} name={name} when={when} actor={me.id} />
      )}
      {canAnswer && <PrepSetting actor={me.id} old={!!brief && !brief.prep} />}
    </div>
  )
}

function PrepSetting({ actor, old }: { actor: string; old: boolean }) {
  const { act } = useApp()
  const f = useFamily()
  const mode = prepMode(f.planner)
  return (
    <section className="card brief-item">
      <h3>Suggested prep steps</h3>
      <Seg options={PREP} value={mode} label="Suggested prep steps" onChange={(prep) => act(changePlannerSettings(actor, f.planner, { prep }))} />
      <p className="muted small">
        {old ? 'The planner on the home server needs updating before this takes effect. Until then, steps are added unless unticked.' : `${PREP_NOTE[mode]} This is for the whole family.`}
      </p>
    </section>
  )
}

function BriefBody({ brief, canAnswer, name, when, actor }: { brief: PlannerBriefEvent; canAnswer: boolean; name: (id?: string) => string; when: (at: number) => string; actor: string }) {
  const { act } = useApp()
  const f = useFamily()
  const live = (item: BriefItem) => item.steps.map((s) => liveStep(f.planner, brief, item, s))
  const planned = brief.items.flatMap((i) => live(i).filter((s) => stepIsOn(brief, s))).length
  const aheadItem = (a: NonNullable<PlannerBriefEvent['ahead']>[number]) => ({ occKey: a.occKey, kitKey: '', title: a.title, start: a.start }) as BriefItem
  const ahead = (brief.ahead ?? []).map((a) => ({ ...a, step: liveStep(f.planner, brief, aheadItem(a), a.step) }))
  const waiting = [...brief.items.flatMap((i) => live(i).map((step) => ({ item: i, step }))), ...ahead.map((a) => ({ item: aheadItem(a), step: a.step }))].filter((w) => isSuggestion(brief, w.step))
  const ask = brief.prep === 'ask'
  const [editing, setEditing] = useState<{ item: BriefItem; step: BriefStep; suggested: boolean } | undefined>()
  const [adding, setAdding] = useState<BriefItem | undefined>()
  const nothing = !brief.items.length && !brief.checkins.length && !brief.ahead?.length

  return (
    <>
      {nothing ? (
        <p className="note">Nothing on and nothing to get ready. 🌿</p>
      ) : (
        <p className="note">
          {brief.items.length} thing{brief.items.length === 1 ? '' : 's'} on · {planned} step{planned === 1 ? '' : 's'} planned
          {ask
            ? waiting.length
              ? ` · ${waiting.length} suggested. Tick the ones you want. Nothing is added until you do.`
              : '.'
            : brief.prep === 'off'
              ? '.'
              : `${brief.toCheck ? ` · ${brief.toCheck} to check` : ''}. I’ve assumed these: untick anything that isn’t needed, or tap to change it. If you do nothing, they go ahead.`}
        </p>
      )}
      {canAnswer && waiting.length > 1 && (
        <button type="button" className="btn small" onClick={() => act(waiting.flatMap((w) => answerStep(actor, w.item, { itemId: w.step.id, answer: 'keep', scope: 'once' })))}>
          Add all {waiting.length}
        </button>
      )}

      {ahead.length > 0 && (
        <section className="card brief-item">
          <h3>Getting ready for later</h3>
          <ul className="brief-steps">
            {ahead.map((a) => (
              <li key={a.step.taskId} className={`brief-step is-${a.step.state}`}>
                <input
                  type="checkbox"
                  checked={stepIsOn(brief, a.step)}
                  disabled={!canAnswer}
                  aria-label={stepIsOn(brief, a.step) ? `Not needed: ${a.step.title}` : `Add: ${a.step.title}`}
                  onChange={() => act(answerStep(actor, aheadItem(a), { itemId: a.step.id, answer: stepIsOn(brief, a.step) ? 'skip' : 'keep', scope: 'once' }))}
                />
                <span className="grow">
                  {a.step.title}
                  <small className="muted"> {when(a.step.at)} · {name(a.step.assignee)} · for {a.title} ({shortDay(a.day)})</small>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {brief.items.map((item) => {
        const steps = live(item)
        const adds = pendingAdds(f.planner, brief, item)
        const unknown = brief.unknown.some((u) => u.occKey === item.occKey)
        return (
          <section key={item.occKey} className="card brief-item">
            <h3>
              {item.title}
              <small className="muted"> {item.allDay || !item.start ? 'all day' : item.start}{item.members.length ? ` · ${item.members.map((m) => name(m)).join(', ')}` : ''}</small>
            </h3>
            {unknown && !steps.length && <p className="muted small">New to me. I’ll work out what this needs when the home server has a moment. You can add steps yourself now.</p>}
            {!unknown && !steps.length && !adds.length && <p className="muted small">Nothing to get ready.</p>}
            <ul className="brief-steps">
              {steps.map((s) => {
                const on = stepIsOn(brief, s)
                return (
                  <li key={s.id} className={`brief-step is-${s.state}`}>
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={!canAnswer}
                      aria-label={on ? `Not needed: ${s.title}` : `Add: ${s.title}`}
                      onChange={() => act(answerStep(actor, item, { itemId: s.id, answer: on ? 'skip' : 'keep', scope: 'once' }))}
                    />
                    <button type="button" className="grow link-row" disabled={!canAnswer} onClick={() => setEditing({ item, step: s, suggested: isSuggestion(brief, s) })}>
                      {s.title}
                      {s.check && <span className="chip small new">new</span>}
                      <small className="muted"> {when(s.at)} · {name(s.assignee)}</small>
                    </button>
                  </li>
                )
              })}
              {adds.map((a) => (
                <li key={a.id} className="brief-step is-pending">
                  <span className="grow">
                    {a.title} <small className="muted">adding…</small>
                  </span>
                </li>
              ))}
            </ul>
            {canAnswer && (
              <button type="button" className="btn ghost small" onClick={() => setAdding(item)}>
                <Icon name="plus" size={16} /> Add a step
              </button>
            )}
          </section>
        )
      })}

      {brief.checkins.length > 0 && (
        <section className="card brief-item">
          <h3>Check-ins</h3>
          {brief.checkins.map((c) => (
            <div key={c.goalId} className="brief-checkin">
              <p>
                <strong>{c.title}</strong> <small className="muted">{c.done} of {c.total} done</small>
                <br />
                {c.question}
              </p>
              {canAnswer && (
                <div className="row-actions">
                  <button type="button" className="btn small primary" onClick={() => act(answerCheckin(actor, c.goalId, true))}>
                    Still on
                  </button>
                  <button type="button" className="btn small ghost" onClick={() => act(answerCheckin(actor, c.goalId, false))}>
                    Stop it
                  </button>
                </div>
              )}
            </div>
          ))}
        </section>
      )}

      <StepSheet editing={editing} onClose={() => setEditing(undefined)} actor={actor} />
      <AddSheet item={adding} onClose={() => setAdding(undefined)} actor={actor} />
    </>
  )
}

function StepSheet({ editing, onClose, actor }: { editing?: { item: BriefItem; step: BriefStep; suggested: boolean }; onClose: () => void; actor: string }) {
  const { act } = useApp()
  const [title, setTitle] = useState('')
  const [lead, setLead] = useState<StepLead>('before')
  const [changing, setChanging] = useState(false)
  if (!editing) return <Sheet open={false} onClose={onClose} children={null} />
  const { item, step, suggested } = editing
  const kind = item.title
  const answer = (a: Parameters<typeof answerStep>[2]) => {
    act(answerStep(actor, item, a))
    setChanging(false)
    onClose()
  }
  return (
    <Sheet open onClose={() => { setChanging(false); onClose() }} title={step.title}>
      <p className="muted small">For {kind}{item.start ? ` at ${item.start}` : ''}.</p>
      {!changing ? (
        <div className="sheet-actions">
          {step.state === 'skipped' ? (
            <button type="button" className="btn primary" onClick={() => answer({ itemId: step.id, answer: 'keep', scope: 'once' })}>
              Needed after all
            </button>
          ) : (
            <>
              {suggested && (
                <>
                  <button type="button" className="btn primary" onClick={() => answer({ itemId: step.id, answer: 'keep', scope: 'once' })}>
                    Add it this time
                  </button>
                  <button type="button" className="btn" onClick={() => answer({ itemId: step.id, answer: 'keep', scope: 'always' })}>
                    Always add for {kind}
                  </button>
                </>
              )}
              {step.check && !suggested && (
                <button type="button" className="btn primary" onClick={() => answer({ itemId: step.id, answer: 'keep', scope: 'always' })}>
                  Looks right
                </button>
              )}
              <button type="button" className="btn" onClick={() => answer({ itemId: step.id, answer: 'skip', scope: 'once' })}>
                Not needed this time
              </button>
              <button type="button" className="btn" onClick={() => answer({ itemId: step.id, answer: 'skip', scope: 'always' })}>
                Never needed for {kind}
              </button>
            </>
          )}
          <button type="button" className="btn ghost" onClick={() => { setTitle(step.title); setLead(step.lead); setChanging(true) }}>
            Change it…
          </button>
        </div>
      ) : (
        <div className="sheet-form">
          <label className="field">
            <span>Instead</span>
            <input value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} placeholder="Get lunch on the way" />
          </label>
          <label className="field">
            <span>When</span>
            <select value={lead} onChange={(e) => setLead(e.target.value as StepLead)}>
              {LEADS.map((l) => (
                <option key={l.value} value={l.value}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
          <div className="sheet-actions">
            <button type="button" className="btn primary" disabled={title.trim().length < 3} onClick={() => answer({ itemId: step.id, answer: 'change', scope: 'once', title, lead })}>
              Just this time
            </button>
            <button type="button" className="btn" disabled={title.trim().length < 3} onClick={() => answer({ itemId: step.id, answer: 'change', scope: 'always', title, lead })}>
              Every {kind}
            </button>
          </div>
        </div>
      )}
    </Sheet>
  )
}

function AddSheet({ item, onClose, actor }: { item?: BriefItem; onClose: () => void; actor: string }) {
  const { act } = useApp()
  const [title, setTitle] = useState('')
  const [lead, setLead] = useState<StepLead>('before')
  const [adult, setAdult] = useState(false)
  if (!item) return <Sheet open={false} onClose={onClose} children={null} />
  const add = (scope: 'once' | 'always') => {
    act(addStep(actor, item, title, lead, scope, adult ? 'adult' : 'anyone'))
    setTitle('')
    onClose()
  }
  return (
    <Sheet open onClose={onClose} title={`Add a step for ${item.title}`}>
      <div className="sheet-form">
        <label className="field">
          <span>What</span>
          <input value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} placeholder="Get lunch on the way" autoFocus />
        </label>
        <label className="field">
          <span>When</span>
          <select value={lead} onChange={(e) => setLead(e.target.value as StepLead)}>
            {LEADS.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} /> A grown-up job
        </label>
        <div className="sheet-actions">
          <button type="button" className="btn primary" disabled={title.trim().length < 3} onClick={() => add('once')}>
            Just this time
          </button>
          <button type="button" className="btn" disabled={title.trim().length < 3} onClick={() => add('always')}>
            Every {item.title}
          </button>
        </div>
      </div>
    </Sheet>
  )
}
