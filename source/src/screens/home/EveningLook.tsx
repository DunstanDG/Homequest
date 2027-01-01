import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import * as A from '@/family/actions'
import { useApp, useCalCtx, useFamily, useMe, useNow } from '@/app/context'
import { finishCheckin } from '@/family/checkin/actions'
import { checkinOf, MOODS } from '@/family/checkin/checkin'
import { habitsForPart } from '@/family/checkin/habits'
import { eveningReview } from '@/family/checkin/review'
import { addDays, dayName, hmOf, shortDay, ymdOf } from '@/family/dates'
import { bandsFor, openSpace, rowId, spaceName, whenIn } from '@/family/home/look'
import { shareBest } from '@/family/home/catchup'
import { planWeekFor } from '@/family/weekPlan'
import { Icon } from '@/ui/icons'
import { canSplit } from '@/family/home/split'
import { IDEA_SEEDS, rankIdeas, voters } from '@/family/ideas'
import { answerStep } from '@/family/planner/actions'
import { liveStep, stepIsOn } from '@/family/planner/fold'
import { legsFor } from '@/family/travel/travel'
import type { TaskEvent, Ymd } from '@/family/types'
import { Foot } from './MorningLook'
import { BandRows, Chips, Page, Pick, Ribbon, Steps } from './parts'
import { useTasks } from './useTasks'

const STEPS = ['Today', 'Left over', 'Tomorrow', 'Ahead'] as const
const LEFT_MAX = 4
type Where = 'tomorrow' | 'week' | 'someday'

/** Can this wait for someday? Homework never goes there, nor a step that belongs to a plan. */
const canWait = (t: TaskEvent) => t.kind !== 'homework' && !t.source?.startsWith('plan:') && !t.source?.startsWith('planner:')

/** The evening look: what happened, what didn't fit, tomorrow, and one small thing to look forward to. Only what's
 * picked is changed, and only when the button at the bottom is pressed. */
export function EveningLook() {
  const f = useFamily()
  const me = useMe()!
  const ctx = useCalCtx()
  const { act, toast } = useApp()
  const nav = useNavigate()
  const now = useNow(60_000)
  const today = ymdOf(now)
  const tomorrow = addDays(today, 1)
  const laterDay = addDays(today, 3)
  const { move } = useTasks()
  const [i, setI] = useState(0)
  const go = (n: number) => {
    setI(n)
    document.querySelector('.app-body')?.scrollTo({ top: 0 })
  }

  // ---- today
  const was = checkinOf(f, me.id, today, 'evening')
  const [mood, setMood] = useState(was?.mood)
  const [note, setNote] = useState(was?.note ?? '')
  const [share, setShare] = useState(false)
  const review = useMemo(() => eveningReview(ctx, me.id, today, now), [ctx, me.id, today, now])
  const habits = habitsForPart(f, me.id, 'evening', today).shown.filter((h) => !h.done).length

  // ---- left over: one-off things meant for today or before (homework not due yet isn't late)
  const left = review.open.filter((r) => !r.task.recur && r.task.date && (r.task.date <= today || (!!r.task.doOn && r.task.doOn <= today)))
  const [where, setWhere] = useState<Record<string, Where | undefined>>({})
  const rehome = () => {
    const moves = left.flatMap((r) => {
      const w = where[rowId(r)]
      return w ? [{ task: r.task, to: (w === 'tomorrow' ? tomorrow : w === 'week' ? laterDay : 'someday') as Ymd | 'someday' }] : []
    })
    move(moves)
    if (moves.length) toast(moves.length === 1 ? 'Moved.' : `${moves.length} moved.`)
    setWhere({})
    go(2)
  }

  // ---- tomorrow
  const bands = bandsFor(ctx, me.id, tomorrow)
  // The first thing to be somewhere for, not the morning routine.
  const firstUp = bands.find((b) => b.kind !== 'do')
  const leg = legsFor(f, me.id, tomorrow).find((l) => l.leaveBy)
  const brief = f.planner.briefs[tomorrow]
  // When the family has chosen "ask first", a parent does the choosing.
  const prep = brief && (brief.prep !== 'ask' || me.role === 'parent') ? brief.items.flatMap((item) => item.steps.map((s) => ({ item, step: liveStep(f.planner, brief, item, s) }))) : []
  const [flip, setFlip] = useState<Record<string, boolean>>({})
  const prepKey = (p: (typeof prep)[number]) => `${p.item.occKey}|${p.step.id}`
  const isOn = (p: (typeof prep)[number]) => stepIsOn(brief!, p.step) !== !!flip[prepKey(p)]
  const saveTomorrow = () => {
    act(prep.filter((p) => flip[prepKey(p)]).flatMap((p) => answerStep(me.id, p.item, { itemId: p.step.id, answer: isOn(p) ? 'keep' : 'skip', scope: 'once' })))
    setFlip({})
    go(3)
  }

  // ---- ahead: settled once, when the look opens
  const [space] = useState(() => {
    const all = openSpace(ctx, voters(f), today)
    return all ? { slot: all, shared: true } : ((s) => (s ? { slot: s, shared: false } : undefined))(openSpace(ctx, [me.id], today))
  })
  const [ideas] = useState(() => {
    if (!space?.shared) return []
    const liked = rankIdeas(f).filter((t) => t.score > 0).slice(0, 2)
    if (liked.length) return liked.map((t) => ({ id: t.idea.id, title: t.idea.title, sub: `${t.yes.length} of ${t.yes.length + t.maybe.length + t.no.length + t.waiting.length} said yes` }))
    const from = Number(today.slice(8)) % IDEA_SEEDS.length
    return [0, 1].map((n) => ({ id: `seed:${n}`, title: IDEA_SEEDS[(from + n * 5) % IDEA_SEEDS.length]!.title, sub: 'An idea to start from' }))
  })
  const [pick, setPick] = useState<string>()
  const [own, setOwn] = useState('')
  const goodNight = () => {
    if (space && pick) {
      const idea = f.ideas[pick]
      const called = pick === 'own' ? own : (ideas.find((x) => x.id === pick)?.title ?? '')
      const when = { date: space.slot.date, ...(pick === 'free' ? { start: space.slot.start, end: space.slot.end } : whenIn(space.slot, { title: called, kind: idea?.kind }, 120)) }
      if (idea) act(A.planIdea(me.id, idea, when))
      else {
        const title = pick === 'free' ? 'Kept free' : pick === 'own' ? own.trim() : ideas.find((x) => x.id === pick)?.title
        const everyone = pick !== 'free' && space.shared
        if (title) act(A.saveCal(me.id, { title, ...when, allDay: false, members: everyone ? [] : [me.id], everyone: everyone || undefined, category: 'social', busy: true }))
      }
    }
    act(finishCheckin(me.id, me.id, today, 'evening', { mood, why: was?.why, note: note.trim() || undefined }))
    if (share) act(shareBest(f, me.id, planWeekFor(f, today), note))
    toast('Good night.')
    nav('/home', { replace: true })
  }

  const doneCount = review.lines.length
  return (
    <Page dark className="hh-look">
      <Steps names={STEPS} at={i} />
      {i === 0 && (
        <>
          <h1>{doneCount ? 'Here’s what today held.' : 'A quiet one today.'}</h1>
          {doneCount > 0 && (
            <ul className="hh-card hh-held">
              {review.lines.map((l) => (
                <li key={l.key}>
                  <span aria-hidden="true">{l.emoji}</span>
                  <span className="grow">
                    {l.text}
                    {l.sub && <small>{l.sub}</small>}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <label className="hh-field">
            <span>Best bit of the day?</span>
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
          <div className="hh-field hh-mood">
            <span>How was it?</span>
            <Chips label="How was today?" value={mood ? String(mood) : undefined} options={MOODS.map((m) => ({ id: String(m.value), label: m.label }))} onChange={(v) => setMood(v ? Number(v) : undefined)} />
          </div>
          {habits > 0 && (
            <Link className="hh-text" to="/checkin/evening">
              {habits === 1 ? 'One evening habit to tick' : `${habits} evening habits to tick`}
            </Link>
          )}
          <Foot>
            <button type="button" className="hh-btn" onClick={() => go(1)}>
              Next
            </button>
          </Foot>
        </>
      )}
      {i === 1 && (
        <>
          <h1>{left.length === 0 ? 'Nothing left over.' : left.length === 1 ? 'One thing didn’t fit. Where should it go?' : `${['Two', 'Three', 'Four'][left.length - 2] ?? left.length} things didn’t fit. Where should they go?`}</h1>
          {left.slice(0, LEFT_MAX).map((r) => {
            const k = rowId(r)
            return (
              <section key={k} className="hh-card">
                <h2>{r.task.title}</h2>
                <Chips<Where>
                  label={`Where should ${r.task.title} go?`}
                  value={where[k]}
                  options={[{ id: 'tomorrow', label: 'Tomorrow' }, { id: 'week', label: dayName(laterDay, true) }, ...(canWait(r.task) ? [{ id: 'someday' as const, label: 'Let it go' }] : [])]}
                  onChange={(v) => setWhere({ ...where, [k]: v })}
                />
                {canSplit(r.task) && (
                  <Link className="hh-text" to={`/home/split/${encodeURIComponent(r.task.taskId)}`}>
                    Too big? Split it
                  </Link>
                )}
              </section>
            )
          })}
          {left.length > LEFT_MAX && <p>And {left.length - LEFT_MAX} more, which can wait where they are.</p>}
          {left.length > 0 && <p>Letting something go is a fine answer. It waits in the brain dump, under someday.</p>}
          <Foot>
            <button type="button" className="hh-btn" onClick={rehome}>
              Next
            </button>
          </Foot>
        </>
      )}
      {i === 2 && (
        <>
          <h1>{leg ? `Tomorrow, leave at ${leg.leaveBy}.` : firstUp ? `Tomorrow, first up: ${firstUp.title} at ${firstUp.start}.` : 'Tomorrow is wide open.'}</h1>
          <Ribbon bands={bands} />
          {bands.length > 0 && (
            <section className="hh-card">
              <BandRows bands={bands.slice(0, 6)} />
            </section>
          )}
          {prep.length > 0 && (
            <div className="hh-stack">
              <p>{brief?.prep === 'ask' ? 'Some ideas for getting ready. Tap any you want added.' : 'I’ve assumed these. Tap off any you don’t need.'}</p>
              {prep.map((p) => (
                <Pick
                  key={prepKey(p)}
                  on={isOn(p)}
                  title={p.step.title}
                  sub={`${p.item.title}. ${ymdOf(p.step.at) === today ? 'Tonight' : shortDay(ymdOf(p.step.at))}, ${hmOf(p.step.at)}${p.step.assignee ? `, ${f.members[p.step.assignee]?.name ?? 'someone'}` : ''}`}
                  onClick={() => setFlip({ ...flip, [prepKey(p)]: !flip[prepKey(p)] })}
                />
              ))}
            </div>
          )}
          <Foot>
            <button type="button" className="hh-btn" onClick={saveTomorrow}>
              Next
            </button>
          </Foot>
        </>
      )}
      {i === 3 && (
        <>
          <h1>{space ? `${spaceName(space.slot)} is open. Keep some of it for something nice?` : 'Your week is full. Tonight is for resting.'}</h1>
          {space && (
            <>
              <p>
                {shortDay(space.slot.date)}, {space.slot.start} to {space.slot.end}
                {space.shared ? ', and everyone’s free' : ''}.
              </p>
              <div className="hh-stack">
                {ideas.map((x) => (
                  <Pick key={x.id} on={pick === x.id} title={x.title} sub={x.sub} onClick={() => setPick(pick === x.id ? undefined : x.id)} />
                ))}
                <Pick on={pick === 'free'} title="Keep it free" sub="Nothing else gets planned there" onClick={() => setPick(pick === 'free' ? undefined : 'free')} />
              </div>
              <label className="hh-field">
                <span>Or something of your own</span>
                <input
                  value={own}
                  maxLength={80}
                  placeholder="An afternoon with a book"
                  onChange={(e) => {
                    setOwn(e.target.value)
                    setPick(e.target.value.trim() ? 'own' : undefined)
                  }}
                />
              </label>
            </>
          )}
          <Foot>
            <p>That’s everything. Nothing else needs you tonight.</p>
            <button type="button" className="hh-btn" onClick={goodNight}>
              {pick ? 'Add it, and good night' : 'Good night'}
            </button>
          </Foot>
        </>
      )}
    </Page>
  )
}
