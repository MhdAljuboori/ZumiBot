import { describe, it, expect, vi } from 'vitest'
import { applyBadge } from '../src/state/appBadge'
import { glanceView } from '../src/state/glance'
import { requestLine, waitingEntries } from '../src/state/inbox'
import { pendingFromItems } from '../src/state/resync'
import { buildReport } from '../src/state/fleet'
import type { ChatItem, ChatMeta } from '@zumibot/shared/types'

describe('Glance', () => {
  it('sets, clears and silently tolerates unsupported or rejecting badges', async () => {
    const nav = { setAppBadge: vi.fn().mockResolvedValue(undefined), clearAppBadge: vi.fn().mockRejectedValue(Error()) }
    await applyBadge(nav, 4)
    await applyBadge(nav, 0)
    await applyBadge({}, 2)
    expect(nav.setAppBadge).toHaveBeenCalledWith(4)
    expect(nav.clearAppBadge).toHaveBeenCalledOnce()
  })
  it('never shows offline numbers', () => {
    const s = { v: 1 as const, running: 2, waiting: 3, spentToday: 1, currency: 'USD' as const, at: 100 }
    expect(glanceView('offline', s).running).toBe('—')
    expect(glanceView('live', s).waiting).toBe('3')
    expect(glanceView('loading', null).running).toBe('—')
  })
  it('counts each asked chat own cards once and keeps requests off the fleet', () => {
    const types = ['vault-approval', 'screen-request', 'tab-request', 'input-request'] as const
    const items = types.map((type, i) => ({ type, id: String(i), ts: i, request: { status: 'pending', command: 'SECRET' } })) as ChatItem[]
    const chats = [
      { id: 'a', inFlight: true },
      { id: 'b', inFlight: true, asked: { from: 'a' } }
    ] as ChatMeta[]
    const entries = waitingEntries({ chats, pendingByChat: { a: 4, b: 4 }, itemsOf: (id) => (id === 'b' ? items : []), approvals: [] })
    // Server rule: own cards per running chat, never the roll-up through askParents.
    const server = chats.reduce((n, c) => n + pendingFromItems(c.id === 'b' ? items : []), 0)
    expect(entries).toHaveLength(server)
    expect(entries.every((e) => e.kind === 'request')).toBe(true)
    expect(items.map((i) => requestLine(i as never)).join('')).not.toContain('SECRET')
    expect(buildReport({ entries, chats, agents: [], unread: false, running: true, newMessages: false }).waiting).toHaveLength(0)
  })
})

it('restores Glance through navigation history', async () => {
  const { parseLocation, createInitialNavigationState, applyPopState } = await import('../src/state/navigationStore')
  const state = createInitialNavigationState(parseLocation('/glance'), 'agents')
  expect(state.glancePage).toBe(true)
  expect(applyPopState(state, parseLocation('/')).glancePage).toBe(false)
  expect(applyPopState(state, parseLocation('/mission')).glancePage).toBe(false)
})

it('asks only the active worker and times out old workers', async () => {
  const { workerBadge } = await import('../src/net/push')
  const reg = { active: { postMessage: (_: unknown, ports: MessagePort[]) => ports[0].postMessage({ badge: true }) } }
  expect(await workerBadge(reg as unknown as ServiceWorkerRegistration)).toBe(true)
  expect(await workerBadge({ active: { postMessage() {} } } as unknown as ServiceWorkerRegistration, 1)).toBe(false)
})

it('drops stale fetches after events, disconnects and reconnects', async () => {
  const { watchGlance } = await import('../src/state/glance')
  let status!: (s: string) => void
  let event!: (s: unknown) => void
  const pending: Array<(s: unknown) => void> = []
  const seen: unknown[] = []
  const api = {
    connection: {
      onStatus(cb: typeof status) {
        status = cb
        return () => {}
      }
    },
    glance: {
      onChanged(cb: typeof event) {
        event = cb
        return () => {}
      },
      get: () => new Promise((resolve) => pending.push(resolve))
    }
  }
  const stop = watchGlance(api as never, (s) => seen.push(s))
  const old = { v: 1, running: 1, waiting: 1, spentToday: 1, currency: 'USD', at: 1 }
  const fresh = { ...old, waiting: 2, at: 2 }
  status('connected')
  event(fresh)
  pending[0](old)
  await Promise.resolve()
  expect(seen.at(-1)).toEqual({ status: 'live', snapshot: fresh })
  status('disconnected')
  event(old)
  expect(seen.at(-1)).toEqual({ status: 'offline', snapshot: fresh })
  status('connected')
  status('disconnected')
  pending[1](old)
  await Promise.resolve()
  expect(seen.at(-1)).toEqual({ status: 'offline', snapshot: fresh })
  stop()
})
