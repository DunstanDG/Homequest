/** New look for Today (/settings/view, 0.23): which front end this phone shows. See src/app/view.ts. */
import { useNavigate } from 'react-router-dom'
import { useApp, useMe } from '@/app/context'
import { canUseAssistantView, viewFor, type ViewId } from '@/app/view'
import { ScreenHead } from '@/ui/fam'

const OPTIONS: { id: ViewId; emoji: string; title: string; body: string }[] = [
  { id: 'classic', emoji: '🏠', title: 'Classic', body: 'Today as you know it, with everything on one page.' },
  { id: 'assistant', emoji: '🌅', title: 'New look', body: 'One thing at a time, a short look each morning and evening, big jobs split into small steps, and a countdown.' },
]

export function ViewSettings() {
  const nav = useNavigate()
  const me = useMe()
  const { settings, updateSettings } = useApp()
  const view = viewFor(settings, me)
  if (!canUseAssistantView(me))
    return (
      <div className="screen">
        <ScreenHead eyebrow="Settings" title="New look for Today" onBack={() => nav('/')} />
        <p className="note">This is for grown-ups’ phones for now.</p>
      </div>
    )
  return (
    <div className="screen">
      <ScreenHead eyebrow="Settings" title="New look for Today" onBack={() => (history.length > 1 ? nav(-1) : nav('/settings'))} />
      <p className="note">Only this phone changes. Your calendar, lists and everyone else’s phones stay the same, and you can switch back whenever you like.</p>
      <div role="radiogroup" aria-label="How Today looks">
        {OPTIONS.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={view === o.id}
            className="card pick-row"
            style={{ width: '100%', textAlign: 'left', borderColor: view === o.id ? 'var(--accent)' : undefined }}
            onClick={() => {
              updateSettings({ view: o.id })
              nav('/', { replace: true })
            }}
          >
            <span className="plan-emoji">{o.emoji}</span>
            <span className="grow">
              <strong>{o.title}</strong>
              {view === o.id && <small className="muted"> On now</small>}
              <br />
              <small className="muted">{o.body}</small>
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}
