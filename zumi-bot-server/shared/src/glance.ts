// The three Glance numbers and their rules (docs/architecture/glance.md). Pure: the server, the UI and tests share it.
import { isArchived } from './archive'
import type { ChatItem, ChatMeta } from './types'

export const GLANCE_V = 1
/** The widget's endpoint: a bearer token of its own, no session. */
export const GLANCE_API = '/api/glance'
export const GLANCE_CAPS = { tokens: 5, nameChars: 40, callsPerMinute: 30 } as const

/** Everything the endpoint answers: numbers only, never a title, a name, a prompt or a path. */
export interface GlanceSnapshot {
  v: typeof GLANCE_V
  running: number
  waiting: number
  spentToday: number
  currency: 'USD'
  at: number // ms, the server's clock
}

export interface GlanceToken {
  id: string
  name: string
  addedAt: number
  lastUsedAt: number | null
}
/** `available`: false in Local mode, where no phone can reach the server. */
export interface GlanceTokensView {
  available: boolean
  tokens: GlanceToken[]
}

/** The agent turns running now, by Mission Control's rule: a room counts each working member; archived and website visitors' chats are left out. */
export function runningTurns(chats: readonly Pick<ChatMeta, 'inFlight' | 'group' | 'archivedAt' | 'unarchivedAt' | 'embed'>[]): number {
  let n = 0
  for (const c of chats) {
    if (!c.inFlight || isArchived(c) || c.embed) continue
    n += c.group ? c.group.active.length : 1
  }
  return n
}

export type RequestItem = Extract<ChatItem, { type: 'vault-approval' | 'screen-request' | 'tab-request' | 'input-request' }>

/** A card that holds an agent up and is answered in its chat only: the Inbox lists it with a way there. */
export const isWaitingRequest = (i: ChatItem): i is RequestItem =>
  (i.type === 'vault-approval' || i.type === 'screen-request' || i.type === 'tab-request' || i.type === 'input-request') &&
  i.request.status === 'pending'

export const roundUsd = (usd: number): number => Math.round(usd * 100) / 100
