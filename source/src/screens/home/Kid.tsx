import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import * as A from '@/family/actions'
import { useApp, useCalCtx, useFamily, useMe, useNow } from '@/app/context'
import { tasksFor, type TaskRow } from '@/family/calendar'
import { nextUpOrder, plannedAt } from '@/family/calmToday'
import { finishCheckin } from '@/family/checkin/actions'
import { checkinOf, MOODS, openPart } from '@/family/checkin/checkin'
import { dayTypeOf } from '@/family/checkin/dayType'
import { habitsForPart } from '@/family/checkin/habits'
import { addDays, dayName, friendlyDay, hmOf, longDay, toMin, ymdOf } from '@/family/dates'
import { shareBest } from '@/family/home/catchup'
import { Icon } from '@/ui/icons'
import { bitsOf } from '@/family/home/bits'
import { bagFor, bandsFor, detentionsFor, kidHeadline, nextJourney, phaseOf, plansFor, rowId } from '@/family/home/look'
import { checkinPrompt } from '@/family/homework'
import { openHomework, homeworkDone } from '@/family/homework'
import { rankIdeas } from '@/family/ideas'
import { activeTimers } from '@/family/timers'
import { addRoundTableNote } from '@/family/travel/actions'
import { dayPlanOf } from '@/family/travel/daily'
import { planWeekFor } from '@/family/weekPlan'
import { HomeworkCheckinCard } from '@/screens/family/homeworkCards'
import { KidCareCard } from '@/screens/family/kidCare'
import { TaskSheet } from '@/screens/family/shared'
import { Avatar } from '@/ui/fam'
import { DayChips, DetentionCard, HomeworkHead } from './Family'
import { Foot } from './MorningLook'
import { BackBar, BandRows, Chips, GoCard, Landscape, Page, Pick, Ribbon } from './parts'
import { RunningBar } from './Timer'
import { useTasks } from './useTasks'

/** Things to do today: homework planned for today (or due tomorrow with no day), and today's jobs. */
function useKidDay() {
  const f = useFamily()
  const me = useMe()!
  const ctx = useCalCtx()
  const now = useNow(30_000)
  const today = ymdOf(now)
  const tomorrow = addDays(today, 1)
  const open = nextUpOrder(tasksFor(ctx, me.id, today, now), now, plannedAt(dayPlanOf(f, me.id, today)?.blocks))
  const todays = open.filter((r) => {
    if (r.task.kind !== 'homework') return true
    if (r.task.doOn) return r.task.doOn <= today
    return !!r.task.date && r.task.date <= tomorrow
  })
  return { f, me, ctx, now, today, todays }
}

/** How many things to show at once: a long list helps nobody start. */
const START = 3

/** A child's Today: first this, then you're free. */
export function KidHome() {
  const { f, me, ctx, now, today, todays } = useKidDay()
  const nav = useNavigate()
  const { tick, start } = useTasks()
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set())
  const night = phaseOf(now) === 'evening'
  const bands = bandsFor(ctx, me.id, today)
  const timers = activeTimers(f, { memberId: me.id }).filter((t) => t.purpose === 'focus' || t.purpose === 'other')
  const busy = new Set(timers.map((t) => t.taskId))
  // Anything put off with "Not now" comes round again once there's nothing else, so the list never just ends.
  const next = [...todays.filter((r) => !skipped.has(rowId(r))), ...todays.filter((r) => skipped.has(rowId(r)))].find((r) => !busy.has(r.task.taskId))
  const part = openPart(f, me.id, now, dayTypeOf(ctx, me.id, today))
  const look = part && !checkinOf(f, me.id, today, part) ? part : undefined
  const later = bands.filter((b) => b.start > hmOf(now)).slice(0, 3)
  const leaving = nextJourney(f, me.id, today, now)
  const journey = leaving && toMin(leaving.leaveBy!) - toMin(hmOf(now)) <= 90 ? leaving : undefined
  const prompt = checkinPrompt(ctx, me.id, now)
  const asking = !!prompt && (prompt.subjects.length > 0 || prompt.logged.length > 0)
  const bits = next ? bitsOf(f, next.task.taskId) : []
  return (
    <Page dark={night}>
      <header className="hh-top">
        <span className="grow">
          {longDay(today)}, {hmOf(now)}
        </span>
        <Link to="/settings/view" className="hh-icon" aria-label={`${me.name}: change how HomeQuest looks`}>
          <Avatar m={me} size={34} />
        </Link>
      </header>
      <h1>{todays.length > START && phaseOf(now) !== 'morning' ? 'Let’s start with three.' : kidHeadline(me.name, bands, todays.length, now)}</h1>
      <div className="hh-scene">
        <Landscape now={now} night={night} />
        <Ribbon bands={bands} now={now} />
      </div>
      {timers.map((t) => (
        <RunningBar key={t.id} timer={t} />
      ))}
      {journey && <GoCard to="/home/journey" title={`Leave at ${journey.leaveBy}`} sub={`For ${journey.toName}`} />}
      {look && <GoCard to={`/home/${look}`} title={look === 'morning' ? 'Get ready for today' : 'Finish off the day'} sub={look === 'morning' ? 'Your bag, and what’s happening' : 'How it went, and tomorrow’s bag'} />}
      {asking && <GoCard to="/home/homework" title="Any homework today?" sub="Tell me what was set, or that nothing was." />}
      {next && (
        <section className="hh-card" aria-label="First">
          <p className="hh-over">First</p>
          <h2>{next.task.subject ? `${next.task.subject}: ${next.task.title}` : next.task.title}</h2>
          <p>{[next.task.minutes ? `About ${next.task.minutes} minutes.` : '', bits.length ? `${bits.filter((b) => b.done).length} of ${bits.length} bits done.` : '', next.task.coins ? `${next.task.coins} coins.` : ''].filter(Boolean).join(' ') || 'Whenever you’re ready.'}</p>
          <div className="hh-two">
            <button type="button" className="hh-btn" onClick={() => start(next)}>
              {bits.length ? 'Next bit' : 'Start'}
            </button>
            {next.task.kind === 'homework' && !bits.length ? (
              <button type="button" className="hh-btn quiet" onClick={() => nav(`/home/bits/${encodeURIComponent(next.task.taskId)}`)}>
                Split it
              </button>
            ) : (
              <button type="button" className="hh-btn quiet" onClick={() => tick(next)}>
                Done it
              </button>
            )}
          </div>
          <div className="hh-links">
            {todays.length > 1 && (
              <button type="button" className="hh-text" onClick={() => setSkipped(new Set(skipped.has(rowId(next)) ? [rowId(next)] : [...skipped, rowId(next)]))}>
                Something else first
              </button>
            )}
            {next.task.kind === 'homework' && !bits.length && (
              <button type="button" className="hh-text" onClick={() => tick(next)}>
                Already done
              </button>
            )}
          </div>
        </section>
      )}
      <section className="hh-card">
        <h2 className="hh-small">{next ? 'Then' : 'Now'}</h2>
        <p className="hh-ink">{todays.length > 1 ? todays.length > START ? `${START - 1} more, then see how you feel. The rest will keep.` : `${todays.length - 1} more, then free time` : 'Free time'}</p>
        {later.length > 0 && <BandRows bands={later} />}
      </section>
      <KidCareCard child={me} />
      <nav className="hh-more" aria-label="More for today">
        <Link to="/today">See everything for today</Link>
      </nav>
    </Page>
  )
}

/** Before school, and before bed: one short page each. */
export function KidLook({ part }: { part: 'morning' | 'evening' }) {
  const { f, me, ctx, now, today } = useKidDay()
  const { act, settings, updateSettings } = useApp()
  const nav = useNavigate()
  const am = part === 'morning'
  const day = am ? today : addDays(today, 1)
  const was = checkinOf(f, me.id, today, part)
  const [mood, setMood] = useState(was?.mood)
  const [note, setNote] = useState(was?.note ?? '')
  const [share, setShare] = useState(false)
  const bag = bagFor(ctx, me.id, day)
  const packed = settings.home?.bag?.day === day ? settings.home.bag.ids : []
  const bands = bandsFor(ctx, me.id, day)
  const next = nextJourney(f, me.id, day, am ? now : 0)
  const journey = next?.direction === 'out' ? next : undefined
  const habits = habitsForPart(f, me.id, part, today).shown.filter((h) => !h.done).length
  const parents = Object.values(f.members).filter((m) => m.active && m.role === 'parent').map((m) => m.name)
  const finish = () => {
    act(finishCheckin(me.id, me.id, today, part, { mood: mood ?? was?.mood, why: was?.why, note: note.trim() || undefined }))
    if (share && !am) act(shareBest(f, me.id, planWeekFor(f, today), note))
    nav('/home', { replace: true })
  }
  return (
    <Page dark={!am} className="hh-look">
      <BackBar title={am ? 'Before you go' : 'Before bed'} onBack={() => nav('/home')} />
      <h1>{am ? kidHeadline(me.name, bands, 0, now) : 'How was today?'}</h1>
      {!am && (
        <>
          <div className="hh-field hh-mood">
            <Chips label="How was today?" value={mood ? String(mood) : undefined} options={MOODS.map((m) => ({ id: String(m.value), label: m.label }))} onChange={(v) => setMood(v ? Number(v) : undefined)} />
            <small>{parents.length ? `Only you${parents.length > 1 ? ',' : ''} ${parents.length > 1 ? parents.slice(0, -1).join(', ') + ' ' : ''}and ${parents[parents.length - 1]} can see this.` : 'Only you can see this.'}</small>
          </div>
          <label className="hh-field">
            <span>Best bit?</span>
            <input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Only if you’d like to" />
          </label>
          {note.trim() && (
            <button type="button" className={`hh-share${share ? ' on' : ''}`} aria-pressed={share} onClick={() => setShare(!share)}>
              <span className="hh-dot" aria-hidden="true">
                {share && <Icon name="check" size={16} />}
              </span>
              Share it at the family catch-up
            </button>
          )}
        </>
      )}
      {am && <Ribbon bands={bands} now={now} />}
      {bag.length > 0 ? (
        <div className="hh-stack">
          <h2 className="hh-small">{am ? 'In your bag' : 'In your bag for tomorrow'}</h2>
          {bag.map((b) => {
            const on = packed.includes(b.id)
            return <Pick key={b.id} on={on} title={b.title} sub={b.sub} onClick={() => updateSettings({ home: { ...settings.home, bag: { day, ids: on ? packed.filter((x) => x !== b.id) : [...packed, b.id] } } })} />
          })}
        </div>
      ) : (
        <p>Nothing special for your bag {am ? 'today' : 'tomorrow'}.</p>
      )}
      {(journey || bands.length > 0) && (
        <section className="hh-card">
          <h2 className="hh-small">{am ? 'Today' : 'Tomorrow'}</h2>
          {journey && (
            <p className="hh-ink">
              Leave at {journey.leaveBy} for {journey.toName}
            </p>
          )}
          <BandRows bands={bands.slice(0, 5)} />
        </section>
      )}
      {habits > 0 && (
        <Link className="hh-text" to={`/checkin/${part}`}>
          {habits === 1 ? 'One habit to tick' : `${habits} habits to tick`}
        </Link>
      )}
      <Foot>
        <button type="button" className="hh-btn" onClick={finish}>
          {am ? 'I’m ready' : 'Good night'}
        </button>
      </Foot>
    </Page>
  )
}

/** Homework: what's due, and which day suits. The child picks; parents see the same days. */
export function KidHomework() {
  const { f, me, ctx, now, today } = useKidDay()
  const { act, toast } = useApp()
  const { tick } = useTasks()
  const [adding, setAdding] = useState(false)
  const open = openHomework(f, me.id)
  const waiting = Object.values(f.tasks).filter((t) => !t.deleted && !t.dropped && t.kind === 'homework' && t.assignee === me.id && homeworkDone(f, t) && f.done[`${t.taskId}|${t.date ?? 'any'}`]?.status === 'pending')
  const soon = open.filter((t) => t.date && t.date <= addDays(today, 1))
  const row = (t: (typeof open)[number]): TaskRow => ({ task: t, date: t.date ?? 'any', overdue: false })
  return (
    <Page dark={phaseOf(now) === 'evening'}>
      <header className="hh-top">
        <span className="grow">{open.length ? `Your homework, ${open.length} to do` : 'Your homework'}</span>
      </header>
      <h1>{!open.length ? 'Nothing to do. Enjoy it.' : soon.length ? `${soon.length === 1 ? 'One piece' : `${soon.length} pieces`} to finish first.` : 'Nothing due tomorrow. When suits you?'}</h1>
      <HomeworkCheckinCard child={me} />
      {open.map((t) => {
        const bits = bitsOf(f, t.taskId)
        return (
          <section key={t.taskId} className="hh-card">
            <HomeworkHead t={t} today={today} bits={bits} />
            <DayChips t={t} kidId={me.id} today={today} now={now} label={`Which day for ${t.title}?`} />
            <div className="hh-links">
              <Link className="hh-text" to={`/home/bits/${encodeURIComponent(t.taskId)}`}>
                {bits.length ? 'See the bits' : 'Split it'}
              </Link>
              <button type="button" className="hh-text" onClick={() => tick(row(t))}>
                Done
              </button>
              <button
                type="button"
                className="hh-text"
                aria-pressed={!!t.helpWanted}
                onClick={() => {
                  act(A.offerTaskHelp(me.id, t, !t.helpWanted))
                  toast(t.helpWanted ? 'OK, you’ve got this.' : 'Your grown-ups can see you’d like a hand.')
                }}
              >
                {t.helpWanted ? 'Help is on its way' : 'I’m stuck'}
              </button>
            </div>
          </section>
        )
      })}
      {waiting.length > 0 && (
        <section className="hh-card">
          <h2 className="hh-small">Waiting for a grown-up to check</h2>
          <ul className="hh-rows">
            {waiting.map((t) => (
              <li key={t.taskId}>
                <span className="grow">{t.title}</span>
                {t.coins > 0 && <small>{t.coins} coins</small>}
              </li>
            ))}
          </ul>
        </section>
      )}
      <button type="button" className="hh-btn quiet" onClick={() => setAdding(true)}>
        Add homework
      </button>
      <nav className="hh-more" aria-label="More for school">
        <Link to="/school">Timetable and clubs</Link>
      </nav>
      <TaskSheet open={adding} onClose={() => setAdding(false)} defaults={{ assignee: me.id, kind: 'homework' }} />
      {!ctx.schools[me.id] && <p>A grown-up can add your timetable, so I know what to ask about.</p>}
    </Page>
  )
}

/** What the child is part of this week, ideas waiting for their vote, and a way to be heard at the catch-up. */
export function KidFamily() {
  const { f, me, ctx, now, today } = useKidDay()
  const { act, toast } = useApp()
  const [text, setText] = useState('')
  const plans = plansFor(ctx, me.id, today)
  const big = plans.find((p) => p.everyone)
  const votes = rankIdeas(f).filter((t) => t.waiting.includes(me.id)).slice(0, 2)
  return (
    <Page dark={phaseOf(now) === 'evening'}>
      <header className="hh-top">
        <span className="grow">Your week with us</span>
      </header>
      <h1>{big ? `${big.title}, ${friendlyDay(big.date, today).toLowerCase() === 'today' ? 'today' : friendlyDay(big.date, today).toLowerCase() === 'tomorrow' ? 'tomorrow' : `on ${dayName(big.date, true)}`}.` : plans.length ? 'Here’s what you’re part of.' : 'A quiet week with us.'}</h1>
      {plans.length > 0 && (
        <section className="hh-card">
          <ul className="hh-rows">
            {plans.map((p, i) => (
              <li key={p.key}>
                <time>{plans[i - 1]?.date === p.date ? '' : dayName(p.date)}</time>
                <i className={`hh-key ${p.kind}`} aria-hidden="true" />
                <span className="grow">
                  {p.title}
                  {p.start ? `, ${p.start}` : ''}
                  {p.everyone && <small className="hh-block">Everyone</small>}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <DetentionCard items={detentionsFor(ctx, me.id, today)} note="Your grown-ups see this too." />
      {votes.map((t) => (
        <section key={t.idea.id} className="hh-card">
          <h2>
            {t.idea.emoji} {t.idea.title}?
          </h2>
          <Chips label={`Would you like ${t.idea.title}?`} options={[{ id: 'yes', label: 'Yes please' }, { id: 'maybe', label: 'Maybe' }, { id: 'no', label: 'Not for me' }]} onChange={(v) => v && act(A.castVote(me.id, t.idea.id, v as 'yes' | 'maybe' | 'no'))} />
        </section>
      ))}
      <form
        className="hh-field"
        onSubmit={(e) => {
          e.preventDefault()
          if (!text.trim()) return
          act(addRoundTableNote(me.id, planWeekFor(f, today), text))
          toast('Added. It’ll come up at the catch-up.')
          setText('')
        }}
      >
        <span>Anything for the family catch-up?</span>
        <div className="hh-add">
          <input aria-label="Anything for the family catch-up?" value={text} maxLength={180} onChange={(e) => setText(e.target.value)} placeholder="Can a friend stay over?" />
          <button type="submit" className="hh-mini" disabled={!text.trim()}>
            Add
          </button>
        </div>
      </form>
      <nav className="hh-more" aria-label="More for the week">
        <Link to="/calendar">Open the full calendar</Link>
      </nav>
    </Page>
  )
}
