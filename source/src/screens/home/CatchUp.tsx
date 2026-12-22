import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import * as A from '@/family/actions'
import { useApp, useCalCtx, useFamily, useMe, useNow } from '@/app/context'
import { helpWanted } from '@/family/calendar'
import { addDays, dayName, dayOfMonth, fmtDuration, hmOf, monthName, shortDay, startOfWeek, ymdOf } from '@/family/dates'
import { daysForJobs, gather, goodNote, goodText, jobsToShare } from '@/family/home/catchup'
import { openSpace, whenIn } from '@/family/home/look'
import { rankIdeas, voters } from '@/family/ideas'
import { scheduleDump } from '@/family/planActions'
import { addRoundTableNote, decideProposal } from '@/family/travel/actions'
import { pendingProposals } from '@/family/travel/assistant'
import { currentRoundTable, rtSettingsOf, whenText } from '@/family/travel/roundTable'
import type { MemberId } from '@/family/types'
import { planWeekFor, weekGlance } from '@/family/weekPlan'
import { usePeople } from '@/screens/family/shared'
import { Avatar } from '@/ui/fam'
import { Foot, bodyOf } from './MorningLook'
import { BackBar, Page, Steps } from './parts'

const STEPS = ['Gather', 'The week', 'Fun', 'Jobs'] as const

/** The Sunday catch-up: about 20 minutes, one phone on the table. Good things first, then the week, then fun, and jobs
 * last. Notes and votes save as you go; jobs save at the end. */
export function CatchUp() {
  const f = useFamily()
  const me = useMe()!
  const ctx = useCalCtx()
  const { act, toast } = useApp()
  const nav = useNavigate()
  const now = useNow(60_000)
  const today = ymdOf(now)
  const weekOf = planWeekFor(f, today)
  const people = usePeople()
  const parent = me.role === 'parent'
  const [i, setI] = useState(0)
  const go = (n: number) => {
    setI(n)
    document.querySelector('.app-body')?.scrollTo({ top: 0 })
  }
  const range = `${dayOfMonth(weekOf)} ${monthName(weekOf)} to ${dayOfMonth(addDays(weekOf, 6))} ${monthName(addDays(weekOf, 6))}`

  // ---- gather
  const { good, raised } = gather(f, weekOf)
  const [text, setText] = useState('')
  const [who, setWho] = useState<MemberId>(me.id)
  const say = (nice: boolean) => {
    if (!text.trim()) return
    act(addRoundTableNote(who, weekOf, nice ? goodNote(text) : text))
    setText('')
  }

  // ---- the week
  const glance = useMemo(() => weekGlance(f, weekOf), [f, weekOf])
  const helpers = people.filter((p) => p.role === 'parent')
  const asks = helpWanted(ctx, weekOf < today ? today : weekOf, 7).slice(0, 3)
  const rt = currentRoundTable(f, today)
  const proposals = pendingProposals(f, now).slice(0, 4)

  // ---- fun
  const all = voters(f)
  const space = useMemo(() => openSpace(ctx, all, weekOf <= today ? today : addDays(weekOf, -1)), [ctx, weekOf, today]) // eslint-disable-line react-hooks/exhaustive-deps
  const ideas = rankIdeas(f).slice(0, 4)
  const lead = ideas.find((t) => t.yes.length > 0)
  const [idea, setIdea] = useState('')
  const planLead = () => {
    if (lead && space) {
      const when = whenIn(space, lead.idea, 150)
      act(A.planIdea(me.id, lead.idea, { date: space.date, ...when }))
      toast(`${lead.idea.title}: ${shortDay(space.date)}, ${when.start}.`)
    }
    go(3)
  }

  // ---- jobs: settled when the catch-up opens, so the list doesn't shuffle while names go on
  const [jobs] = useState(() => jobsToShare(f))
  const [names, setNames] = useState<Record<string, MemberId | undefined>>({})
  const cycle = (ref: string) => {
    const at = people.findIndex((p) => p.id === names[ref])
    setNames({ ...names, [ref]: people[at + 1]?.id })
  }
  const taken = jobs.flatMap((j) => (names[j.ref] ? [{ ref: j.ref, who: names[j.ref]!, minutes: j.minutes }] : []))
  const tally = people.map((p) => ({ p, n: taken.filter((t) => t.who === p.id).length })).filter((x) => x.n > 0)
  const finish = () => {
    const days = daysForJobs(ctx, weekOf < today ? today : weekOf, taken)
    let n = 0
    for (const j of jobs) {
      const assignee = names[j.ref]
      if (!assignee) continue
      const date = days[j.ref]!
      const at = Date.now() + n++ * 5
      act(j.dump ? scheduleDump(me.id, f, j.dump, { date, assignee }, at) : A.saveTask(me.id, { ...bodyOf(j.task), assignee, date }, at))
    }
    act(A.completeSummit(me.id, startOfWeek(today)))
    toast('That’s the week. Well done, everyone.')
    nav(parent ? '/home/ahead' : '/home', { replace: true })
  }

  if (!parent)
    return (
      <Page className="hh-look">
        <BackBar title="Family catch-up" onBack={() => nav('/home/family')} />
        <h1>{whenText(rtSettingsOf(f))}, all together.</h1>
        <p>A grown-up starts it on their phone. You can add things for it any time.</p>
        <Foot>
          <button type="button" className="hh-btn" onClick={() => nav('/home/family')}>
            Add something
          </button>
        </Foot>
      </Page>
    )

  return (
    <Page className="hh-look">
      <Steps names={STEPS} at={i} />
      {i === 0 && (
        <>
          <h1>Family catch-up</h1>
          <p>About 20 minutes, one phone on the table. It plans {range}.</p>
          <section className="hh-card">
            <h2 className="hh-small">Good things from this week</h2>
            {good.length === 0 && <p>Go round the table: what was a good bit?</p>}
            <ul className="hh-said">
              {good.map((n) => (
                <li key={n.noteId}>
                  <Avatar m={f.members[n.learnerId]} size={32} />
                  <span className="grow">{goodText(n)}</span>
                </li>
              ))}
            </ul>
          </section>
          <section className="hh-card">
            <h2 className="hh-small">Things people raised</h2>
            {raised.length === 0 && <p>Nothing yet. Anything on anyone’s mind?</p>}
            <ul className="hh-said">
              {raised.map((n) => (
                <li key={n.noteId}>
                  <Avatar m={f.members[n.learnerId]} size={32} />
                  <span className="grow">{n.text}</span>
                </li>
              ))}
            </ul>
          </section>
          <div className="hh-field">
            <span>Who’s talking?</span>
            <div className="hh-chips" role="group" aria-label="Who’s talking?">
              {people.map((p) => (
                <button key={p.id} type="button" aria-pressed={who === p.id} className={who === p.id ? 'on' : undefined} onClick={() => setWho(p.id)}>
                  {p.name}
                </button>
              ))}
            </div>
            <input aria-label="What they said" value={text} maxLength={180} onChange={(e) => setText(e.target.value)} placeholder="Write it down" />
            <div className="hh-two">
              <button type="button" className="hh-mini grow" disabled={!text.trim()} onClick={() => say(true)}>
                A good thing
              </button>
              <button type="button" className="hh-mini grow" disabled={!text.trim()} onClick={() => say(false)}>
                To talk about
              </button>
            </div>
          </div>
          <Foot>
            <button type="button" className="hh-btn" onClick={() => go(1)}>
              Next: the week
            </button>
          </Foot>
        </>
      )}
      {i === 1 && (
        <>
          <h1>{asks.length === 0 ? 'The week looks covered.' : asks.length === 1 ? 'One thing needs a hand.' : `${['Two', 'Three'][asks.length - 2]} things need a hand.`}</h1>
          <section className="hh-card">
            <ul className="hh-rows">
              {glance.map((d) => (
                <li key={d.date}>
                  <time>{dayName(d.date)}</time>
                  <span className={`grow${d.titles.length ? '' : ' hh-dim'}`}>{d.titles.join(', ') || 'Nothing extra'}</span>
                </li>
              ))}
            </ul>
          </section>
          {asks.map((a) => (
            <section key={a.item.key} className="hh-card">
              <h2>
                {a.item.title}, {dayName(a.item.date, true)}
                {a.item.start ? ` at ${a.item.start}` : ''}
              </h2>
              <p>{a.needed}</p>
              <div className="hh-chips" role="group" aria-label={`Who can help with ${a.item.title}?`}>
                {helpers.map((p) => {
                  const on = a.offers.includes(p.id)
                  return (
                    <button key={p.id} type="button" aria-pressed={on} className={on ? 'on' : undefined} onClick={() => a.item.calId && act(A.offerHelp(p.id, a.item.calId, a.item.date, !on))}>
                      {p.name}
                    </button>
                  )
                })}
              </div>
            </section>
          ))}
          {proposals.length > 0 && (
            <section className="hh-card">
              <h2 className="hh-small">Suggested by the assistant</h2>
              {proposals.map((p) => (
                <div key={p.proposalId} className="hh-ask">
                  <p className="hh-ink">{p.summary}</p>
                  {p.reason && <small>{p.reason}</small>}
                  <div className="hh-links">
                    <button type="button" className="hh-text" onClick={() => act(decideProposal(me.id, p.proposalId, true))}>
                      Yes, add it
                    </button>
                    <button type="button" className="hh-text" onClick={() => act(decideProposal(me.id, p.proposalId, false))}>
                      Not this time
                    </button>
                  </div>
                </div>
              ))}
            </section>
          )}
          {rt?.status === 'ready' && (
            <Link className="hh-text" to="/week">
              Read the assistant’s agenda
            </Link>
          )}
          <Foot>
            <button type="button" className="hh-btn" onClick={() => go(2)}>
              Next: fun
            </button>
          </Foot>
        </>
      )}
      {i === 2 && (
        <>
          <h1>Fun goes in before the jobs.</h1>
          <p>{space ? `${dayName(space.date, true)} is free for all of you from ${space.start} to ${space.end}. Tap your name on anything you’d like.` : 'There’s no shared gap this week. Vote anyway, and it’ll be ready for the next one.'}</p>
          {ideas.map((t) => (
            <section key={t.idea.id} className="hh-card">
              <div className="hh-hwhead">
                <strong className="grow">
                  {t.idea.emoji} {t.idea.title}
                </strong>
                <small>
                  {t.yes.length} of {all.length}
                </small>
              </div>
              <div className="hh-chips" role="group" aria-label={`Who’d like ${t.idea.title}?`}>
                {people.map((p) => {
                  const on = t.yes.includes(p.id)
                  return (
                    <button key={p.id} type="button" aria-pressed={on} className={on ? 'on' : undefined} onClick={() => act(A.castVote(p.id, t.idea.id, on ? 'clear' : 'yes'))}>
                      {p.name}
                    </button>
                  )
                })}
              </div>
            </section>
          ))}
          <form
            className="hh-add"
            onSubmit={(e) => {
              e.preventDefault()
              if (!idea.trim()) return
              act(A.proposeIdea(me.id, { title: idea.trim(), kind: 'outing' }))
              setIdea('')
            }}
          >
            <input aria-label="Another idea" value={idea} maxLength={80} onChange={(e) => setIdea(e.target.value)} placeholder="Another idea" />
            <button type="submit" className="hh-mini" disabled={!idea.trim()}>
              Add
            </button>
          </form>
          <Foot>
            {lead && space && (
              <button type="button" className="hh-btn" onClick={planLead}>
                Put {lead.idea.title} on {dayName(space.date, true)}
              </button>
            )}
            <button type="button" className={`hh-btn${lead && space ? ' quiet' : ''}`} onClick={() => go(3)}>
              {lead && space ? 'Not this week' : 'Next: jobs'}
            </button>
          </Foot>
        </>
      )}
      {i === 3 && (
        <>
          <h1>{jobs.length ? 'Who’s doing what?' : 'No jobs waiting. Lovely.'}</h1>
          {jobs.length > 0 && <p>Tap to put a name on a job. Anything left without one can wait.</p>}
          {jobs.length > 0 && (
            <ul className="hh-card hh-jobs">
              {jobs.map((j) => {
                const p = names[j.ref] ? f.members[names[j.ref]!] : undefined
                return (
                  <li key={j.ref}>
                    <span className="grow">
                      {j.title}
                      <small className="hh-block">{fmtDuration(j.minutes)}</small>
                    </span>
                    <button type="button" className={`hh-mini${p ? ' named' : ''}`} style={p ? { background: p.colour, borderColor: p.colour } : undefined} aria-label={`${j.title}: ${p ? p.name : 'nobody yet'}. Tap to change`} onClick={() => cycle(j.ref)}>
                      {p ? p.name : 'Who?'}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
          {tally.length > 0 && (
            <p className="hh-strong" aria-live="polite">
              {tally.map((x) => `${x.p.name} has ${x.n === 1 ? 'one' : x.n}`).join(', ')}.
            </p>
          )}
          <Foot>
            <p>{jobs.length ? 'Each job gets a day that has room, and shows up only then.' : `See you next time: ${whenText(rtSettingsOf(f))}.`}</p>
            <button type="button" className="hh-btn" onClick={finish}>
              That’s the week
            </button>
          </Foot>
        </>
      )}
    </Page>
  )
}

/** Is it time for this week's catch-up (from its hour, until it's done or the week turns)? */
export function useCatchUpDue(): boolean {
  const f = useFamily()
  const now = useNow(60_000)
  const today = ymdOf(now)
  const s = rtSettingsOf(f)
  const run = addDays(startOfWeek(today), s.weekday)
  return s.on && today === run && hmOf(now) >= s.at && !f.summits[startOfWeek(today)]
}

