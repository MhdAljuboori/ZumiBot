import { join } from 'node:path'
import { GlanceService, type GlanceDeps } from '../core/glance/glanceService'
import { GlanceTokens } from '../core/glance/glanceTokens'
import { createGlanceHandler } from '../http/glance'
import { createLimiter } from '../auth/rateLimit'
import type { WiringContext } from './context'

/** The Glance numbers for the page, the push badge and the widget, and the widget's tokens and endpoint (not in Local mode). */
export function wireGlance(
  ctx: Pick<WiringContext, 'config' | 'dataDir' | 'broadcast' | 'now'>,
  needs: Omit<GlanceDeps, 'changed' | 'log' | 'now'>
) {
  const service = new GlanceService({
    ...needs,
    now: ctx.now,
    changed: (payload) => ctx.broadcast({ event: 'glance:changed', payload }),
    log: (line) => console.error(line)
  })
  const store =
    ctx.config.mode === 'vps'
      ? new GlanceTokens({
          file: join(ctx.dataDir, 'glance-tokens.json'),
          now: ctx.now,
          changed: (payload) => ctx.broadcast({ event: 'glance:tokens', payload })
        })
      : null
  return {
    service,
    store,
    http: store
      ? createGlanceHandler({ store, snapshot: () => service.snapshot(), limiter: createLimiter({ now: ctx.now }), now: ctx.now })
      : undefined
  }
}
