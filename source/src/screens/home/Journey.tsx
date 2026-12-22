import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { notifyTypeOn, useApp, useCalCtx, useFamily, useMe, useNow, type NotifyKind } from '@/app/context'
import { currentPushSubscription, isPushSupported } from '@/app/push'
import { addDays, hmOf, toMin, ymdOf } from '@/family/dates'
import { alertsFor, nextJourney, phaseOf } from '@/family/home/look'
import { replyNudge, saveDailyPrefs } from '@/family/travel/actions'
import { ANSWER_TOAST, dailyPrefsOf, openNudges } from '@/family/travel/daily'
import { legsFor, serverOn, settingsOf } from '@/family/travel/travel'
import type { TravelLeg } from '@/family/travel/types'
import { Foot } from './MorningLook'
import { BackBar, Page } from './parts'

interface Stop {
  at?: string
  title: string
  sub?: string
}

/** A leg as the stops along it, from what the home server planned. */
function stopsOf(l: TravelLeg): Stop[] {
  const out: Stop[] = []
  const hops = l.hops ?? []
  if (l.leaveBy) out.push({ at: l.leaveBy, title: `Leave ${l.fromName}`, sub: hops[0]?.dep ? `${Math.max(0, toMin(hops[0].dep as `${number}:${number}`) - toMin(l.leaveBy))} minutes to get there` : undefined })
  for (const h of hops) {
    const state = h.cancelled ? 'Cancelled' : h.late ? `${h.late} minutes late` : ''
    out.push({ at: h.dep, title: `${h.line ? `${h.line} bus` : 'Train'} to ${h.to}`, sub: [h.platform ? `Platform ${h.platform}` : '', state].filter(Boolean).join(', ') || undefined })
  }
  if (l.arrive) out.push({ at: l.arrive, title: `Arrive at ${l.toName}` })
  return out
}

/** The next journey, big and plain: when to leave, what to catch, and what has changed. */
export function Journey() {
  const f = useFamily()
  const me = useMe()!
  const { act, toast } = useApp()
  const nav = useNavigate()
  const now = useNow(30_000)
  const today = ymdOf(now)
  const tomorrow = addDays(today, 1)
  const todays = nextJourney(f, me.id, today, now)
  const leg = todays ?? legsFor(f, me.id, tomorrow).find((l) => l.leaveBy)
  const nudge = openNudges(f, me.id, today, now).find((n) => n.kind === 'travel')
  if (!leg)
    return (
      <Page dark={phaseOf(now) === 'evening'} className="hh-look">
        <BackBar title="Journeys" onBack={() => nav('/home')} />
        <h1>No more journeys today or tomorrow.</h1>
        <p>{serverOn(f) ? 'Add a place to a calendar event and I’ll plan the way there.' : 'Journeys are planned by the home server, which isn’t set up yet.'}</p>
      </Page>
    )
  const changed = leg.status === 'disrupted'
  const mins = todays ? toMin(leg.leaveBy!) - toMin(hmOf(now)) : undefined
  const reply = (a: 'ok' | 'late') => {
    if (!nudge) return
    act(replyNudge(me.id, nudge.nudgeId, a))
    toast(ANSWER_TOAST[a])
  }
  return (
    <Page dark={phaseOf(now) === 'evening'} className="hh-look">
      <BackBar title={`To ${leg.toName}`} right={todays ? 'Today' : 'Tomorrow'} onBack={() => nav('/home')} />
      <section className={`hh-card hh-leaveby${changed ? ' changed' : ''}`}>
        <p>{changed ? 'The plan has changed' : leg.status === 'unknown' ? 'I couldn’t check the times' : mins !== undefined && mins <= 60 ? (mins <= 0 ? 'Time to go' : `In ${mins} minutes`) : 'On time so far'}</p>
        <h1>Leave at {leg.leaveBy}</h1>
        {leg.note && <p>{leg.note}</p>}
      </section>
      <section className="hh-card">
        <ol className="hh-stops">
          {stopsOf(leg).map((s, i) => (
            <li key={i}>
              <time>{s.at}</time>
              <span className="grow">
                <strong>{s.title}</strong>
                {s.sub && <small className="hh-block">{s.sub}</small>}
              </span>
            </li>
          ))}
        </ol>
      </section>
      {todays && leg.direction === 'out' && serverOn(f) && <p>The speakers say it from 15 minutes before, and stop once your phone leaves home. In quiet hours it comes to your phone instead.</p>}
      <Foot>
        {nudge ? (
          <div className="hh-two">
            <button type="button" className="hh-btn" onClick={() => reply('ok')}>
              On track
            </button>
            <button type="button" className="hh-btn quiet" onClick={() => reply('late')}>
              Running late
            </button>
          </div>
        ) : (
          <button type="button" className="hh-btn" onClick={() => nav('/home')}>
            Got it
          </button>
        )}
        <div className="hh-links centre">
          <Link className="hh-text" to="/travel">
            Other times and places
          </Link>
        </div>
      </Foot>
    </Page>
  )
}

const TYPES: { id: NotifyKind; label: string; sub: string }[] = [
  { id: 'events', label: 'Things on the calendar', sub: '30 minutes before' },
  { id: 'tasks', label: 'Jobs with a time', sub: '15 minutes before' },
  { id: 'homework', label: 'Homework due tomorrow', sub: 'At 18:00 the evening before' },
  { id: 'checkin', label: 'Morning and evening looks', sub: 'When each one opens' },
]

/** What will buzz today, and which kinds should. */
export function Alerts() {
  const f = useFamily()
  const me = useMe()!
  const ctx = useCalCtx()
  const nav = useNavigate()
  const { act, settings, updateSettings, demo } = useApp()
  const now = useNow(60_000)
  const today = ymdOf(now)
  const list = alertsFor(ctx, me.id, today, (k) => notifyTypeOn(settings, k))
  const left = list.filter((a) => a.at >= hmOf(now)).length
  const prefs = dailyPrefsOf(f, me.id)
  const quiet = settingsOf(f)
  const [on, setOn] = useState<boolean>()
  useEffect(() => {
    if (!isPushSupported() || demo) return
    let live = true
    void currentPushSubscription()
      .then((s) => live && setOn(!!s))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [demo])
  return (
    <Page dark={phaseOf(now) === 'evening'} className="hh-look">
      <BackBar title="Alerts" onBack={() => nav(-1)} />
      <h1>{list.length === 0 ? 'Nothing will buzz today.' : left === 0 ? 'No more alerts today.' : left === 1 ? 'One alert to come today.' : `${left} alerts to come today.`}</h1>
      {on === false && (
        <Link to="/parent?tab=data&s=notifications" className="hh-card">
          <span className="grow">
            <strong>Notifications are off on this phone</strong>
            <small className="hh-block">Turn them on to get these.</small>
          </span>
        </Link>
      )}
      {list.length > 0 && (
        <section className="hh-card">
          <ul className="hh-rows">
            {list.map((a) => (
              <li key={a.key} className={a.at < hmOf(now) ? 'hh-dim' : undefined}>
                <time>{a.at}</time>
                <span className="grow">
                  {a.title}
                  <small className="hh-block">{[a.body, a.where === 'speakers' ? '' : 'On your phone'].filter(Boolean).join('. ')}</small>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="hh-card hh-switches">
        <h2 className="hh-small">What should reach this phone?</h2>
        {TYPES.map((t) => (
          <label key={t.id}>
            <span className="grow">
              {t.label}
              <small className="hh-block">{t.sub}</small>
            </span>
            <input type="checkbox" className="switch" checked={notifyTypeOn(settings, t.id)} onChange={(e) => updateSettings({ notifyTypes: { ...settings.notifyTypes, [t.id]: e.target.checked } })} />
          </label>
        ))}
        {serverOn(f) && (
          <>
            <label>
              <span className="grow">
                Your day ahead
                <small className="hh-block">At {prefs.morningAt}</small>
              </span>
              <input type="checkbox" className="switch" checked={prefs.morning} onChange={(e) => act(saveDailyPrefs(me.id, { memberId: me.id, morning: e.target.checked, morningAt: prefs.morningAt, nudges: prefs.nudges }))} />
            </label>
            <label>
              <span className="grow">
                “On track?” questions
                <small className="hh-block">At most 6 a day</small>
              </span>
              <input type="checkbox" className="switch" checked={prefs.nudges} onChange={(e) => act(saveDailyPrefs(me.id, { memberId: me.id, morning: prefs.morning, morningAt: prefs.morningAt, nudges: e.target.checked }))} />
            </label>
          </>
        )}
      </section>
      <p>
        {serverOn(f) ? `The speakers are quiet from ${quiet.quietFrom} to ${quiet.quietTo}. ` : ''}While a countdown is running, reminders about other jobs wait until it’s done.
      </p>
      <nav className="hh-more" aria-label="More for alerts">
        <Link to="/travel">Speakers, alarms and quiet hours</Link>
      </nav>
    </Page>
  )
}
