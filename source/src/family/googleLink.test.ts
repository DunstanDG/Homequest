import { describe, expect, it } from 'vitest'
import { canSendToGoogle, googleLink, isFromGoogle } from './googleLink'
import type { CalEvent } from './types'

const event = (x: Partial<CalEvent> = {}): CalEvent => ({ type: 'cal', id: 'e', ts: 0, day: '2027-01-04', learnerId: 'sam', v: 1, calId: 'c1', title: 'Tea & cake', date: '2027-01-04', allDay: false, start: '15:00', end: '16:30', members: ['sam'], category: 'social', busy: true, ...x }) as CalEvent
const q = (e: CalEvent, d?: string) => new URL(googleLink(e, d)).searchParams

describe('googleLink', () => {
  it('fills in a timed event, with a reference so it is not copied back', () => {
    const p = q(event({ location: 'Café', notes: 'Bring plates' }))
    expect(new URL(googleLink(event())).host).toBe('calendar.google.com')
    expect([p.get('text'), p.get('dates'), p.get('ctz'), p.get('location')]).toEqual(['Tea & cake', '20270104T150000/20270104T163000', 'Europe/London', 'Café'])
    expect(p.get('details')).toBe('Bring plates\n\nHomeQuest ref: c1')
  })
  it('all-day events end the day after, as Google expects', () => {
    expect(q(event({ allDay: true, start: undefined, end: undefined })).get('dates')).toBe('20270104/20270105')
    expect(q(event({ allDay: true, start: undefined, end: undefined, endDate: '2027-01-08' })).get('dates')).toBe('20270104/20270109')
  })
  it('an event past midnight ends the next day', () => {
    expect(q(event({ start: '22:00', end: '01:00' })).get('dates')).toBe('20270104T220000/20270105T010000')
  })
  it('sends a series when Google can repeat it, otherwise just the day', () => {
    const weekly = event({ recur: { freq: 'weekly', interval: 2, byWeekday: [0, 2], until: '2027-03-01' } })
    expect(q(weekly, '2027-01-18').get('recur')).toBe('RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=20270301T235959Z')
    expect(q(weekly, '2027-01-18').get('dates')).toMatch(/^20270104/)
    const school = q(event({ recur: { freq: 'daily', schoolDaysOnly: true } }), '2027-01-18')
    expect([school.get('recur'), school.get('dates')]).toEqual([null, '20270118T150000/20270118T163000'])
  })
  it('knows what came from Google', () => {
    expect(isFromGoogle('gcal-abc')).toBe(true)
    expect([canSendToGoogle({ source: 'cal', calId: 'gcal-abc' }), canSendToGoogle({ source: 'cal', calId: 'c1' }), canSendToGoogle({ source: 'lesson' })]).toEqual([false, true, false])
  })
})
