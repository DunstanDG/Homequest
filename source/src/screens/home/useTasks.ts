import { useNavigate } from 'react-router-dom'
import * as A from '@/family/actions'
import { useCalm } from '@/app/calm'
import { useApp, useFamily, useMe } from '@/app/context'
import type { TaskRow } from '@/family/calendar'
import { addDays, ymdOf } from '@/family/dates'
import { bitsOf } from '@/family/home/bits'
import { freshStartEvents } from '@/family/freshStart'
import { activeTimers } from '@/family/timers'
import type { TaskEvent, Ymd } from '@/family/types'
import { cancelTaskReminder, rescheduleTaskReminder } from '@/screens/family/shared'
import { doneToastText } from '@/ui/celebrateLogic'

export const DEFAULT_MINUTES = 15

/** Ticking, starting and moving a task, exactly as the classic screens do it. */
export function useTasks() {
  const { act, toast, sync, settings } = useApp()
  const f = useFamily()
  const me = useMe()!
  const nav = useNavigate()
  const calm = useCalm()

  const tick = (row: TaskRow) => {
    const evs = A.completeTask(me.id, f, row.task, row.date, {}, Date.now())
    act(evs)
    const ev = evs[0]
    if (ev) toast(doneToastText(calm.celebrate, row.task.coins ?? 0, ev.type === 'task-done' && !!ev.needsCheck), { undo: () => act(A.undo(me.id, ev.id)) })
    void cancelTaskReminder(sync, row.task.taskId)
  }

  /** Open the timer already going for this task, or start one. */
  const start = (row: TaskRow) => {
    // Homework in bits is done a bit at a time.
    if (row.task.kind === 'homework' && bitsOf(f, row.task.taskId).length) return nav(`/home/bits/${encodeURIComponent(row.task.taskId)}`)
    const going = activeTimers(f, { memberId: me.id }).find((t) => t.taskId === row.task.taskId)
    if (going) return nav(`/home/timer/${going.id}`)
    const { timerId, events } = A.startTimer(me.id, { memberId: me.id, label: row.task.title, plannedSec: (row.task.minutes ?? DEFAULT_MINUTES) * 60, taskId: row.task.taskId, taskDate: row.date, purpose: 'focus' })
    act(events)
    nav(`/home/timer/${timerId}`)
  }

  /** Put one-off tasks on another day, or back in the brain dump for someday (the same moves as Fresh start). */
  const move = (moves: { task: TaskEvent; to: Ymd | 'someday' }[]) => {
    if (!moves.length) return
    // Planned from tomorrow, so homework due today counts as past its day and really does move.
    act(freshStartEvents(me.id, f, { today: addDays(ymdOf(Date.now()), 1), moves, days: [] }))
    for (const { task, to } of moves) {
      if (to === 'someday') void cancelTaskReminder(sync, task.taskId)
      else void rescheduleTaskReminder(sync, settings, task.taskId, task.title, to, task.time)
    }
  }
  return { tick, start, move }
}
