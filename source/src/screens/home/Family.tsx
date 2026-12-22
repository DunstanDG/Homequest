import { useMemo } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import * as A from '@/family/actions'
import { useApp, useCalCtx, useFamily, useMe, useNow } from '@/app/context'
import { bornBabies } from '@/family/arrival/arrival'
import { lastBaby } from '@/family/care'
import { addDays, ago, dayName, fmtDuration, friendlyDay, hmOf, longDay, shortDay, startOfWeek, ymdOf } from '@/family/dates'
import { allFreeFrom, bandsFor, detentionsFor, doingNow, NUMBER, weekLines } from '@/family/home/look'
import { bitsOf } from '@/family/home/bits'
import { homeworkSummary, minutesFor, suggestDoOn } from '@/family/homework'
import { planWeekFor } from '@/family/weekPlan'
import { gather } from '@/family/home/catchup'
import { rtSettingsOf, whenText } from '@/family/travel/roundTable'
import type { AgendaItem } from '@/family/calendar'
import type { Member, TaskEvent, Ymd } from '@/family/types'
import { Avatar } from '@/ui/fam'
import { Icon } from '@/ui/icons'
import { usePeople } from '@/screens/family/shared'
import { bodyOf } from './MorningLook'
import { BackBar, Chips, GoCard, Page, Ribbon, Tabs, WeekRows } from './parts'

/** One plain line about a child's homework. Never a count of what's late. */
export function homeworkLine(s: ReturnType<typeof homeworkSummary>): string {
  const need = s.unplanned.length + s.slipped.length + s.overdue.length
  if (!s.open.length) return s.waitingCheck.length ? 'All done. Something’s waiting for a check.' : 'Nothing set at the moment.'
  return need === 0 ? 'On track.' : need === 1 ? 'One piece needs a day.' : `${NUMBER[need] ?? need} pieces need a day.`
}

/** Everyone's day at a glance, the children's homework, and the way in to the Sunday catch-up. */
export function FamilyHub() {
  const f = useFamily()
  const me = useMe()!
  const ctx = useCalCtx()
  const now = useNow(60_000)
  const today = ymdOf(now)
  const people = usePeople()
  const kids = people.filter((p) => p.role === 'child')
  const free = allFreeFrom(ctx, today, now)
  const rt = rtSettingsOf(f)
  const weekOf = planWeekFor(f, today)
  const raised = gather(f, weekOf).raised.length
  const ordered = [me, ...people.filter((p) => p.id !== me.id)]
  return (
    <Page>
      <header className="hh-top">
        <span className="grow">
          {longDay(today)}, {hmOf(now)}
        </span>
      </header>
      <h1>{free === 'now' ? 'Everyone’s done for the day.' : free ? `Everyone’s free from ${free.at}.` : 'Here’s everyone today.'}</h1>
      <ul className="hh-card hh-people">
        {ordered.map((p) => (
          <PersonRow key={p.id} p={p} today={today} now={now} />
        ))}
        {bornBabies(f).map((b) => {
          const fed = lastBaby(f, b.id, 'feed')
          return (
            <li key={b.id}>
              <Link to="/care">
                <Avatar m={b} size={36} />
                <span className="grow">
                  <strong>{b.name}</strong> <small>{fed ? `fed ${ago(fed.at, now)}` : 'nothing logged yet'}</small>
                </span>
                <Icon name="chevron" size={18} />
              </Link>
            </li>
          )
        })}
      </ul>
      {kids.map((k) => (
        <GoCard key={k.id} to={`/home/child/${k.id}?t=homework`} title={`${k.name}’s homework`} sub={homeworkLine(homeworkSummary(ctx, k.id, today))} />
      ))}
      <GoCard to="/home/catchup" title="Family catch-up" sub={`${whenText(rt)}. ${raised === 0 ? 'Nothing raised yet.' : raised === 1 ? 'One thing raised so far.' : `${raised} things raised so far.`}`} />
      <nav className="hh-more" aria-label="More for the family">
        <Link to="/calendar?v=plans">Plans and ideas to vote on</Link>
        <Link to="/week">This week’s 5 and the agenda</Link>
      </nav>
    </Page>
  )
}

function PersonRow({ p, today, now }: { p: Member; today: Ymd; now: number }) {
  const ctx = useCalCtx()
  const bands = useMemo(() => bandsFor(ctx, p.id, today), [ctx, p.id, today])
  const body = (
    <>
      <Avatar m={p} size={36} />
      <span className="grow">
        <span>
          <strong>{p.name}</strong> <small>{doingNow(bands, now)}</small>
        </span>
        <Ribbon bands={bands} slim now={now} />
      </span>
    </>
  )
  return (
    <li>
      {p.role === 'child' ? (
        <Link to={`/home/child/${p.id}`}>
          {body}
          <Icon name="chevron" size={18} />
        </Link>
      ) : (
        <div>{body}</div>
      )}
    </li>
  )
}

/** When a detention is, said plainly, the same for the child and the parents. No reason is shown anywhere. */
export function DetentionCard({ items, note }: { items: readonly AgendaItem[]; note: string }) {
  if (!items.length) return null
  return (
    <section className="hh-card">
      {items.map((d) => (
        <p key={d.key}>
          <strong>
            {d.title}, {shortDay(d.date)}
          </strong>
          <small className="hh-block">
            {d.start ? `${d.start}${d.end ? ` to ${d.end}` : ''}. ` : ''}
            {note}
          </small>
        </p>
      ))}
    </section>
  )
}

/** A child's week and homework, for a parent. */
export function ChildPage() {
  const { id } = useParams()
  const f = useFamily()
  const me = useMe()!
  const ctx = useCalCtx()
  const nav = useNavigate()
  const [q] = useSearchParams()
  const now = useNow(60_000)
  const today = ymdOf(now)
  const kid = id ? f.members[id] : undefined
  if (!kid || kid.role !== 'child' || me.role !== 'parent') return <Navigate to="/home/family" replace />
  const hw = q.get('t') === 'homework'
  const s = homeworkSummary(ctx, kid.id, today)
  return (
    <Page>
      <BackBar title={kid.name} onBack={() => nav('/home/family')} right={<Avatar m={kid} size={34} />} />
      <Tabs
        label={`${kid.name}’s week`}
        items={[
          { to: `/home/child/${kid.id}`, label: 'Calendar', on: !hw },
          { to: `/home/child/${kid.id}?t=homework`, label: 'Homework', on: hw },
        ]}
      />
      {hw ? <ChildHomework kid={kid} s={s} today={today} now={now} /> : <ChildWeek kid={kid} today={today} />}
    </Page>
  )
}

function ChildWeek({ kid, today }: { kid: Member; today: Ymd }) {
  const ctx = useCalCtx()
  const from = startOfWeek(today)
  const days = useMemo(() => weekLines(ctx, kid.id, from), [ctx, kid.id, from])
  const next = days.find((d) => d.date > today && !/^(School|Nothing)/.test(d.text))
  return (
    <>
      <h1>{next ? `Next: ${next.text.split('. ')[0]!.replace(/, \d\d:\d\d$/, '')}, ${next.date === addDays(today, 1) ? 'tomorrow' : `on ${dayName(next.date, true)}`}.` : 'An ordinary week.'}</h1>
      <section className="hh-card">
        <WeekRows days={days} today={today} />
      </section>
      <DetentionCard items={detentionsFor(ctx, kid.id, today)} note={`${kid.name} sees this too.`} />
      <nav className="hh-more" aria-label={`More for ${kid.name}`}>
        <Link to="/calendar">Add to {kid.name}’s calendar</Link>
        <Link to="/school">Timetable and clubs</Link>
      </nav>
    </>
  )
}

function ChildHomework({ kid, s, today, now }: { kid: Member; s: ReturnType<typeof homeworkSummary>; today: Ymd; now: number }) {
  const f = useFamily()
  const me = useMe()!
  const { act, toast } = useApp()
  const check = (t: TaskEvent, yes: boolean) => {
    act(A.checkTask(me.id, t.taskId, t.date ?? 'any', yes ? 'approved' : 'rejected'))
    toast(yes ? 'Checked. Coins are in.' : `Sent back to ${kid.name}.`)
  }
  return (
    <>
      <h1>{homeworkLine(s)}</h1>
      {s.open.length > 0 && (
        <ul className="hh-card hh-hw">
          {s.open.map((t) => (
            <li key={t.taskId}>
              <HomeworkHead t={t} today={today} bits={bitsOf(f, t.taskId)} />
              {(!t.doOn || t.doOn < today) && <DayChips t={t} kidId={kid.id} today={today} now={now} label={`A day for ${t.title}`} />}
              {t.helpWanted && <p className="hh-strong">{kid.name} would like a hand with this.</p>}
            </li>
          ))}
        </ul>
      )}
      {s.waitingCheck.map((t) => (
        <section key={t.taskId} className="hh-card">
          <h2>{t.title}</h2>
          <p>{kid.name} has ticked this off. Happy with it?</p>
          <div className="hh-two">
            <button type="button" className="hh-btn" onClick={() => check(t, true)}>
              Looks good
            </button>
            <button type="button" className="hh-btn quiet" onClick={() => check(t, false)}>
              Send back
            </button>
          </div>
        </section>
      ))}
      <p>{kid.name} sees this same list, with the same days.</p>
      <nav className="hh-more" aria-label="More for homework">
        <Link to="/school">Add homework, or see the timetable</Link>
      </nav>
    </>
  )
}

export function HomeworkHead({ t, today, bits }: { t: TaskEvent; today: Ymd; bits: ReturnType<typeof bitsOf> }) {
  const plan = t.doOn && t.doOn >= today ? `Planned for ${friendlyDay(t.doOn, today).toLowerCase() === 'today' ? 'today' : friendlyDay(t.doOn, today)}` : 'No day yet'
  return (
    <>
      <div className="hh-hwhead">
        <strong className="grow">{t.subject ? `${t.subject}: ${t.title}` : t.title}</strong>
        {t.date && <small>{t.date < today ? 'From before' : t.date === today ? 'Due today' : `Due ${dayName(t.date)}${t.date > addDays(today, 6) ? ` ${Number(t.date.slice(8))}` : ''}`}</small>}
      </div>
      <small>
        {plan}, {fmtDuration(minutesFor(t))}
        {bits.length > 0 && `. ${bits.filter((b) => b.done).length} of ${bits.length} bits done`}
      </small>
    </>
  )
}

/** Up to three days that suit, before it's due: today, the roomiest day, and the day before. */
export function DayChips({ t, kidId, today, now, label }: { t: TaskEvent; kidId: string; today: Ymd; now: number; label: string }) {
  const ctx = useCalCtx()
  const me = useMe()!
  const { act } = useApp()
  const tomorrow = addDays(today, 1)
  const last = t.date && t.date > today ? addDays(t.date, -1) : tomorrow
  const best = t.date && t.date > today ? suggestDoOn(ctx, kidId, t.date, minutesFor(t), now, t.taskId).date : tomorrow
  const days = [...new Set([today, best, last, tomorrow <= last ? tomorrow : today, ...(t.doOn && t.doOn >= today ? [t.doOn] : [])])].filter((d) => d >= today).sort().slice(0, 4)
  // Something from before moves its due day along with it, the same as Fresh start does.
  const set = (d: string | undefined) => act(A.saveTask(me.id, { ...bodyOf(t), doOn: d, ...(d && t.date && t.date < today ? { date: addDays(d, 1) } : {}) }))
  return <Chips label={label} value={t.doOn && t.doOn >= today ? t.doOn : undefined} options={days.map((d) => ({ id: d, label: d === today ? 'Today' : dayName(d) }))} onChange={set} />
}
