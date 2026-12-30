import WebSocket from 'ws'
import { it, expect } from 'vitest'
import { CLOSE_SIGNED_OUT } from '@zumibot/shared/rpc'
import { startRig, allowGate } from './helpers'
import { createGlanceHandler } from '../../src/http/glance'
import { createLimiter } from '../../src/auth/rateLimit'
it('serves only a bearer snapshot before the session gate', async () => {
  const token = 'a'.repeat(43)
  let revoked = false
  const glance = createGlanceHandler({
    store: { byToken: async (t: string) => (t === token && !revoked ? { id: 'one' } : null) },
    snapshot: async () => ({ v: 1, running: 2, waiting: 3, spentToday: 1.2, currency: 'USD', at: 1 }),
    limiter: createLimiter({ now: Date.now }),
    now: Date.now
  })
  const r = await startRig({ gate: allowGate(false), glance })
  try {
    const get = (path = '/api/glance', headers: Record<string, string> = {}) => fetch(r.base + path, { headers, redirect: 'manual' })
    expect((await get()).status).toBe(401)
    expect((await get('/api/glance', { Authorization: 'Bearer ' + 'b'.repeat(43) })).status).toBe(401)
    expect((await get('/api/glance?token=' + token, { Cookie: 'session=yes' })).status).toBe(401)
    expect((await get('/api/glance', { Authorization: 'Bearer ' + token, Origin: 'https://example.com' })).status).toBe(403)
    const res = await get('/api/glance', { Authorization: 'Bearer ' + token })
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.has('access-control-allow-origin')).toBe(false)
    expect(Object.keys(await res.json()).sort()).toEqual(['at', 'currency', 'running', 'spentToday', 'v', 'waiting'])
    for (const path of ['/', '/api/attachments/stage', '/api/webpick/open'])
      expect((await get(path, { Authorization: 'Bearer ' + token })).status).not.toBe(200)
    // The socket finishes its handshake so a browser can read why, then closes before any message is served.
    const closed = await new Promise<number>((resolve) => {
      const ws = new WebSocket(r.base.replace('http:', 'ws:') + '/ws', { headers: { Authorization: 'Bearer ' + token } })
      ws.on('open', () => ws.send(JSON.stringify({ id: 1, method: 'chats:list', args: [] })))
      ws.on('message', () => resolve(-1))
      ws.on('close', (code) => resolve(code))
    })
    expect(closed).toBe(CLOSE_SIGNED_OUT)
    revoked = true
    expect((await get('/api/glance', { Authorization: 'Bearer ' + token })).status).toBe(401)
  } finally {
    await r.close()
  }
})

it('enforces auth order, separate failure limiting, per-token rate and safe failures without sockets', async () => {
  let at = 1
  let reads = 0
  let fail = false
  const token = 'a'.repeat(43)
  const limiter = createLimiter({ now: () => at })
  const handler = createGlanceHandler({
    store: { byToken: async (t) => (t === token ? { id: 'one' } : null) },
    limiter,
    now: () => at,
    snapshot: async () => {
      reads++
      if (fail) throw Error(token)
      return { v: 1, running: 0, waiting: 0, spentToday: 0, currency: 'USD', at }
    }
  })
  const call = async (headers: Record<string, string> = {}, method = 'GET') => {
    const out = { status: 0, body: '', headers: {} as Record<string, unknown> }
    const res = {
      setHeader: (k: string, v: unknown) => {
        out.headers[k.toLowerCase()] = v
      },
      writeHead: (status: number, h: Record<string, unknown>) => {
        out.status = status
        Object.assign(out.headers, h)
      },
      end: (body: string) => {
        out.body = body
      }
    }
    await handler({ method, headers, socket: { remoteAddress: '127.0.0.1' } } as never, res as never)
    return out
  }
  expect((await call({ origin: 'null' })).status).toBe(403)
  expect((await call({}, 'POST')).status).toBe(405)
  expect((await call({ cookie: 'session=yes' })).status).toBe(401)
  expect(limiter.size()).toBe(0)
  expect((await call({ authorization: 'Bearer ' + 'b'.repeat(43) })).status).toBe(401)
  expect(limiter.size()).toBe(1)
  for (let i = 0; i < 30; i++) expect((await call({ authorization: 'Bearer ' + token })).status).toBe(200)
  expect(reads).toBe(30)
  const capped = await call({ authorization: 'Bearer ' + token })
  expect(capped.status).toBe(429)
  expect(capped.headers['retry-after']).toBe('60')
  at += 60001
  fail = true
  const broken = await call({ authorization: 'Bearer ' + token })
  expect(broken.status).toBe(503)
  expect(broken.body).not.toContain(token)
})
