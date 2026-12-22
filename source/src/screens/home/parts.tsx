import { useEffect, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMe } from '@/app/context'
import { toMin } from '@/family/dates'
import type { Band, DayLine } from '@/family/home/look'
import { dayName, dayOfMonth } from '@/family/dates'
import { hmOf } from '@/family/dates'
import { Icon } from '@/ui/icons'

/** A page of the new look: warm by day, plum by evening. The class on <html> colours what's outside it (the page
 * behind, the tab bar and the + button) and comes off when a classic screen opens. */
export function Page({ dark, className = '', children }: { dark?: boolean; className?: string; children: ReactNode }) {
  const kid = useMe()?.role === 'child'
  useEffect(() => {
    const el = document.documentElement
    el.classList.add('hh-on')
    el.classList.toggle('hh-dark', !!dark)
    el.classList.toggle('hh-sunny', kid && !dark)
    const meta = document.querySelector('meta[name="theme-color"]')
    const before = meta?.getAttribute('content') ?? '#141a3a'
    meta?.setAttribute('content', dark ? '#27142c' : kid ? '#fff0cf' : '#fcede1')
    return () => {
      el.classList.remove('hh-on', 'hh-dark', 'hh-sunny')
      meta?.setAttribute('content', before)
    }
  }, [dark, kid])
  return <div className={`hh${dark ? ' hh-night' : kid ? ' hh-kid' : ''} ${className}`}>{children}</div>
}

const FROM = 6 * 60
const TO = 24 * 60
const at = (m: number) => `${(100 * (Math.min(TO, Math.max(FROM, m)) - FROM)) / (TO - FROM)}%`

/** The day as a strip: what's fixed, what's open, and where we are. The list or headline beside it says it in words. */
export function Ribbon({ bands, now, slim, extra }: { bands: readonly Band[]; now?: number; slim?: boolean; extra?: Band }) {
  const label = bands.length ? bands.map((b) => `${b.title} ${b.start} to ${b.end}`).join(', ') : 'Nothing at a set time'
  return (
    <div className={`hh-ribbon${slim ? ' slim' : ''}`}>
      <div className="hh-track" role="img" aria-label={label}>
        {bands.map((b) => (
          <i key={b.key} className={`hh-band ${b.kind}`} style={{ left: at(toMin(b.start)), width: `max(4px, calc(${at(toMin(b.end))} - ${at(toMin(b.start))} - 2px))` }} />
        ))}
        {extra && <i className={`hh-band hh-extra ${extra.kind}`} style={{ left: at(toMin(extra.start)), width: `calc(${at(toMin(extra.end))} - ${at(toMin(extra.start))})` }} />}
        {now !== undefined && toMin(hmOf(now)) >= FROM && <i className="hh-now" style={{ left: at(toMin(hmOf(now))) }} />}
      </div>
      {!slim && (
        <div className="hh-ticks" aria-hidden="true">
          {[9, 12, 15, 18, 21].map((h) => (
            <span key={h} style={{ left: at(h * 60) }}>
              {h}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

/** The little landscape on top of the ribbon: the sun crosses with the day, and the moon comes out in the evening. */
export function Landscape({ now, night }: { now: number; night?: boolean }) {
  const m = toMin(hmOf(now))
  const x = 24 + (302 * (Math.min(TO, Math.max(FROM, m)) - FROM)) / (TO - FROM)
  return (
    <svg className="hh-land" viewBox="0 0 350 56" aria-hidden="true">
      {night ? (
        <>
          <path className="sun" d="M250 6a11 11 0 1 0 10 15.500A9.500 9.500 0 0 1 250 6z" />
          {[[40, 14], [118, 8], [176, 20], [316, 10]].map(([cx, cy]) => (
            <circle key={cx} className="sun" cx={cx} cy={cy} r="1.6" />
          ))}
        </>
      ) : (
        <circle className="sun" cx={x} cy={m > 600 && m < 960 ? 20 : 28} r="13" />
      )}
      <Hills />
    </svg>
  )
}

function Hills() {
  return (
    <>
      <path className="hill" d="M0 56V40C40 22 86 24 128 38S230 50 270 34s60-10 80-4v26z" />
      <path className="hill2" d="M0 56v-6c50-10 90-8 140 0s140-14 210-8v14z" />
      <path className="wall" d="M283 27h30v23h-30z" />
      <path className="roof" d="M278 29l20-16 20 16zM305 14h5v9h-5z" />
      <path className="lit" d="M288 33h7v7h-7zM301 33h7v7h-7z" />
      <path className="roof" d="M74.500 34h3v13h-3z" />
      <circle className="hill2" cx="76" cy="29" r="9" />
    </>
  )
}

/** The timer's sky: the sun goes down behind the hills as the time goes by (`gone`: 0 to 1). */
export function Sunset({ gone }: { gone: number }) {
  const g = Math.min(1, Math.max(0, gone))
  return (
    <svg className="hh-sky" viewBox="0 0 350 220" aria-hidden="true">
      <circle className="sun" cx={120 + g * 60} cy={46 + g * 150} r="34" />
      <path className="hill" d="M0 220V150C50 110 110 128 170 148s120-8 180-30v102z" />
      <path className="hill2" d="M0 220v-38c70-26 130-18 200-4s110-2 150-12v54z" />
      <path className="wall" d="M262 126h52v44h-52z" />
      <path className="roof" d="M252 130l36-30 36 30zM302 100h9v18h-9z" />
      <path className="lit" d="M272 139h12v12h-12zM292 139h12v12h-12z" />
      <path className="roof" d="M57.500 156h5v30h-5z" />
      <circle className="hill2" cx="60" cy="144" r="19" />
    </svg>
  )
}

/** The way between two halves of one screen. */
export function Tabs({ label, items }: { label: string; items: readonly { to: string; label: string; on: boolean }[] }) {
  return (
    <nav className="hh-tabs" aria-label={label}>
      {items.map((i) => (
        <Link key={i.to} to={i.to} replace className={i.on ? 'on' : undefined} aria-current={i.on ? 'page' : undefined}>
          {i.label}
        </Link>
      ))}
    </nav>
  )
}

/** A card that goes somewhere. */
export function GoCard({ to, title, sub }: { to: string; title: string; sub?: string }) {
  return (
    <Link to={to} className="hh-card">
      <span className="grow">
        <strong>{title}</strong>
        {sub && <small className="hh-block">{sub}</small>}
      </span>
      <Icon name="chevron" size={20} />
    </Link>
  )
}

/** "Step 2 of 4" as a bar with names, and a way out that keeps everything for later. */
export function Steps({ names, at: i }: { names: readonly string[]; at: number }) {
  const nav = useNavigate()
  return (
    <header className="hh-steps">
      <ol aria-label={`Step ${i + 1} of ${names.length}: ${names[i]}`}>
        {names.map((n, j) => (
          <li key={n} className={j === i ? 'on' : j < i ? 'past' : ''} aria-current={j === i ? 'step' : undefined}>
            {n}
          </li>
        ))}
      </ol>
      <button type="button" className="hh-text" onClick={() => nav('/home')}>
        Later
      </button>
    </header>
  )
}

export function BackBar({ title, right, onBack }: { title: ReactNode; right?: ReactNode; onBack: () => void }) {
  return (
    <header className="hh-bar">
      <button type="button" className="hh-icon" aria-label="Back" onClick={onBack}>
        <Icon name="back" size={24} />
      </button>
      <span className="grow">{title}</span>
      {typeof right === 'string' ? <small>{right}</small> : right}
    </header>
  )
}

/** One choice out of a few, or several when it's a tick list. */
export function Pick({ on, title, sub, onClick, disabled }: { on: boolean; title: string; sub?: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className={`hh-pick${on ? ' on' : ''}`} aria-pressed={on} disabled={disabled} onClick={onClick}>
      <span className="grow">
        <strong>{title}</strong>
        {sub && <small>{sub}</small>}
      </span>
      <span className="hh-dot" aria-hidden="true">
        {on && <Icon name="check" size={16} />}
      </span>
    </button>
  )
}

export function Chips<T extends string>({ label, value, options, onChange }: { label: string; value?: T; options: readonly { id: T; label: string }[]; onChange: (v: T | undefined) => void }) {
  return (
    <div className="hh-chips" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={value === o.id} className={value === o.id ? 'on' : undefined} onClick={() => onChange(value === o.id ? undefined : o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function BandRows({ bands }: { bands: readonly Band[] }) {
  return (
    <ul className="hh-rows">
      {bands.map((b) => (
        <li key={b.key}>
          <time>{b.start}</time>
          <i className={`hh-key ${b.kind}`} aria-hidden="true" />
          <span className="grow">{b.title}</span>
        </li>
      ))}
    </ul>
  )
}

export function WeekRows({ days, today }: { days: readonly DayLine[]; today: string }) {
  return (
    <ul className="hh-week">
      {days.map((d) => (
        <li key={d.date} className={d.date === today ? 'today' : undefined}>
          <span className="hh-day">
            {dayName(d.date)} {dayOfMonth(d.date)}
          </span>
          <Ribbon bands={d.bands} slim />
          <span className="hh-daytext">{d.text}</span>
        </li>
      ))}
    </ul>
  )
}
