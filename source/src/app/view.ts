/**
 * Two front ends on one app (0.23): "classic" is HomeQuest as it has always been, "assistant" is the new look at /home.
 * The choice belongs to the phone (like the calm settings), so trying it changes nothing for anyone else, and both read
 * and write the same family events. Parents and children each get their own version of the new look.
 */
import type { Member, Ymd } from '@/family/types'

export type ViewId = 'classic' | 'assistant'

export interface HomeMemory {
  /** Today's three (`taskId|date`), picked in the morning look. */
  three?: { day: Ymd; keys: string[] }
  /** Things the morning look has asked about lately, so the same one isn't asked every day. */
  asked?: Record<string, Ymd>
  /** What a child has ticked into their bag today. */
  bag?: { day: Ymd; ids: string[] }
}

export const canUseAssistantView = (me: Pick<Member, 'role'> | undefined): boolean => me?.role === 'parent' || me?.role === 'child'

/** What this phone shows for this person. */
export const viewFor = (settings: { view?: ViewId }, me: Pick<Member, 'role'> | undefined): ViewId => (settings.view === 'assistant' && canUseAssistantView(me) ? 'assistant' : 'classic')

/** Demo and testing only: `?demo=1&view=assistant` opens straight in the new look. */
export const demoView = (search: string): { view?: ViewId } => (new URLSearchParams(search).get('view') === 'assistant' ? { view: 'assistant' } : {})
