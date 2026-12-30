import { randomBytes } from 'node:crypto'
import { constants, promises as fs, type Stats } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { TAB_UPLOAD_BYTES, isTabTicket, type TabFailure, type TabFile } from '@zumibot/shared/webTab'
import { mediaTypeOf } from '@zumibot/shared/media'

interface Held {
  path: string
  handle: fs.FileHandle
  stat: Stats
}
export interface HeldFiles {
  /** What the card shows: the real path, so a link cannot pass for the file it points to. */
  shown: { path: string; size: number }[]
  /** One ticket a file, each good for one download until `close`. Only made once the user allowed it. */
  tickets(): TabFile[]
  close(): Promise<void>
}

// Pages look at the type (a video field refuses what is not video/*). Anything else goes without one, as an unknown file does.
const TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.heic': 'image/heic',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.html': 'text/html',
  '.json': 'application/json',
  '.zip': 'application/zip',
  '.srt': 'application/x-subrip',
  '.vtt': 'text/vtt',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
}
const typeOf = (path: string): string => mediaTypeOf(basename(path))?.mime ?? TYPES[extname(path).toLowerCase()] ?? ''
const same = (a: Stats, b: Stats): boolean => a.size === b.size && a.mtimeMs === b.mtimeMs

/** A hard link has a path of its own, so the private files are compared by what they are as well. */
export async function isHiddenFile(stat: Stats, hidden: string[]): Promise<boolean> {
  if (stat.nlink < 2) return false
  for (const h of hidden) {
    const names = await fs.readdir(h).then(
      (all) => all.map((n) => join(h, n)),
      () => [h]
    )
    for (const n of names) {
      const s = await fs.stat(n).catch(() => null)
      if (s && s.ino === stat.ino && s.dev === stat.dev) return true
    }
  }
  return false
}

/** The files an agent wants to put into the user's tab (docs/architecture/chrome-extension.md). */
export class TabFiles {
  private readonly tickets = new Map<string, Held>()
  /** `hidden`: the files and folders no agent may read, whatever the user would answer. */
  constructor(private readonly hidden: string[]) {}

  async open(paths: string[]): Promise<HeldFiles | { code: TabFailure }> {
    const held: Held[] = []
    const mine: string[] = []
    const close = async (): Promise<void> => {
      for (const t of mine) this.tickets.delete(t)
      await Promise.all(held.map((h) => h.handle.close().catch(() => undefined)))
    }
    const refuse = async (code: TabFailure): Promise<{ code: TabFailure }> => {
      await close()
      return { code }
    }
    try {
      for (const given of paths) {
        const path = /^~[\\/]/.test(given) ? join(homedir(), given.slice(2)) : given
        if (!isAbsolute(path)) return await refuse('badFile')
        const real = await fs.realpath(path)
        if (await this.isHidden(real)) return await refuse('privateFile')
        // NONBLOCK: opening a pipe would wait for its writer. NOFOLLOW: the path was resolved a moment ago.
        const handle = await fs.open(real, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
        const stat = await handle.stat()
        held.push({ path: real, handle, stat })
        if (!stat.isFile()) return await refuse('badFile')
        // A folder on the way may have been swapped for a link since.
        if ((await fs.realpath(real)) !== real) return await refuse('badFile')
        const now = await fs.stat(real)
        if (now.ino !== stat.ino || now.dev !== stat.dev) return await refuse('badFile')
        if (await isHiddenFile(stat, this.hidden)) return await refuse('privateFile')
        if (held.reduce((n, h) => n + h.stat.size, 0) > TAB_UPLOAD_BYTES) return await refuse('bigFile')
      }
    } catch {
      return refuse('badFile')
    }
    return {
      shown: held.map((h) => ({ path: h.path, size: h.stat.size })),
      tickets: () =>
        held.map((h) => {
          const ticket = randomBytes(32).toString('base64url')
          mine.push(ticket)
          this.tickets.set(ticket, h)
          return { name: basename(h.path), mime: typeOf(h.path), size: h.stat.size, ticket }
        }),
      close
    }
  }

  /** Sends the file a ticket stands for. False when there is none, or it is no longer what the user was shown. */
  async serve(ticket: unknown, res: ServerResponse): Promise<boolean> {
    const h = isTabTicket(ticket) ? this.tickets.get(ticket) : undefined
    if (!h) return false
    this.tickets.delete(ticket as string)
    const { size } = h.stat
    if (!same(h.stat, await h.handle.stat().catch(() => ({ size: -1 }) as Stats))) return false
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': size, 'Cache-Control': 'no-store' })
    if (size === 0) res.end()
    // The panel closed, or the use of the tab ended: the half that arrived is dropped there.
    else await pipeline(h.handle.createReadStream({ start: 0, end: size - 1, autoClose: false }), res).catch(() => res.destroy())
    return true
  }

  private async isHidden(real: string): Promise<boolean> {
    // Folded where the disk ignores letter case, so another spelling is no way in.
    const fold = (p: string): string => (process.platform === 'linux' ? p : p.toLowerCase())
    for (const h of this.hidden) {
      const rel = relative(fold(await fs.realpath(h).catch(() => resolve(h))), fold(real))
      if (rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))) return true
    }
    return false
  }
}
