import type { TabRequest } from '@zumibot/shared/webTab'
import { it, expect, vi } from 'vitest'
import { TabFiles } from '../../src/core/webtab/tabFiles'
import { TabRequests } from '../../src/core/webtab/tabRequests'
const owner = { chatId: 'chat', turnId: 'turn', agent: () => 'Agent', messageId: 'message' }
const files = new TabFiles([])
const offer = { key: 'key', origin: 'https://example.com:8443', connId: 'connection' }
it('shares a card, waits for Allow, binds results, and ends on disconnect', async () => {
  const send = vi.fn(() => true)
  const cards = vi.fn(async (_request: TabRequest) => {})
  let n = 0
  const requests = new TabRequests({ files, waitMs: 1000, send, newId: () => String(++n), now: () => 0 })
  const turn = requests.create(owner, offer, cards)
  const first = turn.run({ op: 'observe' })
  const second = turn.run({ op: 'back' })
  await vi.waitFor(() => expect(cards).toHaveBeenCalledTimes(1))
  expect(send).not.toHaveBeenCalled()
  expect(requests.answer('wrong', '1', true)).toBe(false)
  expect(requests.answer('chat', '1', true)).toBe(true)
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
  expect(requests.result('other', '2', { ok: true })).toBe(false)
  expect(requests.result('connection', '2', { ok: true })).toBe(true)
  expect(await first).toEqual({ ok: true })
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3))
  requests.dropConnection('connection')
  expect(await second).toEqual({ ok: false, code: 'ended' })
  expect(await turn.run({ op: 'observe' })).toEqual({ ok: false, code: 'ended' })
  turn.dispose()
})
it('Deny is final and expiry closes the card', async () => {
  vi.useFakeTimers()
  const cards = vi.fn(async (_request: TabRequest) => {})
  const requests = new TabRequests({ files, waitMs: 10, send: () => true, newId: () => 'request', now: () => 0 })
  const turn = requests.create(owner, offer, cards)
  const result = turn.run({ op: 'observe' })
  await vi.advanceTimersByTimeAsync(11)
  expect(await result).toEqual({ ok: false, code: 'expired' })
  expect(cards.mock.calls.at(-1)?.[0]).toMatchObject({ status: 'expired' })
  expect(await turn.run({ op: 'observe' })).toEqual({ ok: false, code: 'expired' })
  turn.dispose()
  vi.useRealTimers()
})
it('Deny is final even for parallel first calls', async () => {
  const send = vi.fn(() => true)
  const cards = vi.fn(async (_request: TabRequest) => {})
  const requests = new TabRequests({ files, waitMs: 1000, send, newId: () => 'request', now: () => 0 })
  const turn = requests.create(owner, offer, cards)
  const first = turn.run({ op: 'observe' })
  const second = turn.run({ op: 'back' })
  await vi.waitFor(() => expect(cards).toHaveBeenCalledTimes(1))
  expect(requests.answer('chat', 'request', false)).toBe(true)
  expect(await first).toEqual({ ok: false, code: 'denied' })
  expect(await second).toEqual({ ok: false, code: 'denied' })
  expect(await turn.run({ op: 'observe' })).toEqual({ ok: false, code: 'denied' })
  expect(send).not.toHaveBeenCalled()
  turn.dispose()
})

it('a move to another site is final, and still says what was done before it', async () => {
  let n = 0
  const requests = new TabRequests({ files, waitMs: 1000, send: () => true, newId: () => String(++n), now: () => 0 })
  const turn = requests.create(owner, offer, async () => {})
  const first = turn.run({ op: 'click', ref: 'kqz1' })
  await vi.waitFor(() => expect(requests.answer('chat', '1', true)).toBe(true))
  const moved = { ok: false, code: 'moved', done: [{ op: 'click', label: 'Partner' }] }
  await vi.waitFor(() => expect(requests.result('connection', '2', moved)).toBe(true))
  expect(await first).toEqual(moved)
  expect(await turn.run({ op: 'observe' })).toEqual({ ok: false, code: 'moved' })
  turn.dispose()
})

const page = { path: '/', title: 'T', text: '', elements: [] }
/** A turn whose shell answers by itself: `reply` says what for each event that carries an id. */
function opening(reply: (e: { event: string; payload: any }) => unknown, over: object = { opens: true }) {
  let n = 0
  const events: { event: string; payload: any }[] = []
  const cards: TabRequest[] = []
  const requests: TabRequests = new TabRequests({
    files,
    waitMs: 1000,
    now: () => 0,
    newId: () => String(++n),
    send: (_conn, e) => {
      events.push(e)
      const id = (e.payload as { id?: string }).id
      if (id) queueMicrotask(() => requests.result('connection', id, reply(e)))
      return true
    }
  })
  const turn = requests.create(owner, { ...offer, ...over }, async (r) => void cards.push(r))
  const answer = async (allow: boolean, count = 1) => {
    const asked = () => cards.filter((c) => c.status === 'pending')
    await vi.waitFor(() => expect(asked()).toHaveLength(count))
    requests.answer('chat', asked().at(-1)!.id, allow)
  }
  return { requests, turn, events, cards, answer, keys: () => events.filter((e) => e.payload.command).map((e) => e.payload.key) }
}

it('opens a tab after its own card, works there, and goes back with tab_use', async () => {
  const o = opening(() => ({ ok: true, page }))
  const opened = o.turn.run({ op: 'open', url: 'https://docs.example.com/a?token=1' })
  await o.answer(true)
  expect(await opened).toEqual({ ok: true, page, done: [{ op: 'open', label: 'tab 2: docs.example.com' }] })
  expect(o.cards[0]).toMatchObject({ site: 'docs.example.com', opens: 'https://docs.example.com' })
  expect(JSON.stringify(o.cards)).not.toContain('token')
  const sent = o.events.find((e) => e.event === 'webtab:open')!
  expect(sent.payload.url).toBe('https://docs.example.com/a?token=1')
  await o.turn.run({ op: 'observe' })
  expect(o.keys()).toEqual([sent.payload.key])
  // The first tab was never asked for yet: it still has its own card.
  const back = o.turn.run({ op: 'use', tab: 1 })
  await o.answer(true, 2)
  expect(await back).toMatchObject({ ok: true, done: [{ op: 'use', label: 'tab 1: example.com:8443' }] })
  expect(o.keys()).toEqual([sent.payload.key, 'key'])
  expect(await o.turn.run({ op: 'use', tab: 3 })).toEqual({ ok: false, code: 'invalid' })
  o.turn.dispose()
  expect(
    o.events
      .filter((e) => e.event === 'webtab:end')
      .map((e) => e.payload.key)
      .sort()
  ).toEqual([sent.payload.key, 'key'].sort())
})
it('asks once for a site it opens twice, and again for another', async () => {
  const o = opening(() => ({ ok: true, page }))
  const first = o.turn.run({ op: 'open', url: 'https://a.example.com/1' })
  await o.answer(true)
  await first
  expect((await o.turn.run({ op: 'open', url: 'https://a.example.com/2' })).ok).toBe(true)
  void o.turn.run({ op: 'open', url: 'https://b.example.com/' })
  await o.answer(true, 2)
  o.turn.dispose()
})
it('a refused new tab leaves the current one in use, and no other is opened', async () => {
  const o = opening(() => ({ ok: true, page }))
  const seen = o.turn.run({ op: 'observe' })
  await o.answer(true)
  await seen
  const opened = o.turn.run({ op: 'open', url: 'https://a.example.com/' })
  await o.answer(false, 2)
  expect(await opened).toEqual({ ok: false, code: 'denied' })
  expect(await o.turn.run({ op: 'open', url: 'https://b.example.com/' })).toEqual({ ok: false, code: 'denied' })
  expect((await o.turn.run({ op: 'observe' })).ok).toBe(true)
  expect(o.events.some((e) => e.event === 'webtab:open')).toBe(false)
  o.turn.dispose()
})
it('a tab that did not open is let go, and may be asked for again', async () => {
  const o = opening(() => ({ ok: false, code: 'access' }))
  for (const count of [1, 2]) {
    const opened = o.turn.run({ op: 'open', url: 'https://a.example.com/' })
    await o.answer(true, count)
    expect(await opened).toEqual({ ok: false, code: 'access' })
  }
  expect(o.events.filter((e) => e.event === 'webtab:end')).toHaveLength(2)
  o.turn.dispose()
})
it('takes the address of a link from the page itself', async () => {
  const o = opening((e) => (e.payload.command?.op === 'link' ? { ok: true, link: 'https://l.example.com/x' } : { ok: true, page }))
  const seen = o.turn.run({ op: 'observe' })
  await o.answer(true)
  await seen
  const opened = o.turn.run({ op: 'open', ref: 'kqz1' })
  await o.answer(true, 2)
  expect(await opened).toMatchObject({ ok: true, done: [{ op: 'open', label: 'tab 2: l.example.com' }] })
  o.turn.dispose()
})
it('refuses an address Chrome gives no access to, and an extension that opens no tabs', async () => {
  const o = opening(() => ({ ok: true, page }))
  expect(await o.turn.run({ op: 'open', url: 'http://example.com' })).toEqual({ ok: false, code: 'address' })
  o.turn.dispose()
  const old = opening(() => ({ ok: true, page }), {})
  expect(await old.turn.run({ op: 'open', url: 'https://example.com' })).toEqual({ ok: false, code: 'outdated' })
  expect(old.cards).toHaveLength(0)
  old.turn.dispose()
})
it('an unanswered upload expires without ending the use, and a lost panel ends both', async () => {
  let n = 0
  const cards = vi.fn(async (_request: TabRequest) => {})
  const held = { shown: [{ path: '/a', size: 1 }], tickets: vi.fn(() => []), close: vi.fn(async () => {}) }
  const requests = new TabRequests({
    files: { open: async () => held },
    waitMs: 300,
    newId: () => String(++n),
    now: () => 0,
    send: (_c, e) => {
      if (e.event === 'webtab:command') setImmediate(() => requests.result('connection', e.payload.id, { ok: true }))
      return true
    }
  })
  const turn = requests.create(owner, offer, cards)
  const upload = { op: 'upload' as const, ref: 'kqz1', paths: ['/a'] }
  const first = turn.run(upload)
  await vi.waitFor(() => expect(requests.answer('chat', '1', true)).toBe(true))
  expect(await first).toEqual({ ok: false, code: 'uploadExpired' })
  expect(cards.mock.calls.at(-1)?.[0]).toMatchObject({ status: 'expired', upload: held.shown })
  expect(await turn.run({ op: 'observe' })).toEqual({ ok: true })
  const calls = cards.mock.calls.length
  const second = turn.run(upload)
  await vi.waitFor(() => expect(cards.mock.calls.length).toBe(calls + 1))
  requests.dropConnection('connection')
  expect(await second).toEqual({ ok: false, code: 'ended' })
  expect(held.tickets).not.toHaveBeenCalled()
  expect(held.close).toHaveBeenCalledTimes(2)
  turn.dispose()
})
