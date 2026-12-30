import {
  AUTO_ARCHIVE_PER_SWEEP,
  autoArchiveDecision,
  NO_HOLDS,
  quietSince,
  type AutoArchiveDays,
  type AutoArchiveFacts
} from '@zumibot/shared/autoArchive'
import type { ChatMeta, ChatPr } from '@zumibot/shared/types'
import type { ArchiveChat } from '../../rpc/handlers/deps'
import type { ChatStore } from '../store/chatStore'
import type { StoredHold, StoredHolds } from './archiveHolds'

/** After the start's recovery has had its turn: a resumed chat must look running by then. */
export const FIRST_SWEEP_MS = 60_000
export const SWEEP_MS = 60 * 60_000
// A count may ask git and gh about many chats while the user waits for it.
const COUNT_AT_ONCE = 4

/** What the running server knows of a chat, answered at once so it can be asked again inside the store's queued step. */
export type LiveHolds = Omit<AutoArchiveFacts, StoredHold | 'tree'>

export interface AutoArchiverDeps {
  chats: Pick<ChatStore, 'list' | 'get'>
  days(): Promise<AutoArchiveDays>
  live(chatId: string): LiveHolds
  /** Read from the stores, so only asked before the write. */
  stored(): Promise<ReadonlyMap<string, StoredHolds>>
  /** The chat's own worktree. */
  tree(meta: ChatMeta): Promise<AutoArchiveFacts['tree']>
  /** Reads the chat's pull request from GitHub and stores it: the watcher gives up on a quiet one, so "open" may be old. */
  refreshPr(chatId: string): Promise<ChatPr>
  archive: ArchiveChat
  now(): number
  /** No chat title, text or path: error codes only. */
  log(line: string): void
  perSweep?: number
}

const codeOf = (e: unknown): string => (e as NodeJS.ErrnoException | undefined)?.code ?? 'error'

/** Moves chats quiet for the chosen time to Archived, through the one archive path (docs/architecture/unread-and-archive.md). */
export class AutoArchiver {
  private timer: ReturnType<typeof setTimeout> | null = null
  private sweeping: Promise<void> | null = null
  private archiving: Promise<unknown> | null = null
  private again = false
  private closed = false

  constructor(private readonly d: AutoArchiverDeps) {}

  /** Shortly after the start, then every hour. */
  start(): void {
    if (this.closed || this.timer) return
    const tick = (ms: number): void => {
      this.timer = setTimeout(() => {
        void this.sweep().finally(() => {
          if (!this.closed) tick(SWEEP_MS)
        })
      }, ms)
      this.timer.unref()
    }
    tick(FIRST_SWEEP_MS)
  }

  /** The choice changed: sweep now, or right after the sweep under way (which stops at its next chat). */
  changed(): void {
    if (this.sweeping) this.again = true
    else void this.sweep()
  }

  /** One sweep at a time. Never rejects. */
  sweep(): Promise<void> {
    this.sweeping ??= (async () => {
      do {
        this.again = false
        await this.run().catch((e: unknown) => this.d.log(`auto-archive: sweep failed: ${codeOf(e)}`))
      } while (this.again && !this.closed)
    })().finally(() => {
      this.sweeping = null
    })
    return this.sweeping
  }

  /** How many chats this choice would archive now. */
  async count(days: AutoArchiveDays): Promise<number> {
    if (days === 0) return 0
    const left = await this.candidates(days)
    let n = 0
    const work = async (): Promise<void> => {
      for (let c = left.shift(); c && !this.closed; c = left.shift()) {
        if (await this.judge(c, days).catch(() => null)) n++
      }
    }
    await Promise.all(Array.from({ length: COUNT_AT_ONCE }, work))
    return n
  }

  /** No new archive starts; resolves once the one under way is written. A git or gh read under way is not waited for. */
  async close(): Promise<void> {
    this.closed = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    await this.archiving?.catch(() => undefined)
  }

  private async run(): Promise<void> {
    if (this.closed) return
    const days = await this.d.days()
    if (days === 0) return
    let left = this.d.perSweep ?? AUTO_ARCHIVE_PER_SWEEP
    for (const c of await this.candidates(days)) {
      if (left === 0 || this.closed || (await this.d.days()) !== days) return
      try {
        const judged = await this.judge(c, days)
        if (!judged || this.closed) continue
        this.archiving = this.d.archive(c.id, { days, allow: (cur) => !this.closed && this.lets(cur, judged, days) })
        if (await this.archiving) left--
      } catch (e) {
        this.d.log(`auto-archive: one chat failed: ${codeOf(e)}`)
      } finally {
        this.archiving = null
      }
    }
  }

  private lets(c: ChatMeta, known: Partial<AutoArchiveFacts>, days: AutoArchiveDays): boolean {
    return this.decide(c, known, days) === 'archive'
  }

  private decide(c: ChatMeta, known: Partial<AutoArchiveFacts>, days: AutoArchiveDays): ReturnType<typeof autoArchiveDecision> {
    return autoArchiveDecision(c, { ...NO_HOLDS, ...known, ...this.d.live(c.id) }, this.d.now(), days)
  }

  /** The chats only GitHub or git could still hold, the quietest first. */
  private async candidates(days: AutoArchiveDays): Promise<ChatMeta[]> {
    const [chats, stored] = await Promise.all([this.d.chats.list(), this.d.stored()])
    return chats
      .filter((c) => ['archive', 'openPr'].includes(this.decide(c, stored.get(c.id) ?? {}, days)))
      .sort((a, b) => quietSince(a) - quietSince(b))
  }

  /** The slow checks, last: GitHub, git, then the chat and the stores once more, since those took a while. Null: it stays. */
  private async judge(c: ChatMeta, days: AutoArchiveDays): Promise<Partial<AutoArchiveFacts> | null> {
    if (c.pr?.state === 'open') {
      const pr = await this.d.refreshPr(c.id).catch(() => null)
      if (!pr || pr.error !== undefined || pr.state === 'open') return null
    }
    const tree = c.worktree && !c.worktree.removed ? await this.d.tree(c).catch(() => 'unknown' as const) : 'clean'
    if (tree !== 'clean') return null
    const [cur, stored] = await Promise.all([this.d.chats.get(c.id), this.d.stored()])
    const known = { ...stored.get(c.id), tree }
    return cur && this.lets(cur, known, days) ? known : null
  }
}
