import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { archivePatch, isArchived } from '@zumibot/shared/archive'
import { autoArchivedDays, autoArchivePatch, DAY_MS, type AutoArchiveDays } from '@zumibot/shared/autoArchive'
import type { ChatMeta, ChatPr } from '@zumibot/shared/types'
import type { StoredHolds } from '../../../src/core/archive/archiveHolds'
import { AutoArchiver, FIRST_SWEEP_MS, SWEEP_MS, type AutoArchiverDeps, type LiveHolds } from '../../../src/core/archive/autoArchiver'
import { ChatStore } from '../../../src/core/store/chatStore'
import type { ArchiveChat } from '../../../src/rpc/handlers/deps'

const T0 = 1_000 * DAY_MS
const NOT_LIVE: LiveHolds = {
  running: false,
  answer: false,
  looking: false,
  process: false,
  terminal: false,
  publicLink: false,
  side: false,
  shift: false,
  guest: false
}
let dir: string
let clock: number
let store: ChatStore
let days: AutoArchiveDays
let live: Record<string, Partial<LiveHolds>>
let stored: Map<string, StoredHolds>
let log: ReturnType<typeof vi.fn<(line: string) => void>>

beforeEach(async () => {
  dir = await fs.mkdtemp(join(os.tmpdir(), 'zumibot-autoarchive-'))
  clock = T0
  let n = 0
  store = new ChatStore(
    dir,
    () => clock,
    () => `c${++n}`
  )
  days = 30
  live = {}
  stored = new Map()
  log = vi.fn<(line: string) => void>()
})
afterEach(async () => {
  vi.useRealTimers()
  await fs.rm(dir, { recursive: true, force: true })
})

/** What `archiveChat` in rpc/handlers/context.ts does to the store. */
const archive = (async (id, auto) =>
  store.patchInPlace(id, (cur) => (!cur.inFlight && auto.allow(cur) ? autoArchivePatch(cur, clock, auto.days) : null))) as (
  ...a: Parameters<ArchiveChat>
) => Promise<ChatMeta | null>

const make = (o: Partial<AutoArchiverDeps> = {}) =>
  new AutoArchiver({
    chats: store,
    days: async () => days,
    live: (id) => ({ ...NOT_LIVE, ...live[id] }),
    stored: async () => stored,
    tree: async () => 'clean',
    refreshPr: async () => {
      throw new Error('no gh')
    },
    archive: archive as ArchiveChat,
    now: () => clock,
    log,
    ...o
  })
const quietChat = async (o: Partial<ChatMeta> = {}) => {
  clock = T0
  const c = await store.create('a', '/a')
  if (Object.keys(o).length > 0) await store.patchInPlace(c.id, () => o)
  clock = T0 + 40 * DAY_MS
  return c.id
}
const archived = async (id: string) => isArchived((await store.get(id))!)
const worktree = { root: '/w', branch: 'b', source: '/s', folder: '/s', links: [] }
const pr = { number: 1, url: '', state: 'open', branch: 'b', at: 1 } as ChatPr

describe('AutoArchiver sweep', () => {
  it('archives quiet chats and rooms, keeps updatedAt and records the days', async () => {
    const id = await quietChat()
    const room = await quietChat({ group: { members: ['a', 'b'], role: '', queue: [] } as unknown as ChatMeta['group'] })
    const before = (await store.get(id))!.updatedAt
    await make().sweep()
    const got = (await store.get(id))!
    expect(isArchived(got)).toBe(true)
    expect(got.updatedAt).toBe(before)
    expect(autoArchivedDays(got)).toBe(30)
    expect(await archived(room)).toBe(true)
  })

  it('Off archives nothing and reads no facts', async () => {
    const id = await quietChat()
    days = 0
    const read = vi.fn(async () => stored)
    const a = make({ stored: read })
    await a.sweep()
    expect(await archived(id)).toBe(false)
    expect(await a.count(0)).toBe(0)
    expect(read).not.toHaveBeenCalled()
  })

  it('a chat that starts running between the read and the write stays put', async () => {
    const id = await quietChat()
    await make({
      archive: (async (cid: string, auto: { days: AutoArchiveDays; allow(c: ChatMeta): boolean }) => {
        live[cid] = { running: true }
        return archive(cid, auto)
      }) as ArchiveChat
    }).sweep()
    expect(await archived(id)).toBe(false)
  })

  it('a chat opened or held by something new while git was asked stays put', async () => {
    const opened = await quietChat({ worktree })
    const reminded = await quietChat({ worktree })
    await make({
      tree: async (m) => {
        if (m.id === opened) await store.patchInPlace(m.id, () => ({ seenAt: clock }))
        else stored = new Map([[reminded, { reminder: true }]])
        return 'clean'
      }
    }).sweep()
    expect(await archived(opened)).toBe(false)
    expect(await archived(reminded)).toBe(false)
  })

  it('a dirty worktree, a git that cannot tell and one that throws are skipped; a clean one goes', async () => {
    const dirty = await quietChat({ worktree })
    const unknown = await quietChat({ worktree })
    const throws = await quietChat({ worktree })
    const clean = await quietChat({ worktree })
    await make({
      tree: async (m) => {
        if (m.id === throws) throw new Error('git broke')
        return m.id === dirty ? 'dirty' : m.id === unknown ? 'unknown' : 'clean'
      }
    }).sweep()
    expect(await Promise.all([dirty, unknown, throws, clean].map(archived))).toEqual([false, false, false, true])
  })

  it('git is asked only about chats that pass everything else', async () => {
    const pinned = await quietChat({ worktree })
    const clean = await quietChat({ worktree })
    await quietChat()
    stored.set(pinned, { pinned: true })
    const tree = vi.fn<AutoArchiverDeps['tree']>(async () => 'clean')
    await make({ tree }).sweep()
    expect(tree.mock.calls.map(([m]) => m.id)).toEqual([clean])
  })

  it('a stored open pull request is read again: merged since lets it go, open or a failed read keeps it', async () => {
    const merged = await quietChat({ pr })
    const open = await quietChat({ pr })
    const failed = await quietChat({ pr })
    const throws = await quietChat({ pr })
    await make({
      refreshPr: async (id) => {
        if (id === throws) throw new Error('gh broke')
        const next: ChatPr = id === merged ? { ...pr, state: 'merged' } : id === failed ? { ...pr, error: 'offline' } : pr
        await store.patchInPlace(id, () => ({ pr: next }))
        return next
      }
    }).sweep()
    expect(await Promise.all([merged, open, failed, throws].map(archived))).toEqual([true, false, false, false])
  })

  it('one failing chat does not stop the rest, and its words stay out of the log', async () => {
    const bad = await quietChat()
    const good = await quietChat()
    await make({
      archive: ((id: string, auto: never) =>
        id === bad ? Promise.reject(new Error('secret title')) : archive(id, auto)) as unknown as ArchiveChat
    }).sweep()
    expect(await archived(bad)).toBe(false)
    expect(await archived(good)).toBe(true)
    expect(log).toHaveBeenCalledTimes(1)
    expect(log.mock.calls[0][0]).not.toContain('secret')
  })

  it('works one chat at a time, and stops at the cap, the quietest first', async () => {
    const ids = [await quietChat({ seenAt: T0 + 5 }), await quietChat(), await quietChat({ seenAt: T0 + 9 })]
    let active = 0
    let most = 0
    const a = make({
      perSweep: 2,
      archive: (async (id: string, auto: never) => {
        most = Math.max(most, ++active)
        const r = await archive(id, auto)
        active--
        return r
      }) as unknown as ArchiveChat
    })
    await a.sweep()
    expect(await Promise.all(ids.map(archived))).toEqual([true, true, false])
    expect(most).toBe(1)
    await a.sweep()
    expect(await archived(ids[2])).toBe(true)
  })

  it('the count matches what the sweep archives', async () => {
    const ids = [
      await quietChat(),
      await quietChat({ worktree }),
      await quietChat({ worktree }),
      await quietChat({ pr }),
      await quietChat({ held: true }),
      await quietChat({ seenAt: T0 + 39 * DAY_MS }),
      await quietChat()
    ]
    live[ids[6]] = { terminal: true }
    const a = make({ tree: async (m) => (m.id === ids[2] ? 'dirty' : 'clean') })
    expect(await a.count(30)).toBe(2)
    expect(await a.count(90)).toBe(0)
    expect(await Promise.all(ids.map(archived))).not.toContain(true)
    await a.sweep()
    expect((await Promise.all(ids.map(archived))).filter(Boolean)).toHaveLength(2)
  })

  it('unarchiving restarts the clock', async () => {
    const id = await quietChat()
    const a = make()
    await a.sweep()
    await store.patchInPlace(id, (c) => archivePatch(c, false, clock))
    await a.sweep()
    expect(await archived(id)).toBe(false)
    clock = (await store.get(id))!.unarchivedAt! + 30 * DAY_MS
    await a.sweep()
    expect(await archived(id)).toBe(true)
  })

  it('a choice changed mid-sweep ends it, and the new choice gets a sweep of its own', async () => {
    const first = await quietChat()
    const second = await quietChat({ seenAt: T0 + 1 })
    const a: AutoArchiver = make({
      archive: (async (id: string, auto: never) => {
        days = 0
        a.changed()
        return archive(id, auto)
      }) as unknown as ArchiveChat
    })
    await a.sweep()
    expect(await archived(first)).toBe(true)
    expect(await archived(second)).toBe(false)
  })
})

describe('AutoArchiver timers', () => {
  it('sweeps shortly after start, then hourly, and close() stops it', async () => {
    vi.useFakeTimers()
    const list = vi.fn(async () => [])
    const a = make({ chats: { list, get: async () => null } })
    a.start()
    await vi.advanceTimersByTimeAsync(FIRST_SWEEP_MS - 1)
    expect(list).toHaveBeenCalledTimes(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(list).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(SWEEP_MS)
    expect(list).toHaveBeenCalledTimes(2)
    await a.close()
    await vi.advanceTimersByTimeAsync(3 * SWEEP_MS)
    a.changed()
    await a.sweep()
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('a failing sweep is logged and the next one still runs', async () => {
    vi.useFakeTimers()
    const list = vi.fn(async (): Promise<ChatMeta[]> => Promise.reject(new Error('disk')))
    const a = make({ chats: { list, get: async () => null } })
    a.start()
    await vi.advanceTimersByTimeAsync(FIRST_SWEEP_MS + SWEEP_MS)
    expect(list).toHaveBeenCalledTimes(2)
    expect(log).toHaveBeenCalledTimes(2)
    await a.close()
  })

  it('close() waits for the archive under way and starts no other', async () => {
    const first = await quietChat()
    const second = await quietChat({ seenAt: T0 + 1 })
    let go = (): void => {}
    let reached = (): void => {}
    const gate = new Promise<void>((r) => (go = r))
    const underWay = new Promise<void>((r) => (reached = r))
    const a = make({
      archive: (async (id: string, auto: never) => {
        const got = await archive(id, auto)
        reached()
        await gate
        return got
      }) as unknown as ArchiveChat
    })
    const swept = a.sweep()
    await underWay
    let closed = false
    const done = a.close().then(() => (closed = true))
    await new Promise((r) => setTimeout(r, 5))
    expect(closed).toBe(false)
    go()
    await done
    await swept
    expect(await archived(first)).toBe(true)
    expect(await archived(second)).toBe(false)
  })
})
