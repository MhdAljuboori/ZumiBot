import { describe, expect, it } from 'vitest'
import { archivePatch, isArchived } from '@zumibot/shared/archive'
import {
  AUTO_ARCHIVE_DAYS,
  autoArchivedDays,
  autoArchiveDaysOf,
  autoArchiveDecision,
  autoArchiveLabel,
  autoArchivePatch,
  needsAutoArchiveConfirm,
  NO_HOLDS,
  quietSince,
  type AutoArchiveDays,
  type AutoArchiveFacts,
  type AutoArchiveSkip
} from '@zumibot/shared/autoArchive'
import type { ChatMeta } from '@zumibot/shared/types'

const DAY = 86_400_000
const NOW = 1_000 * DAY
const OLD = NOW - 40 * DAY

const chat = (o: Partial<ChatMeta> = {}): ChatMeta => ({
  id: 'c1',
  agentName: 'a',
  sessionId: null,
  cwd: '/a',
  title: 'T',
  createdAt: OLD,
  updatedAt: OLD,
  inFlight: false,
  ...o
})
const room = (g: Partial<NonNullable<ChatMeta['group']>> = {}): ChatMeta =>
  chat({
    agentName: '',
    group: { members: ['a', 'b'], role: '', sessions: {}, seen: {}, active: [], queue: [], ...g } as ChatMeta['group']
  })
const decide = (c: ChatMeta, f: Partial<AutoArchiveFacts> = {}, days: AutoArchiveDays = 30, now = NOW) =>
  autoArchiveDecision(c, { ...NO_HOLDS, ...f }, now, days)

describe('autoArchiveDecision', () => {
  it('archives a quiet single chat and a quiet room', () => {
    expect(decide(chat())).toBe('archive')
    expect(decide(room())).toBe('archive')
  })

  it('Off archives nothing', () => expect(decide(chat(), {}, 0)).toBe('off'))
  it('an archived chat is left alone', () => expect(decide(chat({ archivedAt: OLD }))).toBe('archived'))

  const byMeta: [string, Partial<ChatMeta>, AutoArchiveSkip][] = [
    ['running', { inFlight: true }, 'running'],
    ['compacting', { compacting: true }, 'running'],
    ['pausing', { pause: 'pausing' }, 'paused'],
    ['paused', { pause: 'paused' }, 'paused'],
    ['paused by a spend cap', { pauseCap: {} as ChatMeta['pauseCap'] }, 'paused'],
    ['held', { held: true }, 'paused'],
    ['a queued message', { tasks: [{ id: 't' }] as ChatMeta['tasks'] }, 'queued'],
    ['a steering message', { steering: [{ id: 't' }] as ChatMeta['steering'] }, 'queued'],
    ['a /later message', { later: [{ id: 'l' }] as unknown as ChatMeta['later'] }, 'queued'],
    ['a usage-limit resume', { resume: {} as ChatMeta['resume'] }, 'queued'],
    ['an unread reply', { replyAt: OLD, seenAt: OLD - 1 }, 'unread'],
    ['Mark unread', { seenAt: OLD, mark: { at: OLD + 1, from: 0 } }, 'unread'],
    ['a working goal', { goal: { status: 'working' } as ChatMeta['goal'] }, 'loop'],
    ['a running check', { checkState: { status: 'running' } as ChatMeta['checkState'] }, 'loop'],
    ['a failing check the agent still works on', { checkState: { status: 'failing' } as ChatMeta['checkState'] }, 'loop'],
    ['an open pull request', { pr: { state: 'open' } as ChatMeta['pr'] }, 'openPr'],
    ["a website visitor's chat", { embed: { embedId: 'e', visitorId: 'v' } }, 'visitor'],
    ["a guest's chat", { invite: 'i' }, 'visitor'],
    ['the current chat of a channel', { channel: {} as ChatMeta['channel'] }, 'channel'],
    ['a chat moving to another server', { teleport: { state: 'moving' } as ChatMeta['teleport'] }, 'away'],
    ['a chat living on another server', { teleport: { state: 'away' } as ChatMeta['teleport'] }, 'away']
  ]
  it.each(byMeta)('skips: %s', (_name, o, why) => expect(decide(chat(o))).toBe(why))

  it('skips a paused room and one with speakers queued', () => {
    expect(decide(room({ paused: {} as never }))).toBe('paused')
    expect(decide(room({ queue: ['a'] as never }))).toBe('queued')
  })

  const byFact: (keyof Omit<AutoArchiveFacts, 'tree'>)[] = [
    'running',
    'answer',
    'looking',
    'process',
    'terminal',
    'publicLink',
    'side',
    'shift',
    'pinned',
    'card',
    'proof',
    'autopilot',
    'workflow',
    'routine',
    'reports',
    'reminder',
    'guest'
  ]
  it.each(byFact)('skips on the fact: %s', (k) => expect(decide(chat(), { [k]: true })).toBe(k === 'guest' ? 'visitor' : k))
  it('the list above names every fact', () => expect([...byFact, 'tree'].sort()).toEqual(Object.keys(NO_HOLDS).sort()))

  it('settled states do not hold a chat', () => {
    for (const o of [
      { goal: { status: 'reached' } as ChatMeta['goal'] },
      { checkState: { status: 'passed' } as ChatMeta['checkState'] },
      { checkState: { status: 'gaveUp' } as ChatMeta['checkState'] },
      { pr: { state: 'merged' } as ChatMeta['pr'] },
      { replyAt: OLD, seenAt: OLD },
      { teleport: { state: 'home' } as unknown as ChatMeta['teleport'] }
    ])
      expect(decide(chat(o))).toBe('archive')
  })

  it('uncommitted changes in its own worktree, or git that cannot tell, keep it', () => {
    const wt = { root: '/w', branch: 'b', source: '/s', folder: '/s', links: [] }
    expect(decide(chat({ worktree: wt }), { tree: 'dirty' })).toBe('dirty')
    expect(decide(chat({ worktree: wt }), { tree: 'unknown' })).toBe('gitUnknown')
    expect(decide(chat({ worktree: wt }), { tree: 'clean' })).toBe('archive')
    // No worktree of its own, or its folder already gone: nothing git could say matters.
    expect(decide(chat(), { tree: 'unknown' })).toBe('archive')
    expect(decide(chat({ worktree: { ...wt, removed: true } }), { tree: 'unknown' })).toBe('archive')
  })

  it('the boundary is exact', () => {
    const at = chat({ updatedAt: NOW - 30 * DAY })
    expect(decide(at)).toBe('archive')
    expect(decide(at, {}, 30, NOW - 1)).toBe('notQuiet')
  })

  it('a reply, an open and an unarchive each restart the clock', () => {
    const t = NOW - DAY
    expect(decide(chat({ replyAt: t, seenAt: t }))).toBe('notQuiet')
    expect(decide(chat({ seenAt: t }))).toBe('notQuiet')
    expect(decide(chat({ archivedAt: t - 1, unarchivedAt: t }))).toBe('notQuiet')
    expect(quietSince(chat({ replyAt: 1, seenAt: t, unarchivedAt: 2 }))).toBe(t)
  })
})

describe('the auto-archive mark', () => {
  it('shows the days that applied then, on that archive only', () => {
    const auto = { ...chat(), ...autoArchivePatch(chat(), NOW, 30) }
    expect(isArchived(auto)).toBe(true)
    expect(auto.updatedAt).toBe(OLD)
    expect(autoArchivedDays(auto)).toBe(30)
    expect(autoArchiveLabel(30)).toBe('Archived automatically after 30 quiet days')
    const back = { ...auto, ...archivePatch(auto, false, NOW + 5) }
    expect(autoArchivedDays(back)).toBeNull()
    const byHand = { ...back, ...archivePatch(back, true, NOW + 5) }
    expect(isArchived(byHand)).toBe(true)
    expect(autoArchivedDays(byHand)).toBeNull()
  })
  it('a manual archive never has it', () => expect(autoArchivedDays({ ...chat(), ...archivePatch(chat(), true, NOW) })).toBeNull())
  it('stands past an unarchive from a faster clock', () => {
    const c = chat({ unarchivedAt: NOW + 9 })
    const p = { ...c, ...autoArchivePatch(c, NOW, 7) }
    expect(isArchived(p)).toBe(true)
    expect(autoArchivedDays(p)).toBe(7)
  })
})

describe('the setting', () => {
  it('reads only the offered days, else Off', () => {
    expect(AUTO_ARCHIVE_DAYS).toEqual([0, 7, 14, 30, 90])
    for (const d of AUTO_ARCHIVE_DAYS) expect(autoArchiveDaysOf(d)).toBe(d)
    for (const d of [undefined, null, '30', 1, -7, NaN]) expect(autoArchiveDaysOf(d)).toBe(0)
  })
  it('asks first when turned on or made shorter', () => {
    expect(needsAutoArchiveConfirm(0, 90)).toBe(true)
    expect(needsAutoArchiveConfirm(30, 7)).toBe(true)
    expect(needsAutoArchiveConfirm(7, 30)).toBe(false)
    expect(needsAutoArchiveConfirm(30, 0)).toBe(false)
    expect(needsAutoArchiveConfirm(30, 30)).toBe(false)
  })
})
