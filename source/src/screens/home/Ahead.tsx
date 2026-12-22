import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import * as A from '@/family/actions'
import { useApp, useCalCtx, useFamily, useMe, useNow } from '@/app/context'
import { freeSlots, monthTitle } from '@/family/calendar'
import { addDays, addMonths, dayOfMonth, endOfMonth, fmtDuration, isYmd, longDay, shortDay, startOfMonth, toMin, weekday, ymdOf } from '@/family/dates'
import { bandsFor, monthMarks, openSpaces, settleQueue, spaceName, weekLines, whenIn, type BandKind } from '@/family/home/look'
import { IDEA_SEEDS, rankIdeas, voters } from '@/family/ideas'
import { scheduleDump } from '@/family/planActions'
import type { Hm, Ymd } from '@/family/types'
import { rescheduleTaskReminder } from '@/screens/family/shared'
import { Icon } from '@/ui/icons'
import { Foot, bodyOf } from './MorningLook'
import { BackBar, Chips, Page, Pick, Ribbon, Tabs, WeekRows } from './parts'

const tabs = (month: boolean) => [
  { to: '/home/ahead', label: 'Week', on: !month },
  { to: '/home/month', label: 'Month', on: month },
]
const KEY: [BandKind, string][] = [['fixed', 'Fixed'], ['do', 'To do'], ['fun', 'Fun'], ['together', 'Together'], ['go', 'Travel']]

export function AheadWeek() {
  const f = useFamily()
  const me = useMe()!
  const ctx = useCalCtx()
  const today = ymdOf(useNow(60_000))
  const days = useMemo(() => weekLines(ctx, me.id, today), [ctx, me.id, today])
  const spaces = useMemo(() => openSpaces(ctx, me.id, today), [ctx, me.id, today])
  return (
    <Page>
      <Tabs label="How far ahead" items={tabs(false)} />
      <h1>{spaces.length === 0 ? 'A full week. Go gently.' : spaces.length === 1 ? 'One open space this week.' : 'Two open spaces this week.'}</h1>
      {spaces.length > 0 && (
        <div className="hh-two">
          {spaces.map((s) => (
            <Link key={s.date} className="hh-btn quiet" to={`/home/make?d=${s.date}&s=${s.start}&e=${s.end}`}>
              {spaceName(s)}
            </Link>
          ))}
        </div>
      )}
      <section className="hh-card">
        <WeekRows days={days} today={today} />
      </section>
      <ul className="hh-legend" aria-label="What the colours mean">
        {KEY.map(([k, label]) => (
          <li key={k}>
            <i className={`hh-key ${k}`} aria-hidden="true" />
            {label}
          </li>
        ))}
      </ul>
      <nav className="hh-more" aria-label="More for the week">
        <Link to="/home/family">See the family’s day</Link>
        <Link to="/calendar">Open the full calendar</Link>
        <Link to="/plan">Lists, meals, routines and projects</Link>
        {f.travel.features && <Link to="/home/alerts">Today’s alerts</Link>}
      </nav>
    </Page>
  )
}

export function AheadMonth() {
  const f = useFamily()
  const me = useMe()!
  const ctx = useCalCtx()
  const { settings } = useApp()
  const today = ymdOf(useNow(60_000))
  const [month, setMonth] = useState<Ymd>(startOfMonth(today))
  const [day, setDay] = useState<Ymd>(today)
  const marks = useMemo(() => monthMarks(ctx, me.id, month), [ctx, me.id, month])
  const queue = settleQueue(f, me.id, today, settings.home?.asked).slice(0, 3)
  const blanks = weekday(month)
  const last = dayOfMonth(endOfMonth(month))
  const shift = (n: number) => {
    const m = startOfMonth(addMonths(month, n))
    setMonth(m)
    setDay(m === startOfMonth(today) ? today : m)
  }
  const on = marks[day] ?? []
  return (
    <Page>
      <Tabs label="How far ahead" items={tabs(true)} />
      <h1>{queue.length === 0 ? 'Nothing waiting to be settled.' : queue.length === 1 ? 'One thing to settle.' : `${['Two', 'Three'][queue.length - 2]} things to settle, one a day.`}</h1>
      <section className="hh-card hh-monthcard">
        <div className="hh-bar">
          <button type="button" className="hh-icon" aria-label="Month before" onClick={() => shift(-1)}>
            <Icon name="back" size={20} />
          </button>
          <h2 className="grow">{monthTitle(month)}</h2>
          <button type="button" className="hh-icon" aria-label="Month after" onClick={() => shift(1)}>
            <Icon name="chevron" size={20} />
          </button>
        </div>
        <div className="hh-month">
          {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
            <span key={i} aria-hidden="true">
              {d}
            </span>
          ))}
          {Array.from({ length: blanks }, (_, i) => (
            <span key={`b${i}`} />
          ))}
          {Array.from({ length: last }, (_, i) => {
            const d = addDays(month, i)
            const m = marks[d] ?? []
            return (
              <button key={d} type="button" className={[d === day ? 'on' : '', d < today ? 'past' : '', d === today ? 'today' : ''].filter(Boolean).join(' ') || undefined} aria-pressed={d === day} aria-label={`${longDay(d)}${m.length ? `, ${m.map((x) => x.title).join(', ')}` : ''}`} onClick={() => setDay(d)}>
                {i + 1}
                <i className={m[0] ? `hh-key ${m[0].kind}` : undefined} />
              </button>
            )
          })}
        </div>
      </section>
      <section className="hh-card" aria-live="polite">
        <h2 className="hh-small">{longDay(day)}</h2>
        {on.length ? (
          <ul className="hh-rows">
            {on.map((m, i) => (
              <li key={i}>
                <time>{m.start ?? 'All day'}</time>
                <i className={`hh-key ${m.kind}`} aria-hidden="true" />
                <span className="grow">{m.title}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p>Nothing out of the ordinary.</p>
        )}
      </section>
      {queue.length > 0 && (
        <section className="hh-card">
          <h2 className="hh-small">I’ll ask about these in your morning looks</h2>
          <ul className="hh-rows">
            {queue.map((s) => (
              <li key={s.ref}>
                <span className="grow">{s.title}</span>
                <small>{fmtDuration(s.minutes)}</small>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Page>
  )
}

type Kind = 'fun' | 'do' | 'together'
interface Option {
  id: string
  title: string
  sub?: string
  minutes: number
}
const SOLO = ['A walk, just you', 'An hour with a book', 'A long bath and an early night', 'See a friend']

/** An open space, and what it's for. One tap to choose, and the strip shows where it lands. */
export function MakeTime() {
  const f = useFamily()
  const me = useMe()!
  const ctx = useCalCtx()
  const { act, toast, sync, settings } = useApp()
  const nav = useNavigate()
  const [q] = useSearchParams()
  const today = ymdOf(useNow(60_000))
  const date: Ymd = isYmd(q.get('d')) && q.get('d')! >= today ? q.get('d')! : addDays(today, 1)
  const hm = (v: string | null, or: Hm): Hm => (v && /^\d{2}:\d{2}$/.test(v) ? (v as Hm) : or)
  const start = hm(q.get('s'), '10:00')
  const end = hm(q.get('e'), '18:00')
  const room = Math.max(15, toMin(end) - toMin(start))
  const [kind, setKind] = useState<Kind>('fun')
  const [pick, setPick] = useState<string>()
  const [own, setOwn] = useState('')
  const bands = useMemo(() => bandsFor(ctx, me.id, date), [ctx, me.id, date])
  // Everyone's shared part of this space, which may start later or be shorter.
  const shared = useMemo(() => freeSlots(ctx, { members: voters(f), from: date, days: 1, minMinutes: 60, window: { start, end } })[0], [ctx, f, date, start, end])

  const options: Option[] = useMemo(() => {
    if (kind === 'fun') {
      const from = Number(date.slice(8)) % SOLO.length
      return [...[0, 1].map((n) => ({ id: `solo:${n}`, title: SOLO[(from + n) % SOLO.length]!, minutes: Math.min(room, 90) })), { id: 'free', title: 'Leave it free', sub: 'Nothing else gets planned there', minutes: room }]
    }
    if (kind === 'do')
      return settleQueue(f, me.id, today)
        .filter((s) => s.minutes <= room)
        .slice(0, 4)
        .map((s) => ({ id: s.ref, title: s.title, sub: fmtDuration(s.minutes), minutes: s.minutes }))
    if (!shared) return []
    const mins = Math.min(shared.minutes, 120)
    const liked = rankIdeas(f).filter((t) => t.score >= 0).slice(0, 3).map((t) => ({ id: `idea:${t.idea.id}`, title: t.idea.title, sub: t.yes.length ? `${t.yes.length} said yes` : undefined, minutes: mins }))
    return liked.length ? liked : IDEA_SEEDS.slice(0, 3).map((s, n) => ({ id: `seed:${n}`, title: s.title, minutes: mins }))
  }, [kind, f, me.id, today, room, shared, date])

  const chosen: Option | undefined = pick === 'own' ? { id: 'own', title: own.trim(), minutes: Math.min(room, kind === 'together' && shared ? shared.minutes : room, 120) } : options.find((o) => o.id === pick)
  const base = kind === 'together' && shared ? shared : { start, end }
  const when = chosen && whenIn(base, kind === 'do' || chosen.id.startsWith('solo') ? { title: '' } : { title: chosen.title, kind: f.ideas[chosen.id.slice(5)]?.kind }, chosen.minutes)
  const from = when?.start ?? base.start
  const until = when?.end

  const save = () => {
    if (!chosen?.title || !until) return
    if (kind === 'do' && pick !== 'own') {
      const s = settleQueue(f, me.id, today).find((x) => x.ref === chosen.id)
      if (!s) return
      const taskId = s.kind === 'dump' ? (s.item.taskId ?? `dump-${s.item.itemId}`) : s.task.taskId
      act(s.kind === 'dump' ? scheduleDump(me.id, f, s.item, { date, time: from, assignee: me.id }) : A.saveTask(me.id, { ...bodyOf(s.task), date, time: from }))
      void rescheduleTaskReminder(sync, settings, taskId, s.title, date, from)
    } else if (kind === 'do') act(A.saveTask(me.id, { title: chosen.title, assignee: me.id, kind: 'chore', part: 'any', date, time: from, minutes: Math.min(chosen.minutes, 60) }))
    else {
      const idea = chosen.id.startsWith('idea:') ? f.ideas[chosen.id.slice(5)] : undefined
      if (idea) act(A.planIdea(me.id, idea, { date, start: from, end: until }))
      else act(A.saveCal(me.id, { title: chosen.id === 'free' ? 'Kept free' : chosen.title, date, start: from, end: until, allDay: false, members: kind === 'together' ? [] : [me.id], everyone: kind === 'together' || undefined, category: 'social', busy: true }))
    }
    toast(`${chosen.id === 'free' ? 'Kept free' : chosen.title}: ${shortDay(date)}, ${from}.`)
    nav('/home/ahead', { replace: true })
  }

  return (
    <Page className="hh-look">
      <BackBar title={longDay(date)} onBack={() => nav('/home/ahead')} />
      <h1>{fmtDuration(room)}, from {start}. What’s it for?</h1>
      <Chips<Kind>
        label="What kind of time"
        value={kind}
        options={[
          { id: 'fun', label: 'Fun' },
          { id: 'do', label: 'To do' },
          { id: 'together', label: 'Together' },
        ]}
        onChange={(v) => {
          if (!v) return
          setKind(v)
          setPick(undefined)
          setOwn('')
        }}
      />
      <Ribbon bands={bands} extra={chosen && until ? { key: 'x', start: from, end: until, kind, title: chosen.title } : undefined} />
      {kind === 'together' && !shared ? (
        <p>Someone’s busy for all of this one, so it can’t be for everyone. Fun or a job still fits.</p>
      ) : (
        <>
          {options.length > 0 && (
            <div className="hh-stack">
              {options.map((o) => (
                <Pick key={o.id} on={pick === o.id} title={o.title} sub={o.sub} onClick={() => setPick(pick === o.id ? undefined : o.id)} />
              ))}
            </div>
          )}
          <label className="hh-field">
            <span>{options.length ? 'Or something of your own' : 'What would you like to get done?'}</span>
            <input
              value={own}
              maxLength={80}
              onChange={(e) => {
                setOwn(e.target.value)
                setPick(e.target.value.trim() ? 'own' : undefined)
              }}
            />
          </label>
          {chosen && until && (
            <p className="hh-strong" aria-live="polite">
              {from} to {until}
              {kind === 'together' ? ', in everyone’s calendar.' : '.'}
            </p>
          )}
        </>
      )}
      <Foot>
        <button type="button" className="hh-btn" disabled={!chosen?.title} onClick={save}>
          Add it
        </button>
      </Foot>
    </Page>
  )
}
