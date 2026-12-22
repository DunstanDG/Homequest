/** New look (/settings/view, 0.23): which front end this phone shows. See src/app/view.ts. */
import { useNavigate } from 'react-router-dom'
import { useApp, useMe } from '@/app/context'
import { canUseAssistantView, viewFor, type ViewId } from '@/app/view'
import { ScreenHead } from '@/ui/fam'

const options = (child: boolean): { id: ViewId; emoji: string; title: string; body: string }[] => [
  { id: 'classic', emoji: '🏠', title: 'Classic', body: 'HomeQuest as you know it, with everything on one page.' },
  { id: 'assistant', emoji: '🌅', title: 'New look', body: child
      ? 'One thing at a time, homework in small bits with a countdown, and what the family’s doing this week.'
      : 'One thing at a time, a short look each morning and evening, the week and month ahead, the family’s day, and a Sunday catch-up.' },
]

export function ViewSettings() {
  const nav = useNavigate()
  const me = useMe()
  const { settings, updateSettings } = useApp()
  const view = viewFor(settings, me)
  if (!canUseAssistantView(me))
    return (
      <div className="screen">
        <ScreenHead eyebrow="Settings" title="New look" onBack={() => nav('/')} />
        <p className="note">Pick who you are on this phone first.</p>
      </div>
    )
  return (
    <div className="screen">
      <ScreenHead eyebrow="Settings" title="New look" onBack={() => (history.length > 1 ? nav(-1) : nav('/settings'))} />
      <p className="note">Only this phone changes. Your calendar, lists and everyone else’s phones stay the same, and you can switch back whenever you like.</p>
      <div role="radiogroup" aria-label="How HomeQuest looks">
        {options(me?.role === 'child').map((o) => (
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
