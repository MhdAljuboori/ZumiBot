import { describe, it, expect, vi } from 'vitest'
import type { GlanceSnapshot } from '@zumibot/shared/glance'
import type { TodoItem } from '@zumibot/shared/todos'
import type { RpcEvent } from '@zumibot/shared/rpc'
import type { Reminder } from '@zumibot/shared/reminders'
import { ChatService } from '../../src/core/chat/chatService'
import { GlanceService } from '../../src/core/glance/glanceService'
import { GlanceTokens } from '../../src/core/glance/glanceTokens'
import { mkdtemp, readFile, stat, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const usageChanged: RpcEvent = { event: 'usage:changed', payload: { chatId: null } }
const approvals: RpcEvent = { event: 'chats:push', payload: { chatId: 'a', kind: 'approvals', pending: 1 } }

const deps = () => ({
  cards: (): number => 2,
  approvals: async () => 3,
  todos: async (): Promise<TodoItem[]> => [],
  coach: async () => 4,
  autoskill: async () => 5,
  reminders: async (): Promise<Reminder[]> => [],
  chats: async () => [],
  spentSince: vi.fn(async (_from: number, _zone: string) => 1.236),
  timeZone: async () => 'Asia/Baghdad',
  now: () => Date.parse('2026-12-29T20:59:59Z'),
  changed: vi.fn((_s: GlanceSnapshot) => undefined),
  log: vi.fn((_line: string) => undefined)
})
describe('Glance', () => {
  it('counts every source and caches spend until usage changes', async () => {
    const d = deps()
    const s = new GlanceService(d)
    expect(await s.snapshot()).toMatchObject({ running: 0, waiting: 14, spentToday: 1.24, currency: 'USD', v: 1 })
    await s.snapshot()
    expect(d.spentSince).toHaveBeenCalledTimes(1)
    s.poke(usageChanged)
    await s.snapshot()
    expect(d.spentSince).toHaveBeenCalledTimes(2)
    s.stop()
  })
  it('fails the entire snapshot if a source fails', async () => {
    const d = deps()
    d.coach = async () => {
      throw Error('private')
    }
    await expect(new GlanceService(d).snapshot()).rejects.toThrow()
  })
  it('ticks over midnight and sends only changed numbers', async () => {
    vi.useFakeTimers()
    const d = deps()
    let at = d.now()
    d.now = () => at
    const s = new GlanceService(d)
    s.start()
    await vi.advanceTimersByTimeAsync(300)
    expect(d.changed).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(60000)
    expect(d.changed).toHaveBeenCalledTimes(1)
    at += 60000
    await vi.advanceTimersByTimeAsync(60000)
    expect(d.spentSince).toHaveBeenCalledTimes(2)
    s.stop()
    vi.useRealTimers()
  })
  it('stores hashes only, caps tokens and revokes durably', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'glance-'))
    const file = join(dir, 'tokens.json')
    try {
      const s = new GlanceTokens({ file })
      const made = await s.create('Phone')
      expect(made.token).toHaveLength(43)
      expect(await readFile(file, 'utf8')).not.toContain(made.token)
      if (process.platform !== 'win32') expect((await stat(file)).mode & 0o777).toBe(0o600)
      expect(await s.byToken(made.token)).toMatchObject({ id: made.id })
      for (let i = 0; i < 4; i++) await s.create('Phone')
      await expect(s.create('six')).rejects.toThrow()
      await s.remove(made.id)
      expect(await new GlanceTokens({ file }).byToken(made.token)).toBeNull()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

it('counts open card questions once and only fired open reminders', async () => {
  const d = deps()
  const card = {
    removed: null,
    done: null,
    task: {},
    questions: [
      { answer: null, at: 1 },
      { answer: null, at: 2 }
    ]
  } as TodoItem
  d.todos = async () => [card, { ...card, done: { at: 1, by: 'user' } }]
  d.reminders = async () =>
    [
      { done: null, firedAt: 1 },
      { done: null, firedAt: null },
      { done: { at: 1, how: 'done' }, firedAt: 1 }
    ] as Reminder[]
  expect(await new GlanceService(d).waiting()).toBe(16)
})
it('counts A and B own slots once without traversing ask parents', () => {
  const slot = () => ({
    pending: new Map([['one', {}]]),
    twinHeld: new Map(),
    browserPending: new Map(),
    vaultPending: new Map(),
    screenPending: new Map(),
    tabPending: new Map(),
    inputPending: new Map()
  })
  const service = Object.assign(Object.create(ChatService.prototype), {
    running: new Map([
      ['A', { slots: new Set([slot()]) }],
      ['B', { slots: new Set([slot()]) }]
    ]),
    askParents: new Map([['B', 'A']]),
    remotePending: new Map([
      [
        'A',
        new Map([
          ['peer', 3],
          ['held', 1]
        ])
      ]
    ]),
    elsewherePending: new Set(['A/peer'])
  }) as ChatService
  expect(service.pendingCount('A')).toBe(6)
  expect(service.waitingCards()).toBe(3)
})

it('has a two-second debounce ceiling and logs no source error details', async () => {
  vi.useFakeTimers()
  try {
    const d = deps()
    d.now = () => Date.now()
    const s = new GlanceService(d)
    for (let i = 0; i < 10; i++) {
      s.poke(approvals)
      await vi.advanceTimersByTimeAsync(200)
    }
    expect(d.changed).toHaveBeenCalledTimes(1)
    d.coach = async () => {
      throw Error('private')
    }
    s.poke({ event: 'coach:changed', payload: {} })
    await vi.advanceTimersByTimeAsync(300)
    expect(d.log).toHaveBeenCalledWith('Glance snapshot failed')
    expect(d.changed).toHaveBeenCalledTimes(1)
    s.stop()
  } finally {
    vi.useRealTimers()
  }
})

describe('Glance events', () => {
  const timed = async (run: (d: ReturnType<typeof deps>, s: GlanceService) => Promise<void>): Promise<void> => {
    vi.useFakeTimers()
    const d = deps()
    d.now = () => Date.now()
    const s = new GlanceService(d)
    try {
      await run(d, s)
    } finally {
      s.stop()
      vi.useRealTimers()
    }
  }

  it('ignores streamed text and events that move no number', () =>
    timed(async (d, s) => {
      s.poke({ event: 'chats:push', payload: { chatId: 'a', kind: 'delta', text: 'x' } })
      s.poke({ event: 'vault:changed', payload: null })
      await vi.advanceTimersByTimeAsync(5000)
      expect(d.changed).not.toHaveBeenCalled()
      s.poke(approvals)
      await vi.advanceTimersByTimeAsync(300)
      expect(d.changed).toHaveBeenCalledTimes(1)
    }))

  it('reads again for a change that lands while a slow read runs, and never sends the older numbers', () =>
    timed(async (d, s) => {
      let cards = 1
      let slow: (() => void) | null = null
      d.cards = () => cards
      d.coach = () => new Promise<number>((r) => (slow === null ? (slow = () => r(0)) : r(0)))
      s.poke(approvals)
      await vi.advanceTimersByTimeAsync(300)
      cards = 5
      s.poke(approvals)
      await vi.advanceTimersByTimeAsync(300)
      slow!()
      await vi.advanceTimersByTimeAsync(300)
      expect(d.changed.mock.calls.map(([x]) => x.waiting)).toEqual([5 + 3 + 5])
    }))

  it('sends the old numbers again when a page was handed newer ones in between', () =>
    timed(async (d, s) => {
      let cards = 1
      d.cards = () => cards
      s.poke(approvals)
      await vi.advanceTimersByTimeAsync(300)
      cards = 2
      await s.snapshot()
      cards = 1
      await vi.advanceTimersByTimeAsync(300)
      expect(d.changed.mock.calls.map(([x]) => x.waiting)).toEqual([13, 13])
    }))

  it('logs an outage once, not every minute', () =>
    timed(async (d, s) => {
      d.coach = async () => {
        throw Error('private')
      }
      s.start()
      await vi.advanceTimersByTimeAsync(180_500)
      expect(d.log).toHaveBeenCalledTimes(1)
    }))

  it.each([
    ['Asia/Baghdad', '2026-12-28T20:59:59Z', '2026-12-27T21:00:00Z'],
    ['Asia/Baghdad', '2026-12-28T21:00:00Z', '2026-12-28T21:00:00Z'],
    ['America/New_York', '2026-03-08T12:00:00Z', '2026-03-08T05:00:00Z'], // the clock went forward at 2:00
    ['America/New_York', '2026-11-01T12:00:00Z', '2026-11-01T04:00:00Z'] // and back
  ])('%s at %s: spend counts from %s', async (zone, at, from) => {
    const d = deps()
    d.now = () => Date.parse(at)
    d.timeZone = async () => zone
    await new GlanceService(d).snapshot()
    expect(d.spentSince).toHaveBeenCalledWith(Date.parse(from), zone)
  })
})
