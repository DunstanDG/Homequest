import { useMemo, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { breakdownAvailable, requestBreakdown } from '@/app/breakdown'
import { useApp, useFamily, useMe, useNow } from '@/app/context'
import { fmtDuration, friendlyDay, shortDay, ymdOf } from '@/family/dates'
import { phaseOf } from '@/family/home/look'
import { BIG_STEP_MIN, canSplit, splitTask, unsplit, stepDays, type Pace } from '@/family/home/split'
import { cancelTaskReminder } from '@/screens/family/shared'
import { uid } from '@/engine/rng'
import { Icon } from '@/ui/icons'
import { Foot } from './MorningLook'
import { BackBar, Chips, Page } from './parts'

interface Step {
  id: string
  title: string
  minutes: number
}

/** Split a job into small steps, split any step that still feels big, then find each one a day. Suggestions come from
 * the same breakdown as Projects, and only when asked: opening this sends nothing anywhere. */
export function SplitScreen() {
  const { taskId } = useParams()
  const nav = useNavigate()
  const { act, toast, sync, demo, repo } = useApp()
  const f = useFamily()
  const me = useMe()!
  const now = useNow(60_000)
  const today = ymdOf(now)
  const night = phaseOf(now) === 'evening'
  const t = taskId ? f.tasks[taskId] : undefined
  const [steps, setSteps] = useState<Step[]>([])
  const [text, setText] = useState('')
  const [waiting, setWaiting] = useState<string>()
  const [error, setError] = useState('')
  const [stage, setStage] = useState<'steps' | 'days'>('steps')
  const [pace, setPace] = useState<Pace>('daily')
  const days = useMemo(() => stepDays(steps.length, pace, today, t?.date), [steps.length, pace, today, t?.date])
  const ai = breakdownAvailable(sync, demo)
  const total = steps.reduce((s, x) => s + x.minutes, 0)

  if (t?.kind === 'homework') return <Navigate to={`/home/bits/${encodeURIComponent(t.taskId)}`} replace />
  if (!t || !canSplit(t))
    return (
      <Page dark={night} className="hh-look">
        <BackBar title="Split it" onBack={() => nav('/home')} />
        <h1>This one can’t be split here.</h1>
        <p>It may be done already, or belong to school, a private list or a plan of its own.</p>
      </Page>
    )

  /** Ask for steps for the whole job, or for one step that's still too big (which its own steps then replace). */
  const suggest = async (step?: Step) => {
    setWaiting(step?.id ?? 'all')
    setError('')
    const res = await requestBreakdown(sync, demo, {
      goal: step?.title ?? t.title,
      ...(step ? { projectGoal: t.title, path: [t.title, step.title], siblings: steps.filter((s) => s.id !== step.id).map((s) => s.title) } : {}),
      minutes: step?.minutes ?? t.minutes,
      grain: step ? 5 : 10,
      who: f.members[t.assignee]?.role === 'child' ? 'child' : 'parent',
    })
    setWaiting(undefined)
    if (!res.ok) return setError(res.error)
    const fresh = res.result.tasks.map((x) => ({ id: uid('sp'), title: x.title, minutes: x.estimated_minutes }))
    setSteps((prev) => (step ? prev.flatMap((s) => (s.id === step.id ? fresh : [s])) : [...prev, ...fresh]))
  }
  const add = () => {
    const title = text.trim()
    if (!title) return
    setSteps([...steps, { id: uid('sp'), title, minutes: 10 }])
    setText('')
  }
  const save = () => {
    const evs = splitTask(me.id, f, t, steps, days)
    if (!evs.length) return
    act(evs)
    void cancelTaskReminder(sync, t.taskId)
    toast('Split. You’ll only see each step on its day.', { undo: () => act(unsplit(me.id, repo.family(), t, evs)) })
    nav('/home', { replace: true })
  }

  if (stage === 'days')
    return (
      <Page dark={night} className="hh-look">
        <BackBar title={t.title} right={t.date && t.date > today ? `By ${shortDay(t.date)}` : undefined} onBack={() => setStage('steps')} />
        <h1>When should they happen?</h1>
        <Chips<Pace>
          label="How to spread the steps"
          value={pace}
          options={[
            { id: 'daily', label: 'A bit each day' },
            { id: 'one-sitting', label: 'One sitting' },
          ]}
          onChange={(v) => v && setPace(v)}
        />
        <section className="hh-card">
          <ul className="hh-rows">
            {steps.map((s, i) => (
              <li key={s.id}>
                <time className="wide">{friendlyDay(days[i]!, today)}</time>
                <span className="grow">{s.title}</span>
                <small>{s.minutes} min</small>
              </li>
            ))}
          </ul>
        </section>
        <p>Each step shows up on its day. {pace === 'daily' ? 'If one slips, move it in your evening look.' : `Allow about ${fmtDuration(total)}.`}</p>
        <Foot>
          <button type="button" className="hh-btn" onClick={save}>
            Put them in
          </button>
        </Foot>
      </Page>
    )

  return (
    <Page dark={night} className="hh-look">
      <BackBar title={t.title} right={t.date && t.date > today ? `By ${shortDay(t.date)}` : undefined} onBack={() => nav('/home')} />
      <h1>{steps.length ? 'Here it is in small steps.' : 'Let’s make it smaller.'}</h1>
      {!steps.length && <p>{ai ? 'I can suggest some steps, or you can write your own.' : 'Write the first small thing you’d do, then the next.'}</p>}
      {!steps.length && ai && (
        <button type="button" className="hh-btn" disabled={!!waiting} onClick={() => void suggest()}>
          {waiting ? 'Thinking it through…' : 'Suggest the steps'}
        </button>
      )}
      {steps.length > 0 && (
        <ul className="hh-card hh-splits">
          {steps.map((s) => (
            <li key={s.id}>
              <input aria-label="Step" value={s.title} maxLength={120} onChange={(e) => setSteps(steps.map((x) => (x.id === s.id ? { ...x, title: e.target.value } : x)))} />
              <small>{s.minutes} min</small>
              {ai && s.minutes >= BIG_STEP_MIN && (
                <button type="button" className="hh-mini" disabled={!!waiting} aria-label={`Split ${s.title}`} onClick={() => void suggest(s)}>
                  {waiting === s.id ? '…' : 'Split'}
                </button>
              )}
              <button type="button" className="hh-icon" aria-label={`Take off ${s.title}`} onClick={() => setSteps(steps.filter((x) => x.id !== s.id))}>
                <Icon name="x" size={18} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="hh-strong">
          {error} You can still write your own steps.
        </p>
      )}
      <form
        className="hh-add"
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <input aria-label="Add a step" value={text} maxLength={120} onChange={(e) => setText(e.target.value)} placeholder="Add a step" enterKeyHint="done" />
        <button type="submit" className="hh-mini" disabled={!text.trim()}>
          Add
        </button>
      </form>
      {steps.length > 0 && (
        <p className="hh-strong" aria-live="polite">
          {steps.length === 1 ? 'One step so far. Add at least one more.' : `${steps.length} steps, about ${fmtDuration(total)} in all.`}
        </p>
      )}
      {steps.length > 1 && (
        <Foot>
          <button type="button" className="hh-btn" disabled={!!waiting || steps.some((s) => !s.title.trim())} onClick={() => setStage('days')}>
            Find the time
          </button>
        </Foot>
      )}
    </Page>
  )
}
