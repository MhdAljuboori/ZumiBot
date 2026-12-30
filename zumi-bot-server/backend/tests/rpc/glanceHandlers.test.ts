import { it, expect } from 'vitest'
import { createGlanceHandlers } from '../../src/rpc/handlers/glanceHandlers'
import { GlanceTokens } from '../../src/core/glance/glanceTokens'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
it('matches the shared token response and Local availability', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'glance-rpc-'))
  try {
    const service = { snapshot: async () => ({ v: 1 as const, running: 0, waiting: 0, spentToday: 0, currency: 'USD' as const, at: 1 }) }
    const h = createGlanceHandlers({ glance: { service, store: new GlanceTokens({ file: join(dir, 'tokens.json') }) } })
    const made = (await h['glance:createToken']('Phone')) as { token: string; view: { tokens: { id: string }[] } }
    expect(made.token).toHaveLength(43)
    expect(made.view.tokens).toHaveLength(1)
    expect(await h['glance:removeToken'](made.view.tokens[0].id)).toMatchObject({ tokens: [] })
    const local = createGlanceHandlers({ glance: { service, store: null } })
    expect(await local['glance:tokens']()).toEqual({ available: false, tokens: [] })
    await expect(local['glance:createToken']('Phone')).rejects.toThrow()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
