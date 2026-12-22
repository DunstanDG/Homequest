import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useApp, useCalCtx, useFamily, useMe, useNow } from '@/app/context'
import { tasksFor } from '@/family/calendar'
import { nextUpOrder, plannedAt } from '@/family/calmToday'
import { checkinOf, openPart } from '@/family/checkin/checkin'
import { dayTypeOf } from '@/family/checkin/dayType'
import { hmOf, longDay, ymdOf } from '@/family/dates'
import { bandsFor, headline, nextJourney, phaseOf, rowId, threeRows } from '@/family/home/look'
import { canSplit, planOf } from '@/family/home/split'
import { activeTimers } from '@/family/timers'
import { dayPlanOf, openNudges } from '@/family/travel/daily'
import { hopSummary } from '@/family/travel/travel'
import { Avatar } from '@/ui/fam'
import { Icon } from '@/ui/icons'
import { MiniTimer } from '@/ui/timers'
import { useCatchUpDue } from './CatchUp'
import { BandRows, GoCard, Landscape, Page, Ribbon } from './parts'
import { RunningBar } from './Timer'
import { useTasks } from './useTasks'

/** Today, one thing at a time: a sentence about the day, its shape, when to leave, and what to do next. Everything the
 * classic Today shows is one tap away, and nothing here is only here. */
export function Home() {
  const f = useFamily()
  const me = useMe()!
  const ctx = useCalCtx()
  const { settings } = useApp()
  const nav = useNavigate()
  const now = useNow(30_000)
  const today = ymdOf(now)
  const { tick, start } = useTasks()
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set())

  const phase = phaseOf(now)
  const night = phase === 'evening'
  const bands = bandsFor(ctx, me.id, today)
  const part = openPart(f, me.id, now, dayTypeOf(ctx, me.id, today))
  const look = part && !checkinOf(f, me.id, today, part) ? part : undefined
  const journey = nextJourney(f, me.id, today, now)

  const rows = tasksFor(ctx, me.id, today, now)
  const open = nextUpOrder(rows, now, plannedAt(dayPlanOf(f, me.id, today)?.blocks))
  const keys = settings.home?.three?.day === today ? settings.home.three.keys : []
  const picked = threeRows(rows, keys)
  const isOpen = (id: string) => open.some((r) => rowId(r) === id)
  // The day's three come first; when they're done (or none were picked) it's whatever is next on the list.
  const queue = [...picked.filter((r) => isOpen(rowId(r))), ...open.filter((r) => !keys.includes(rowId(r)))]
  const timers = activeTimers(f).filter((t) => t.purpose !== 'focus' || t.memberId === me.id)
  const mine = timers.filter((t) => (t.purpose === 'focus' || t.purpose === 'other') && t.memberId === me.id)
  const busy = new Set(mine.map((t) => t.taskId))
  const next = queue.find((r) => !skipped.has(rowId(r)) && !busy.has(r.task.taskId))
  const plan = next && planOf(f, next.task)
  const later = bands.filter((b) => b.start > hmOf(now)).slice(0, 4)

  const catchUp = useCatchUpDue()
  const checks = Object.values(f.done).filter((d) => d.status === 'pending').length + Object.values(f.redeems).filter((r) => r.status === 'pending').length
  const asks = openNudges(f, me.id, today, now).length

  return (
    <Page dark={night} className="hh-home">
      <header className="hh-top">
        <span className="grow">
          {longDay(today)}, {hmOf(now)}
        </span>
        <Link to="/settings/view" className="hh-icon" aria-label={`${me.name}: change how Today looks`}>
          <Avatar m={me} size={34} />
        </Link>
      </header>
      <h1>{headline(me.name, bands, now)}</h1>
      <div className="hh-scene">
        <Landscape now={now} night={night} />
        <Ribbon bands={bands} now={now} />
      </div>

      {mine.map((t) => (
        <RunningBar key={t.id} timer={t} />
      ))}
      {timers
        .filter((t) => !mine.includes(t))
        .map((t) => (
          <MiniTimer key={t.id} timer={t} />
        ))}

      {journey && (
        <Link to="/home/journey" className={`hh-card hh-go${journey.status === 'disrupted' ? ' changed' : ''}`}>
          <Icon name="clock" size={24} />
          <span className="grow">
            <strong>Leave at {journey.leaveBy}</strong>
            <small>{journey.status === 'disrupted' ? (journey.note ?? 'Trains have changed. Tap to see.') : `For ${journey.toName}. ${hopSummary(journey)}`.trim()}</small>
          </span>
          <Icon name="chevron" size={20} />
        </Link>
      )}

      {look && (
        <section className="hh-card">
          <h2>{look === 'morning' ? 'Your morning look' : 'Your evening look'}</h2>
          <p>{look === 'morning' ? 'Today, a glance at the week and month, then pick what matters. About 2 minutes.' : 'Look back, rehome what didn’t fit, and see tomorrow. About 3 minutes.'}</p>
          <button type="button" className="hh-btn" onClick={() => nav(`/home/${look}`)}>
            Start
          </button>
        </section>
      )}

      {catchUp && <GoCard to="/home/catchup" title="It’s time for the family catch-up" sub="About 20 minutes, all together." />}

      {next && look !== 'evening' && (
        <section className="hh-card" aria-label="Next">
          <p className="hh-over">{plan ? 'Next small step' : keys.includes(rowId(next)) ? 'One of your three' : 'Good moment for'}</p>
          <h2>{next.task.title}</h2>
          <p>
            {[next.task.minutes ? `About ${next.task.minutes} minutes.` : '', plan ? `Part of ${plan.title}: ${plan.done} of ${plan.total} done.` : ''].filter(Boolean).join(' ') || 'Whenever suits you today.'}
          </p>
          {plan && plan.total > 1 && (
            <div className="hh-bits" aria-hidden="true">
              {Array.from({ length: Math.min(12, plan.total) }, (_, i) => (
                <i key={i} className={i < plan.done ? 'done' : i === plan.done ? 'on' : ''} />
              ))}
            </div>
          )}
          <div className="hh-two">
            <button type="button" className="hh-btn" onClick={() => start(next)}>
              Start
            </button>
            <button type="button" className="hh-btn quiet" onClick={() => setSkipped(new Set([...skipped, rowId(next)]))}>
              Not now
            </button>
          </div>
          <div className="hh-links">
            <button type="button" className="hh-text" onClick={() => tick(next)}>
              Already done
            </button>
            {canSplit(next.task) && (
              <Link className="hh-text" to={`/home/split/${encodeURIComponent(next.task.taskId)}`}>
                Split it
              </Link>
            )}
          </div>
        </section>
      )}
      {!next && !look && <p className="hh-quiet">{skipped.size ? 'That’s everything offered for now.' : 'Nothing on your list. Enjoy it.'}</p>}

      {later.length > 0 && (
        <section className="hh-card">
          <h2 className="hh-small">Later</h2>
          <BandRows bands={later} />
        </section>
      )}

      <nav className="hh-more" aria-label="More for today">
        {asks > 0 && <Link to="/today">{asks === 1 ? 'One question about today' : `${asks} questions about today`}</Link>}
        {checks > 0 && <Link to="/parent?tab=approvals">{checks === 1 ? 'One thing to check' : `${checks} things to check`}</Link>}
        {night && !look && !checkinOf(f, me.id, today, 'evening') && <Link to="/home/evening">Do your evening look now</Link>}
        <Link to="/today">See everything for today</Link>
      </nav>
    </Page>
  )
}
