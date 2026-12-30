/** Auto-archive (docs/architecture/unread-and-archive.md): chats quiet for a set time move to Archived. Pure rules, shared by the count, the sweep and the UI. */
import { archivePatch, isArchived } from './archive'
import { isLocked } from './teleport'
import type { ChatMeta } from './types'
import { isUnread } from './unread'

export const DAY_MS = 86_400_000
/** The offered times; 0 = Off. */
export const AUTO_ARCHIVE_DAYS = [0, 7, 14, 30, 90] as const
export type AutoArchiveDays = (typeof AUTO_ARCHIVE_DAYS)[number]
/** One sweep archives at most this many; the rest go at the next one. */
export const AUTO_ARCHIVE_PER_SWEEP = 50

export const isAutoArchiveDays = (v: unknown): v is AutoArchiveDays => (AUTO_ARCHIVE_DAYS as readonly unknown[]).includes(v)
/** A stored value; anything not offered reads as Off, so a bad file never archives. */
export const autoArchiveDaysOf = (v: unknown): AutoArchiveDays => (isAutoArchiveDays(v) ? v : 0)

/** Turned on, or made shorter: more chats go than the user agreed to before. */
export const needsAutoArchiveConfirm = (from: AutoArchiveDays, to: AutoArchiveDays): boolean => to !== 0 && (from === 0 || to < from)

/** What the server knows of a chat beyond its meta. True holds the chat. */
export interface AutoArchiveFacts {
  running: boolean
  answer: boolean // an approval, question or plan card waits
  looking: boolean // open on someone's screen now
  process: boolean
  terminal: boolean
  publicLink: boolean
  side: boolean // a /btw question is being answered
  shift: boolean // in a Night Shift that has not reported yet
  pinned: boolean
  card: boolean // an unfinished card's chat, or one of its attempts
  proof: boolean // a finished card's clip is being recorded in it
  autopilot: boolean
  workflow: boolean // an unfinished run uses it, or a workflow's step posts into it or copies it
  routine: boolean // a routine runs in it
  reports: boolean // a watch or remembered thread reports to it
  reminder: boolean
  guest: boolean // shared with a guest by a live invite
  tree: 'clean' | 'dirty' | 'unknown' // its own worktree; only read when it has one
}

export const NO_HOLDS: Readonly<AutoArchiveFacts> = {
  running: false,
  answer: false,
  looking: false,
  process: false,
  terminal: false,
  publicLink: false,
  side: false,
  shift: false,
  pinned: false,
  card: false,
  proof: false,
  autopilot: false,
  workflow: false,
  routine: false,
  reports: false,
  reminder: false,
  guest: false,
  tree: 'clean'
}

export type AutoArchiveSkip =
  | 'off'
  | 'archived'
  | 'notQuiet'
  | 'paused'
  | 'queued'
  | 'unread'
  | 'loop'
  | 'openPr'
  | 'visitor'
  | 'channel'
  | 'away'
  | 'dirty'
  | 'gitUnknown'
  | Exclude<keyof AutoArchiveFacts, 'tree' | 'guest'>

/** The chat has been quiet since the latest of these: its last change, reply, open and unarchive. */
export const quietSince = (c: Pick<ChatMeta, 'updatedAt' | 'replyAt' | 'seenAt' | 'unarchivedAt'>): number =>
  Math.max(c.updatedAt, c.replyAt ?? 0, c.seenAt ?? 0, c.unarchivedAt ?? 0)

const HELD_BY = [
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
  'reminder'
] as const satisfies readonly (keyof AutoArchiveFacts)[]

/** Archive the chat now, or the first reason not to. The worktree is judged last, so git is asked only about chats all else lets go. */
export function autoArchiveDecision(c: ChatMeta, f: AutoArchiveFacts, now: number, days: AutoArchiveDays): 'archive' | AutoArchiveSkip {
  if (days === 0) return 'off'
  if (isArchived(c)) return 'archived'
  if (now - quietSince(c) < days * DAY_MS) return 'notQuiet'
  if (c.inFlight || c.compacting || f.running) return 'running'
  if (c.pause || c.pauseCap || c.held || c.group?.paused) return 'paused'
  if (c.tasks?.length || c.steering?.length || c.later?.length || c.resume || c.group?.queue.length) return 'queued'
  if (isUnread(c)) return 'unread'
  if (c.goal?.status === 'working' || c.checkState?.status === 'running' || c.checkState?.status === 'failing') return 'loop'
  if (c.embed || c.invite || f.guest) return 'visitor'
  if (c.channel) return 'channel'
  if (isLocked(c)) return 'away'
  for (const k of HELD_BY) if (f[k]) return k
  if (c.pr?.state === 'open') return 'openPr'
  if (c.worktree && !c.worktree.removed && f.tree !== 'clean') return f.tree === 'dirty' ? 'dirty' : 'gitUnknown'
  return 'archive'
}

/** The archive times plus the mark that this archive was automatic. */
export function autoArchivePatch(
  c: Pick<ChatMeta, 'archivedAt' | 'unarchivedAt'>,
  now: number,
  days: number
): Pick<ChatMeta, 'archivedAt' | 'unarchivedAt' | 'autoArchived'> {
  const p = archivePatch(c, true, now)
  return p.archivedAt === undefined ? p : { ...p, autoArchived: { at: p.archivedAt, days } }
}

/** The quiet days that archived the chat, or null. The mark names its archive by time, so one by hand later never shows it. */
export const autoArchivedDays = (c: Pick<ChatMeta, 'archivedAt' | 'unarchivedAt' | 'autoArchived'>): number | null =>
  isArchived(c) && c.autoArchived !== undefined && c.autoArchived.at === c.archivedAt ? c.autoArchived.days : null

export const autoArchiveLabel = (days: number): string => `Archived automatically after ${days} quiet days`
