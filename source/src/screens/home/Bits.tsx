import { useState } from 'react'
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import * as A from '@/family/actions'
import { breakdownAvailable, requestBreakdown } from '@/app/breakdown'
import { useApp, useFamily, useMe, useNow } from '@/app/context'
import { addDays, dayName, fmtDuration, ymdOf } from '@/family/dates'
import { bitTimerTaskId, bitsOf, closeBits, saveBits, splitBit, type Bit } from '@/family/home/bits'
import { phaseOf } from '@/family/home/look'
import { homeworkDone, minutesFor } from '@/family/homework'
import { tickActivity } from '@/family/projectActions'
import { activeTimers } from '@/family/timers'
import { Foot, bodyOf } from './MorningLook'
import { BackBar, Page, Pick } from './parts'
import { useTasks } from './useTasks'

/** One piece of homework in small bits: split it, do one with the timer, then carry on, rest or save the rest. */
export function Bits() {
  const { taskId } = useParams()
  const [q, setQ] = useSearchParams()
  const nav = useNavigate()
  const { act, toast, sync, demo } = useApp()
  const f = useFamily()
  const me = useMe()!
  const now = useNow(60_000)
  const today = ymdOf(now)
  const t = taskId ? f.tasks[taskId] : undefined
  const { tick } = useTasks()
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState('')
  const [text, setText] = useState('')
  const [draft, setDraft] = useState<string[]>([])
  if (!t || t.kind !== 'homework' || t.deleted || (t.assignee !== me.id && me.role !== 'parent') || homeworkDone(f, t)) return <Navigate to={me.role === 'child' ? '/home/homework' : '/home'} replace />

  const title = t.subject ? `${t.subject}: ${t.title}` : t.title
  const back = me.role === 'child' ? '/home/homework' : `/home/child/${t.assignee}?t=homework`
  const bits = bitsOf(f, t.taskId)
  const done = bits.filter((b) => b.done).length
  const next = bits.find((b) => !b.done)
  const ai = breakdownAvailable(sync, demo) && !t.priv
  const dark = phaseOf(now) === 'evening'
  const canSave = !!t.date && t.date > addDays(today, 1)

  const ask = async (bit?: Bit) => {
    setWaiting(true)
    setError('')
    const res = await requestBreakdown(sync, demo, {
      goal: bit?.a.title ?? title,
      ...(bit ? { projectGoal: title, path: [title, bit.a.title], siblings: bits.filter((b) => b !== bit).map((b) => b.a.title) } : {}),
      minutes: bit?.a.minutes ?? minutesFor(t),
      grain: bit ? 5 : 10,
      who: 'child',
    })
    setWaiting(false)
    if (!res.ok) return setError(res.error)
    const steps = res.result.tasks.map((x) => ({ title: x.title, minutes: x.estimated_minutes }))
    act(bit ? splitBit(me.id, f, bit.a, steps) : saveBits(me.id, f, t, steps))
  }
  const start = (b: Bit) => {
    const id = bitTimerTaskId(b.a.activityId)
    const going = activeTimers(f, { memberId: me.id }).find((x) => x.taskId === id)
    if (going) return nav(`/home/timer/${going.id}`)
    const { timerId, events } = A.startTimer(me.id, { memberId: me.id, label: b.a.title, plannedSec: b.a.minutes * 60, taskId: id, taskDate: 'any', purpose: 'focus' })
    act(events)
    nav(`/home/timer/${timerId}`)
  }
  const handIn = () => {
    tick({ task: t, date: t.date ?? 'any', overdue: false })
    act(closeBits(me.id, f, t.taskId))
    nav('/home', { replace: true })
  }
  const saveRest = () => {
    const to = addDays(today, 1)
    act(A.saveTask(me.id, { ...bodyOf(t), doOn: to }))
    toast(`The rest is saved for ${dayName(to, true)}.`)
    nav('/home', { replace: true })
  }
  const rest = () => {
    const { timerId, events } = A.startTimer(me.id, { memberId: me.id, label: 'Break', plannedSec: 300, purpose: 'other' })
    act(events)
    nav(`/home/timer/${timerId}?then=${encodeURIComponent(t.taskId)}`)
  }
  const meter = (
    <div className="hh-bits" role="img" aria-label={`${done} of ${bits.length} bits done`}>
      {bits.map((b, i) => (
        <i key={b.a.activityId} className={b.done ? 'done' : i === bits.findIndex((x) => !x.done) ? 'on' : ''} />
      ))}
    </div>
  )

  // Just finished a bit: what next?
  if (q.get('just') && bits.length > 0)
    return (
      <Page dark={dark} className="hh-look">
        <BackBar title={title} right={`${done} of ${bits.length} done`} onBack={() => nav(back)} />
        {meter}
        <h1>{!next ? 'That’s every bit done.' : done * 2 === bits.length ? 'Halfway there. What next?' : 'One more bit done. What next?'}</h1>
        <div className="hh-stack">
          {next ? (
            <>
              <Pick on={false} title="Carry on" sub={`${next.a.title}, ${next.a.minutes} min`} onClick={() => start(next)} />
              <Pick on={false} title="Take a break" sub="5 minutes, then back to it" onClick={rest} />
              {canSave && <Pick on={false} title="Save the rest" sub={`For ${dayName(addDays(today, 1), true)}`} onClick={saveRest} />}
            </>
          ) : (
            <Pick on={false} title="It’s finished" sub="Tick the homework off" onClick={handIn} />
          )}
          <Pick on={false} title="See all the bits" onClick={() => setQ({}, { replace: true })} />
        </div>
      </Page>
    )

  if (!bits.length)
    return (
      <Page dark={dark} className="hh-look">
        <BackBar title={title} right={fmtDuration(minutesFor(t))} onBack={() => nav(back)} />
        <h1>Let’s make it smaller.</h1>
        <p>{ai ? 'I can suggest some bits, or you can write your own.' : 'Write the first small thing you’d do, then the next.'}</p>
        {ai && !draft.length && (
          <button type="button" className="hh-btn" disabled={waiting} onClick={() => void ask()}>
            {waiting ? 'Thinking it through…' : 'Suggest some bits'}
          </button>
        )}
        {error && (
          <p role="alert" className="hh-strong">
            {error} You can still write your own.
          </p>
        )}
        {draft.length > 0 && (
          <ul className="hh-card hh-rows">
            {draft.map((d, i) => (
              <li key={i}>
                <span className="grow">{d}</span>
                <small>10 min</small>
              </li>
            ))}
          </ul>
        )}
        <form
          className="hh-add"
          onSubmit={(e) => {
            e.preventDefault()
            if (!text.trim()) return
            setDraft([...draft, text.trim()])
            setText('')
          }}
        >
          <input aria-label="Add a bit" value={text} maxLength={120} onChange={(e) => setText(e.target.value)} placeholder="Get my book and pens out" />
          <button type="submit" className="hh-mini" disabled={!text.trim()}>
            Add
          </button>
        </form>
        {draft.length > 1 && (
          <Foot>
            <button type="button" className="hh-btn" onClick={() => act(saveBits(me.id, f, t, draft.map((d) => ({ title: d, minutes: 10 }))))}>
              Use these
            </button>
          </Foot>
        )}
      </Page>
    )

  return (
    <Page dark={dark} className="hh-look">
      <BackBar title={title} right={`${done} of ${bits.length} done`} onBack={() => nav(back)} />
      <h1>{!next ? 'That’s every bit done.' : done === 0 ? `${bits.length} small bits. Start with the first.` : `Next: ${next.a.title}`}</h1>
      {meter}
      <div className="hh-stack">
        {bits.map((b) => (
          <Pick key={b.a.activityId} on={b.done} title={b.a.title} sub={`${b.a.minutes} min`} onClick={() => act(tickActivity(me.id, f, b.a, !b.done))} />
        ))}
      </div>
      {error && (
        <p role="alert" className="hh-strong">
          {error}
        </p>
      )}
      <Foot>
        {next ? (
          <>
            <button type="button" className="hh-btn" onClick={() => start(next)}>
              Start the clock, {next.a.minutes} min
            </button>
            <div className="hh-links centre">
              {ai && next.a.minutes >= 10 && (
                <button type="button" className="hh-text" disabled={waiting} onClick={() => void ask(next)}>
                  {waiting ? 'Thinking…' : 'Make this one smaller'}
                </button>
              )}
              {canSave && (
                <button type="button" className="hh-text" onClick={saveRest}>
                  Save the rest
                </button>
              )}
            </div>
          </>
        ) : (
          <button type="button" className="hh-btn" onClick={handIn}>
            Tick the homework off
          </button>
        )}
      </Foot>
    </Page>
  )
}
