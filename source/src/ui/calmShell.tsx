/**
 * The calm shell (0.18, see docs/calm/C-access.md), mounted once in App.tsx:
 *   - applies this phone's comfort settings app-wide (classes on <html>, styled at the end of styles.css);
 *   - gentle banners at the top: someone would like some help (on parents' phones), "Sam is on it", and the visual
 *     transition warning ("10 minutes until we leave for School").
 * The Calm button and its sheet were taken out in 0.24. A pause sent from a phone still on an older version is honoured
 * until it runs out at the end of that day, so its banners stay.
 * Also the calm countdown parts used by the timers and the session screen: `DrainBar` and `untilLabel`.
 */
import { useEffect, useLayoutEffect, useState } from 'react'
import { CALM_CLASSES, calmClasses, endOfToday, parseCalmOverride, useCalm } from '@/app/calm'
import { useApp, useCalCtx, useFamily, useMe, useNow } from '@/app/context'
import { calmPauseOf, helpOnIt, helpRequests, pauseCalm } from '@/family/calmPause'
import { hmOf } from '@/family/dates'
import { drainOf, nextTransition, stageOf, transitionText } from '@/family/transitions'
import type { Member } from '@/family/types'
import { Icon } from './icons'

// ------------------------------------------------------------------ calm countdown parts

/** "until 17:20", to the nearest minute. */
export const untilLabel = (endMs: number): string => `until ${hmOf(Math.round(endMs / 60_000) * 60_000)}`

/** A calm bar that slowly drains (1 = full). `smoothMs` is how often it is updated, so it glides between updates. */
export function DrainBar({ value, smoothMs = 1000 }: { value: number; smoothMs?: number }) {
  const v = Math.min(1, Math.max(0, value))
  return (
    <span className="calm-drain" aria-hidden="true">
      <i style={{ width: `${Math.round(v * 1000) / 10}%`, transitionDuration: `${smoothMs}ms` }} />
    </span>
  )
}

// ------------------------------------------------------------------ banners dismissed on this phone

const DISMISS_KEY = 'hq-calm-dismissed'
const readDismissed = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(DISMISS_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}
function useDismissed(): [Set<string>, (key: string) => void] {
  const [list, setList] = useState<string[]>(readDismissed)
  const dismiss = (key: string) =>
    setList((prev) => {
      const next = [...prev.filter((k) => k !== key), key].slice(-40)
      try {
        localStorage.setItem(DISMISS_KEY, JSON.stringify(next))
      } catch {
        /* private mode: dismissed for this visit only */
      }
      return next
    })
  return [new Set(list), dismiss]
}

// ------------------------------------------------------------------ the shell

export function CalmShell() {
  const calm = useCalm()
  const { demo, act } = useApp()
  const f = useFamily()

  // Classes on <html>, before paint so nothing jumps.
  const classes = calmClasses(calm).join(' ')
  useLayoutEffect(() => {
    const el = document.documentElement
    const want = classes.split(' ')
    for (const k of CALM_CLASSES) el.classList.toggle(k, want.includes(k))
  }, [classes])
  useEffect(() => {
    if (calm.font === 'readable') void import('./calmFont').then((m) => m.loadReadableFont())
  }, [calm.font])
  // Demo and testing only: ?demo=1&calm=larger,readable (see parseCalmOverride); `askhelp` has the first child ask for
  // help, to preview the grown-ups' banner.
  useEffect(() => {
    const q = demo ? new URLSearchParams(location.search).get('calm') : null
    if (!q) return
    calm.set(parseCalmOverride(q))
    const kid = /askhelp/.test(q) ? Object.values(f.members).find((m) => m.role === 'child' && m.active) : undefined
    if (kid) act(pauseCalm(kid.id, f, kid.id, endOfToday(), { askHelp: true }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demo])

  return <CalmBanners />
}

const firstName = (m: Member | undefined) => m?.name ?? 'Someone'

/** The gentle banners at the top of every page. A polite live region, so screen readers mention them without interrupting. */
function CalmBanners() {
  const f = useFamily()
  const me = useMe()
  const { act } = useApp()
  const calm = useCalm()
  const ctx = useCalCtx()
  const now = useNow(15_000)
  const [dismissed, dismiss] = useDismissed()
  const [shownStage, setShownStage] = useState<Record<string, true>>({})
  if (!me) return <div className="calm-banners" aria-live="polite" />

  // Someone would like a calm moment and some help: on the grown-ups' phones.
  const asks = me.role === 'parent' ? helpRequests(f, now, me.id).filter((r) => !dismissed.has(r.pause.ev.id)) : []
  // "Sam is on it", back on the phone of whoever asked (for a couple of hours).
  const mine = calmPauseOf(f, me.id, now)
  const onIt = mine && !mine.askHelp && mine.helper && mine.helper !== me.id && now - mine.ts < 2 * 3600_000 && !dismissed.has(mine.ev.id) ? mine : undefined
  // The next change in the day, at 10, 5 and 1 minutes.
  const t = nextTransition(ctx, me.id, now)
  const stage = t ? stageOf(t, now) : undefined
  const tKey = t && stage ? `${t.key}:${stage}` : undefined
  const showT = t && tKey && !shownStage[tKey]

  return (
    <div className="calm-banners calm-ui" aria-live="polite">
      {asks.map((r) => (
        <div key={r.pause.ev.id} className="calm-banner help">
          <span className="calm-banner-emoji" aria-hidden="true">
            🌿
          </span>
          <div className="calm-banner-text">
            <strong>{firstName(f.members[r.memberId])} would like a calm moment and some help 💚</strong>
            <small>Since {hmOf(r.pause.ts)}. No rush, just a gentle check-in.</small>
            <span className="calm-banner-btns">
              <button type="button" className="btn small primary" onClick={() => act(helpOnIt(me.id, f, r.memberId))}>
                I'm on it
              </button>
            </span>
          </div>
          <button type="button" className="icon-btn calm-x" aria-label="Dismiss" onClick={() => dismiss(r.pause.ev.id)}>
            <Icon name="x" size={18} />
          </button>
        </div>
      ))}
      {onIt && (
        <div className="calm-banner help">
          <span className="calm-banner-emoji" aria-hidden="true">
            💚
          </span>
          <div className="calm-banner-text">
            <strong>{firstName(f.members[onIt.helper!])} is on it</strong>
            <small>They saw your message. Take your time.</small>
          </div>
          <button type="button" className="icon-btn calm-x" aria-label="Dismiss" onClick={() => dismiss(onIt.ev.id)}>
            <Icon name="x" size={18} />
          </button>
        </div>
      )}
      {showT && (
        <div className="calm-banner transition">
          <span className="calm-banner-emoji" aria-hidden="true">
            {t.kind === 'leave' ? '🎒' : '🕒'}
          </span>
          <div className="calm-banner-text">
            <strong>{transitionText(t, now, calm.hideCountdowns)}</strong>
            <small>{t.kind === 'leave' ? `Leave by ${hmOf(t.at)}` : `Starts at ${hmOf(t.at)}`}</small>
            <DrainBar value={drainOf(t, now)} smoothMs={15_000} />
          </div>
          <button type="button" className="icon-btn calm-x" aria-label="Dismiss" onClick={() => setShownStage((s) => ({ ...s, [tKey]: true }))}>
            <Icon name="x" size={18} />
          </button>
        </div>
      )}
    </div>
  )
}
