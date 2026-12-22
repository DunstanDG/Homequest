import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import * as A from '@/family/actions'
import { useApp, useCalCtx, useFamily, useMe, useNow } from '@/app/context'
import { tasksFor } from '@/family/calendar'
import { nextUpOrder, plannedAt } from '@/family/calmToday'
import { finishCheckin } from '@/family/checkin/actions'
import { checkinOf } from '@/family/checkin/checkin'
import { habitsForPart } from '@/family/checkin/habits'
import { fmtDuration, shortDay, ymdOf } from '@/family/dates'
import { bandsFor, headline, monthAhead, nextJourney, oneToSettle, rowId, timesFor, weekLines } from '@/family/home/look'
import { scheduleDump } from '@/family/planActions'
import { dayPlanOf } from '@/family/travel/daily'
import { rescheduleTaskReminder } from '@/screens/family/shared'
import { BandRows, Page, Pick, Ribbon, Steps, WeekRows } from './parts'

const STEPS = ['Today', 'Week', 'Month', 'Your three'] as const
export const THREE = 3

/** The morning look: today, the week, one question about what's further off, then up to three things that matter.
 * Nothing is saved until the button at the bottom, and "Later" leaves it for whenever. */
export function MorningLook() {
  const f = useFamily()
  const me = useMe()!
  const ctx = useCalCtx()
  const { act, toast, sync, settings, updateSettings } = useApp()
  const nav = useNavigate()
  const now = useNow(60_000)
  const today = ymdOf(now)
  const [i, setI] = useState(0)
  const go = (n: number) => {
    setI(n)
    document.querySelector('.app-body')?.scrollTo({ top: 0 })
  }

  const bands = useMemo(() => bandsFor(ctx, me.id, today), [ctx, me.id, today])
  const week = useMemo(() => weekLines(ctx, me.id, today), [ctx, me.id, today])
  const month = useMemo(() => monthAhead(ctx, me.id, today), [ctx, me.id, today])
  const journey = nextJourney(f, me.id, today, now)
  const habits = habitsForPart(f, me.id, 'morning', today).shown.filter((h) => !h.done).length

  // Settled once, when the look opens, so answering it doesn't bring up another question.
  const [settle] = useState(() => oneToSettle(f, me.id, today, settings.home?.asked))
  const [times] = useState(() => (settle ? timesFor(ctx, me.id, today, settle.minutes) : []))
  const [time, setTime] = useState<number>()

  const planned = plannedAt(dayPlanOf(f, me.id, today)?.blocks)
  const open = nextUpOrder(tasksFor(ctx, me.id, today, now), now, planned)
  const [all, setAll] = useState(false)
  const [keys, setKeys] = useState<string[]>(() => (settings.home?.three?.day === today ? settings.home.three.keys : []))
  const offered = all ? open : open.slice(0, 5)
  const chosen = keys.filter((k) => open.some((r) => rowId(r) === k))

  const afterMonth = () => {
    if (settle) {
      updateSettings({ home: { ...settings.home, asked: { ...recent(settings.home?.asked, today), [settle.ref]: today } } })
      const at = time === undefined ? undefined : times[time]
      if (at) {
        if (settle.kind === 'dump') act(scheduleDump(me.id, f, settle.item, { date: at.date, time: at.time, assignee: me.id }))
        else act(A.saveTask(me.id, { ...bodyOf(settle.task), date: at.date, time: at.time }))
        const taskId = settle.kind === 'dump' ? (settle.item.taskId ?? `dump-${settle.item.itemId}`) : settle.task.taskId
        void rescheduleTaskReminder(sync, settings, taskId, settle.title, at.date, at.time)
        toast(`${settle.title}: ${shortDay(at.date)}, ${at.time}.`)
        setTime(undefined)
      }
    }
    go(3)
  }
  const finish = () => {
    const was = checkinOf(f, me.id, today, 'morning')
    updateSettings({ home: { ...settings.home, three: { day: today, keys: chosen } } })
    act(finishCheckin(me.id, me.id, today, 'morning', { mood: was?.mood, why: was?.why, note: was?.note }))
    nav('/home', { replace: true })
  }

  return (
    <Page className="hh-look">
      <Steps names={STEPS} at={i} />
      {i === 0 && (
        <>
          <h1>{headline(me.name, bands, now)}</h1>
          <Ribbon bands={bands} now={now} />
          {(bands.length > 0 || journey) && (
            <section className="hh-card">
              {journey && (
                <p className="hh-leave">
                  <strong>Leave at {journey.leaveBy}</strong> for {journey.toName}
                </p>
              )}
              <BandRows bands={bands} />
            </section>
          )}
          {habits > 0 && (
            <Link className="hh-text" to="/checkin/morning">
              {habits === 1 ? 'One morning habit to tick' : `${habits} morning habits to tick`}
            </Link>
          )}
          <Foot>
            <button type="button" className="hh-btn" onClick={() => go(1)}>
              Looks right
            </button>
          </Foot>
        </>
      )}
      {i === 1 && (
        <>
          <h1>Your next seven days</h1>
          <section className="hh-card">
            <WeekRows days={week} today={today} />
          </section>
          <Foot>
            <button type="button" className="hh-btn" onClick={() => go(2)}>
              Next
            </button>
          </Foot>
        </>
      )}
      {i === 2 && (
        <>
          {settle ? (
            <>
              <h1>One thing to settle: {settle.title}</h1>
              <p>{times.length ? `About ${fmtDuration(settle.minutes)}. These times look free.` : 'Nothing free in the next ten days. It can wait.'}</p>
              <div className="hh-stack">
                {times.map((t, n) => (
                  <Pick key={`${t.date}${t.time}`} on={time === n} title={`${shortDay(t.date)}, ${t.time}`} onClick={() => setTime(time === n ? undefined : n)} />
                ))}
              </div>
            </>
          ) : (
            <h1>Nothing to settle this month.</h1>
          )}
          {month.length > 0 && (
            <section className="hh-card">
              <h2 className="hh-small">Further ahead, nothing to do today</h2>
              <ul className="hh-rows">
                {month.map((m) => (
                  <li key={`${m.date}${m.title}`}>
                    <time className="wide">{shortDay(m.date)}</time>
                    <span className="grow">{m.title}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <Foot>
            <button type="button" className="hh-btn" onClick={afterMonth}>
              {settle && time !== undefined ? 'Put it there' : settle ? 'Ask me another day' : 'Next'}
            </button>
          </Foot>
        </>
      )}
      {i === 3 && (
        <>
          <h1>What would make today a good one?</h1>
          <p>{open.length ? 'Pick up to three. Everything else can wait.' : 'Your list is clear. Today can just be today.'}</p>
          <div className="hh-stack">
            {offered.map((r) => {
              const k = rowId(r)
              const on = chosen.includes(k)
              const at = r.task.time ?? planned[r.task.taskId] ?? planned[r.task.title.trim().toLowerCase()]
              return (
                <Pick
                  key={k}
                  on={on}
                  disabled={!on && chosen.length >= THREE}
                  title={r.task.title}
                  sub={[r.task.minutes ? `${r.task.minutes} min` : '', at ? `at ${at}` : ''].filter(Boolean).join(', ') || undefined}
                  onClick={() => setKeys(on ? chosen.filter((x) => x !== k) : [...chosen, k])}
                />
              )
            })}
          </div>
          {open.length > 5 && (
            <button type="button" className="hh-text" onClick={() => setAll(!all)}>
              {all ? 'Show fewer' : `Show all ${open.length}`}
            </button>
          )}
          {open.length > 0 && (
            <p className="hh-strong" aria-live="polite">
              {chosen.length === 0 ? 'None is fine too.' : chosen.length === THREE ? 'That’s three. Take one off to swap.' : `${chosen.length} picked.`}
            </p>
          )}
          <Foot>
            <button type="button" className="hh-btn" onClick={finish}>
              Start the day
            </button>
          </Foot>
        </>
      )}
    </Page>
  )
}

export function Foot({ children }: { children: React.ReactNode }) {
  return <footer className="hh-foot">{children}</footer>
}

/** Forget what was asked more than a week ago, so this phone's memory stays small. */
function recent(asked: Record<string, string> | undefined, today: string): Record<string, string> {
  const from = new Date(Date.parse(`${today}T12:00:00Z`) - 8 * 86_400_000).toISOString().slice(0, 10)
  return Object.fromEntries(Object.entries(asked ?? {}).filter(([, d]) => d >= from))
}

export function bodyOf<T extends { type: string; id: string; ts: number; day: string; learnerId: string; v: number }>(e: T): Omit<T, 'type' | 'id' | 'ts' | 'day' | 'learnerId' | 'v'> {
  const { type: _y, id: _i, ts: _t, day: _d, learnerId: _l, v: _v, ...rest } = e
  return rest
}
