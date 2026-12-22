import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import * as A from '@/family/actions'
import { useCalm } from '@/app/calm'
import { useApp, useFamily, useMe, useNow } from '@/app/context'
import { addDays, hmOf, ymdOf } from '@/family/dates'
import { phaseOf } from '@/family/home/look'
import { bitOfTimer } from '@/family/home/bits'
import { tickActivity } from '@/family/projectActions'
import { planOf } from '@/family/home/split'
import { elapsedMs, elapsedSec, fmtClock, remainingSec, totalSec } from '@/family/timers'
import type { TimerState } from '@/family/types'
import { cancelTaskReminder } from '@/screens/family/shared'
import { doneToastText } from '@/ui/celebrateLogic'
import { useTimerAlarm, useWakeLock } from '@/ui/timers'
import { BackBar, Page, Pick, Sunset } from './parts'
import { useTasks } from './useTasks'

/** In words, for anyone who'd rather not watch the seconds. */
const inWords = (left: number): string => (left <= 0 ? 'Time’s up' : left <= 120 ? 'Nearly there' : 'Plenty of time')

function useTimerFacts(t: TimerState | undefined, now: number) {
  const calm = useCalm()
  const total = t ? totalSec(t) : 0
  const left = t ? remainingSec(t, now) : undefined
  const shown = !t ? '' : left === undefined ? fmtClock(elapsedSec(t, now)) : calm.hideCountdowns ? inWords(left) : left <= 0 ? 'Time’s up' : fmtClock(left)
  return { calm, total, left, over: left !== undefined && left <= 0, shown, gone: total ? Math.min(1, 1 - (left ?? 0) / total) : 0 }
}

/** The countdown: the sun goes down as the time goes by. The timer itself is the classic one (it keeps going when the
 * phone sleeps, and any phone can see it), so it can be opened from either look. */
export function HomeTimer() {
  const { id } = useParams()
  const nav = useNavigate()
  const [q] = useSearchParams()
  const { act, toast, sync } = useApp()
  const f = useFamily()
  const me = useMe()!
  const now = useNow(1000)
  const t = id ? f.timers[id] : undefined
  const { calm, left, over, shown, gone } = useTimerFacts(t, now)
  const { move } = useTasks()
  useTimerAlarm(t, now)
  useWakeLock(t?.status === 'running')

  if (!t || t.status === 'done' || t.status === 'cancelled') return <Navigate to="/home" replace />
  if (t.purpose !== 'focus' && t.purpose !== 'other') return <Navigate to={`/timer/${t.id}`} replace />

  const task = t.taskId ? f.tasks[t.taskId] : undefined
  const plan = task && planOf(f, task)
  const oneOff = !!task && !task.recur
  // A bit of homework, or a break between bits: both go back to the homework's bits afterwards.
  const bit = bitOfTimer(f, t.taskId)
  const then = bit?.homeworkId ?? q.get('then') ?? undefined
  const after = then ? `/home/bits/${encodeURIComponent(then)}?just=1` : '/home'
  const running = t.status === 'running'

  const finish = () => {
    const evs = A.finishTimer(me.id, f, t.id, elapsedMs(t, Date.now()), {}, Date.now())
    act(bit ? [...evs, ...tickActivity(me.id, f, bit.a, true)] : evs)
    const done = evs.find((e) => e.type === 'task-done')
    toast(done && done.type === 'task-done' ? doneToastText(calm.celebrate, done.coins ?? 0, !!done.needsCheck) : bit ? 'One more bit done.' : then ? 'Break over.' : 'Timer finished.')
    if (t.taskId) void cancelTaskReminder(sync, t.taskId)
    nav(after, { replace: true })
  }
  const longer = () => act(A.extendTimer(me.id, t.id, 300))
  const notToday = () => {
    act(A.cancelTimer(me.id, t.id))
    if (task && oneOff) move([{ task, to: addDays(ymdOf(Date.now()), 1) }])
    toast(oneOff ? 'Moved to tomorrow.' : 'Stopped. No harm done.')
    nav('/home', { replace: true })
  }
  const sub = over ? 'No rush. Finish your thought.' : !running ? 'Paused. Pick it up when you’re ready.' : left === undefined ? 'So far' : calm.hideCountdowns ? 'Watch the sun go down.' : `Until ${hmOf(now + left * 1000)}`

  return (
    <Page dark={phaseOf(now) === 'evening'} className="hh-timer">
      <BackBar title={plan ? plan.title : bit ? (f.projects[bit.a.projectId]?.title ?? 'Homework') : then ? 'A breather' : 'Doing it now'} right={plan ? `${plan.done} of ${plan.total} done` : undefined} onBack={() => nav('/home')} />
      <h1>{t.label}</h1>
      <Sunset gone={gone} />
      <div className="hh-clock">
        <div role="timer" aria-live="off" className={over || (calm.hideCountdowns && left !== undefined) ? 'words' : undefined}>
          {shown}
        </div>
        <p>{sub}</p>
      </div>
      {over ? (
        <section className="hh-stack" aria-label="How did it go?">
          <h2>How did it go?</h2>
          <Pick on={false} title="All done" sub={bit ? 'Tick this bit off' : task ? 'Tick it off' : 'Finish the timer'} onClick={finish} />
          <Pick on={false} title="A bit longer" sub="5 more minutes" onClick={longer} />
          <Pick on={false} title="Not today" sub={oneOff ? 'Put it on tomorrow instead' : 'Stop here'} onClick={notToday} />
        </section>
      ) : (
        <>
          <div className="hh-two">
            <button type="button" className="hh-btn quiet" onClick={() => act(running ? A.pauseTimer(me.id, t.id) : A.resumeTimer(me.id, t.id))}>
              {running ? 'Pause' : 'Carry on'}
            </button>
            {left !== undefined && (
              <button type="button" className="hh-btn quiet" onClick={longer}>
                +5 min
              </button>
            )}
          </div>
          <button type="button" className="hh-btn" onClick={finish}>
            Done
          </button>
          <div className="hh-links centre">
            {left !== undefined && (
              <button type="button" className="hh-text" onClick={() => calm.set({ hideCountdowns: !calm.hideCountdowns })}>
                {calm.hideCountdowns ? 'Show the numbers' : 'Hide the numbers'}
              </button>
            )}
            <button type="button" className="hh-text" onClick={notToday}>
              Not today
            </button>
          </div>
        </>
      )}
    </Page>
  )
}

/** The timer while you're on Today: time left, and a pause within reach. */
export function RunningBar({ timer: t }: { timer: TimerState }) {
  const { act } = useApp()
  const me = useMe()!
  const now = useNow(1000)
  const { shown, gone, left, over } = useTimerFacts(t, now)
  useTimerAlarm(t, now)
  const running = t.status === 'running'
  return (
    <section className="hh-running" aria-label={`Timer: ${t.label}`}>
      <div className="hh-running-row">
        <Link to={`/home/timer/${t.id}`} className="grow">
          <strong>{t.label}</strong>
          <small>{over ? 'Tap to finish' : !running ? 'Paused' : left === undefined ? 'Counting up' : `Until ${hmOf(now + left * 1000)}`}</small>
        </Link>
        <span role="timer" aria-live="off">{shown}</span>
        {!over && (
          <button type="button" onClick={() => act(running ? A.pauseTimer(me.id, t.id) : A.resumeTimer(me.id, t.id))}>
            {running ? 'Pause' : 'Carry on'}
          </button>
        )}
      </div>
      <div className="hh-running-track" aria-hidden="true">
        <i style={{ width: `${gone * 100}%` }} />
      </div>
    </section>
  )
}
