import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { GLANCE_CAPS, type GlanceToken, type GlanceTokensView } from '@zumibot/shared/glance'
import { writeFileAtomic } from '../fsutil'

interface TokenRec extends GlanceToken {
  tokenHash: string
}

const HASH_RE = /^[0-9a-f]{64}$/
const sha256 = (s: string): Buffer => createHash('sha256').update(s).digest()
const same = (hex: string, want: Buffer): boolean => timingSafeEqual(Buffer.from(hex, 'hex'), want)
// A use rewrites the file at most this often.
const USED_WRITE_MS = 60_000

function readToken(x: unknown): TokenRec | null {
  const r = x as Partial<TokenRec> | null
  if (!r || typeof r !== 'object' || typeof r.id !== 'string' || typeof r.name !== 'string') return null
  if (typeof r.tokenHash !== 'string' || !HASH_RE.test(r.tokenHash)) return null
  return {
    id: r.id,
    name: r.name,
    tokenHash: r.tokenHash,
    addedAt: typeof r.addedAt === 'number' ? r.addedAt : 0,
    lastUsedAt: typeof r.lastUsedAt === 'number' ? r.lastUsedAt : null
  }
}

export class GlanceTokenError extends Error {
  constructor(readonly code: 'name' | 'full') {
    super(code)
  }
}

/** Widget credentials are local to this server; only SHA-256 hashes reach disk. */
export class GlanceTokens {
  private list: TokenRec[] | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private readonly now: () => number

  constructor(private readonly d: { file: string; now?: () => number; changed?(view: GlanceTokensView): void }) {
    this.now = d.now ?? Date.now
  }

  private run<T>(op: () => Promise<T>): Promise<T> {
    const next = this.queue.then(op, op)
    this.queue = next.catch(() => undefined)
    return next
  }

  flush(): Promise<void> {
    return this.queue.then(() => undefined)
  }

  private async load(): Promise<TokenRec[]> {
    if (this.list) return this.list
    let raw: string
    try {
      raw = await fs.readFile(this.d.file, 'utf8')
    } catch (e) {
      // Any other error must not lead to overwriting real tokens.
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
      return (this.list = [])
    }
    try {
      const j = JSON.parse(raw) as { v?: unknown; tokens?: unknown }
      if (j.v === 1 && Array.isArray(j.tokens)) return (this.list = j.tokens.map(readToken).filter((b): b is TokenRec => !!b))
    } catch {
      // Moved aside below.
    }
    await fs.rename(this.d.file, `${this.d.file}.bad`).catch(() => undefined)
    return (this.list = [])
  }

  // Written before it becomes the state, so a revoked token is never revoked in memory only.
  private async save(next: TokenRec[]): Promise<void> {
    await writeFileAtomic(this.d.file, JSON.stringify({ v: 1, tokens: next }, null, 2), 0o600)
    this.list = next
  }

  private viewOf(list: TokenRec[]): GlanceTokensView {
    return { available: true, tokens: list.map(({ tokenHash: _h, ...b }) => ({ ...b })) }
  }

  view(): Promise<GlanceTokensView> {
    return this.run(async () => this.viewOf(await this.load()))
  }

  create(name: string): Promise<{ token: string; id: string }> {
    return this.run(async () => {
      if (typeof name !== 'string' || !name.trim() || name.trim().length > GLANCE_CAPS.nameChars || /[\u0000-\u001f\u007f]/.test(name))
        throw new GlanceTokenError('name')
      const list = await this.load()
      if (list.length >= GLANCE_CAPS.tokens) throw new GlanceTokenError('full')
      const token = randomBytes(32).toString('base64url')
      const id = randomUUID()
      await this.save([...list, { id, name: name.trim(), tokenHash: sha256(token).toString('hex'), addedAt: this.now(), lastUsedAt: null }])
      this.d.changed?.(this.viewOf(this.list!))
      return { token, id }
    })
  }

  byToken(token: string): Promise<GlanceToken | null> {
    return this.run(async () => {
      const want = sha256(token)
      const list = await this.load()
      const hit = list.filter((b) => same(b.tokenHash, want))[0]
      if (!hit) return null
      const t = this.now()
      if (hit.lastUsedAt === null || t - hit.lastUsedAt >= USED_WRITE_MS) {
        // Best effort: a full disk must not refuse a good token.
        await this.save(list.map((b) => (b === hit ? { ...b, lastUsedAt: t } : b))).catch(() => undefined)
      }
      return { id: hit.id, name: hit.name, addedAt: hit.addedAt, lastUsedAt: t }
    })
  }

  /** Revokes at once: the token's next call is refused. */
  remove(id: string): Promise<GlanceTokensView> {
    return this.run(async () => {
      const list = await this.load()
      if (list.some((b) => b.id === id)) {
        await this.save(list.filter((b) => b.id !== id))
        this.d.changed?.(this.viewOf(this.list!))
      }
      return this.viewOf(this.list!)
    })
  }
}
