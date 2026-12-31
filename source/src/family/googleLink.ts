import { addDays } from './dates'
import type { AgendaItem } from './calendar'
import type { CalEvent, Recurrence, Ymd } from './types'

/** Events the home server copied from Google Calendar have ids like this (see docs/GOOGLE_CALENDAR.md). */
export const isFromGoogle = (calId: string | undefined): boolean => !!calId?.startsWith('gcal-')

const DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']
const bare = (d: Ymd): string => d.replace(/-/g, '')

/** Google's repeat rule, or undefined for repeats Google can't express (school days, Week A). */
function rruleOf(r: Recurrence): string | undefined {
  if (r.schoolDaysOnly || r.offDaysOnly || r.schoolWeek) return undefined
  return `RRULE:FREQ=${r.freq.toUpperCase()}${r.interval && r.interval > 1 ? `;INTERVAL=${Math.round(r.interval)}` : ''}${r.freq === 'weekly' && r.byWeekday?.length ? `;BYDAY=${r.byWeekday.map((d) => DAYS[d]).join(',')}` : ''}${r.until ? `;UNTIL=${bare(r.until)}T235959Z` : ''}`
}

/**
 * A link that opens Google Calendar with this event filled in, ready to save. HomeQuest never needs access to the Google account.
 * The reference in the notes stops the home server copying it back as a second event.
 * A repeating event goes as a series if Google can repeat it the same way, otherwise just the day being looked at.
 */
export function googleLink(e: CalEvent, date: Ymd = e.date): string {
  const rule = e.recur && !e.exdates?.length ? rruleOf(e.recur) : undefined
  const from = e.recur && !rule ? date : e.date
  const last = e.recur ? from : (e.endDate ?? e.date)
  const timed = !e.allDay && !!e.start
  const end = e.end ?? e.start
  const dates = timed ? `${bare(from)}T${e.start!.replace(':', '')}00/${bare(end! < e.start! && last === from ? addDays(from, 1) : last)}T${end!.replace(':', '')}00` : `${bare(from)}/${bare(addDays(last, 1))}`
  const q = new URLSearchParams({ action: 'TEMPLATE', text: e.title, dates, details: [e.notes, `HomeQuest ref: ${e.calId}`].filter(Boolean).join('\n\n') })
  if (timed) q.set('ctz', 'Europe/London')
  if (e.location) q.set('location', e.location)
  if (rule) q.set('recur', rule)
  return `https://calendar.google.com/calendar/render?${q.toString()}`
}

/** Can this item on the agenda be sent to Google? Only the family's own events, and not ones that came from there. */
export const canSendToGoogle = (i: Pick<AgendaItem, 'source' | 'calId'>): boolean => i.source === 'cal' && !!i.calId && !isFromGoogle(i.calId)
