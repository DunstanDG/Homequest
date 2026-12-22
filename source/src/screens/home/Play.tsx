import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import * as A from '@/family/actions'
import { DAILY_QUEST_XP } from '@/app/config'
import { useApp, useFamily, useLearner, useMe, useNow } from '@/app/context'
import { dayOf } from '@/engine/events'
import { canRedeem, goalTotal } from '@/family/economy'
import { ymdOf } from '@/family/dates'
import { openHomework } from '@/family/homework'
import { GAMES } from '@/games'
import { gameFits, gameSubject, mixedPick, subjectProgress } from '@/screens/learn/subjects'
import { useBalance } from '@/screens/family/shared'
import { Foot } from './MorningLook'
import { BackBar, GoCard, Page, Pick } from './parts'

/** StudyQuest, coins and the family goal in one place. The games and the full Learn screens are the classic ones. */
export function KidPlay() {
  const f = useFamily()
  const me = useMe()!
  const { registry } = useApp()
  const state = useLearner()
  const nav = useNavigate()
  const now = useNow(60_000)
  const today = ymdOf(now)
  const bal = useBalance(me.id)
  const order = useMemo(() => [...registry.packs.keys()], [registry])
  // Homework due soon picks the subject when StudyQuest has it, so a quick game helps with it.
  const helps = openHomework(f, me.id).find((t) => t.subject && order.some((id) => registry.pack(id).name.toLowerCase() === t.subject!.toLowerCase()))
  const mixed = useMemo(() => mixedPick(subjectProgress(state, registry, now), order), [state, registry, now, order])
  const subject = helps ? order.find((id) => registry.pack(id).name.toLowerCase() === helps.subject!.toLowerCase())! : mixed
  const games = GAMES.filter((g) => gameFits(g, subject)).slice(0, 4)
  const [game, setGame] = useState(games[0]!.id)
  const xp = state.xpByDay[dayOf(now)] ?? 0
  const treats = Object.values(f.treats).filter((t) => canRedeem(f, me.id, t, bal?.available ?? 0, today).ok).length
  const goals = Object.values(f.goals).filter((g) => !g.deleted).slice(0, 2)
  const g = games.find((x) => x.id === game) ?? games[0]!
  return (
    <Page>
      <header className="hh-top">
        <span className="grow">Play</span>
      </header>
      <h1>{xp >= DAILY_QUEST_XP ? 'Quest done. Anything more is a bonus.' : 'Time for a quick game?'}</h1>
      <section className="hh-card">
        <p className="hh-over">StudyQuest</p>
        <h2>Today’s quest: {registry.pack(subject).name}</h2>
        <p>
          {helps ? `It’ll help with “${helps.title}”. ` : ''}
          {xp >= DAILY_QUEST_XP ? `${xp} XP today.` : `${xp} of ${DAILY_QUEST_XP} XP so far today.`}
        </p>
        <div className="hh-chips" role="group" aria-label="Which game?">
          {games.map((x) => (
            <button key={x.id} type="button" aria-pressed={g.id === x.id} className={g.id === x.id ? 'on' : undefined} onClick={() => setGame(x.id)}>
              {x.name}
            </button>
          ))}
        </div>
        <button type="button" className="hh-btn" onClick={() => nav(`/play/${g.id}?subject=${gameSubject(g, subject, subject)}`)}>
          Play {g.name}
        </button>
      </section>
      <GoCard to="/home/shop" title={`${bal?.available ?? 0} coins`} sub={treats === 0 ? 'See what you’re saving for.' : treats === 1 ? 'Enough for one treat.' : `Enough for ${treats} treats.`} />
      {goals.map((x) => {
        const total = goalTotal(f, x.goalId)
        return (
          <Link key={x.goalId} to="/shop" className="hh-card hh-goal">
            <span className="grow">
              <strong>Family goal: {x.title}</strong>
              <span className="hh-meter" role="img" aria-label={`${total} of ${x.targetCoins} coins`}>
                <i style={{ width: `${Math.min(100, (100 * total) / Math.max(1, x.targetCoins))}%` }} />
              </span>
              <small>
                {total} of {x.targetCoins} coins, from all of you
              </small>
            </span>
          </Link>
        )
      })}
      <nav className="hh-more" aria-label="More to play">
        <Link to="/learn">All subjects, skills and badges</Link>
        <Link to="/spelling">Spelling</Link>
      </nav>
    </Page>
  )
}

export function KidShop() {
  const f = useFamily()
  const me = useMe()!
  const { act, toast } = useApp()
  const nav = useNavigate()
  const today = ymdOf(useNow(60_000))
  const bal = useBalance(me.id)
  const have = bal?.available ?? 0
  const treats = Object.values(f.treats)
    .filter((t) => !t.deleted && t.active && (!t.forMembers.length || t.forMembers.includes(me.id)))
    .sort((a, b) => a.cost - b.cost)
  const [id, setId] = useState<string>()
  const t = treats.find((x) => x.id === id)
  const can = t ? canRedeem(f, me.id, t, have, today) : undefined
  const waiting = Object.values(f.redeems).filter((r) => r.memberId === me.id && r.status === 'pending')
  return (
    <Page className="hh-look">
      <BackBar title="Coin shop" right={<strong className="hh-coins">{have} coins</strong>} onBack={() => nav('/home/play')} />
      <h1>{treats.length ? 'What would you like?' : 'No treats yet.'}</h1>
      {!treats.length && <p>A grown-up can add some in the parent area.</p>}
      <div className="hh-stack">
        {treats.map((x) => (
          <Pick key={x.id} on={id === x.id} title={`${x.emoji ?? ''} ${x.title}`.trim()} sub={`${x.cost} coins`} onClick={() => setId(id === x.id ? undefined : x.id)} />
        ))}
      </div>
      {t && can && (
        <p className="hh-strong" aria-live="polite">
          {can.ok ? `That leaves ${have - t.cost} coins. A grown-up says yes first.` : `${can.reason}.`}
        </p>
      )}
      {waiting.length > 0 && <p>Waiting for a yes: {waiting.map((r) => r.title).join(', ')}.</p>}
      <nav className="hh-more" aria-label="More about coins">
        <Link to="/shop">Where my coins come from</Link>
      </nav>
      {treats.length > 0 && (
        <Foot>
          <button
            type="button"
            className="hh-btn"
            disabled={!t || !can?.ok}
            onClick={() => {
              if (!t) return
              act(A.redeemTreat(me.id, me.id, t).events)
              toast(`Asked for ${t.title}.`)
              setId(undefined)
            }}
          >
            Ask for it
          </button>
        </Foot>
      )}
    </Page>
  )
}
