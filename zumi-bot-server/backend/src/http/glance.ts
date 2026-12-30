import type { IncomingMessage, ServerResponse } from 'node:http'
import { GLANCE_CAPS, type GlanceSnapshot } from '@zumibot/shared/glance'
import type { Limiter } from '../auth/rateLimit'
import { clientIp } from '../auth/guard'
import { sendJson } from './headers'

export function createGlanceHandler(d: {
  store: { byToken(token: string): Promise<{ id: string } | null> }
  snapshot(): Promise<GlanceSnapshot>
  limiter: Limiter
  now(): number
}) {
  const calls = new Map<string, number[]>()
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store')
    if (req.headers.origin !== undefined) return sendJson(res, 403, { error: 'Bad origin' })
    if (req.method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed' })
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? '')?.[1]
    if (!token) return sendJson(res, 401, { error: 'Unauthorized' })
    const ip = clientIp(req)
    const limit = d.limiter.check(ip)
    const tooMany = (ms: number) => {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil(ms / 1000))))
      sendJson(res, 429, { error: 'Too many requests' })
    }
    if (!limit.allowed) return tooMany(limit.retryAfterMs)
    try {
      const rec = await d.store.byToken(token)
      if (!rec) {
        d.limiter.fail(ip)
        return sendJson(res, 401, { error: 'Unauthorized' })
      }
      const now = d.now()
      for (const [id, times] of calls) if (!times.some((t) => now - t < 60_000)) calls.delete(id)
      const times = (calls.get(rec.id) ?? []).filter((t) => now - t < 60_000)
      if (times.length >= GLANCE_CAPS.callsPerMinute) return tooMany(60_000 - (now - times[0]))
      times.push(now)
      calls.set(rec.id, times)
      const { v, running, waiting, spentToday, currency, at } = await d.snapshot()
      sendJson(res, 200, { v, running, waiting, spentToday, currency, at })
    } catch {
      sendJson(res, 503, { error: 'Glance unavailable' })
    }
  }
}
