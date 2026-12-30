import { GLANCE_CAPS } from '@zumibot/shared/glance'
import { GlanceTokenError } from '../../core/glance/glanceTokens'
import { strMax } from '../args'
import type { AreaHandlers, HandlerDeps } from './deps'

// Fixed sentences: a store failure can name a path.
const TEXT = {
  unavailable: 'Phone widgets are not available on this server',
  name: `Give the token a name of up to ${GLANCE_CAPS.nameChars} characters.`,
  full: `At most ${GLANCE_CAPS.tokens} widget tokens can exist. Revoke one first.`,
  other: 'Something went wrong; try again.'
}

/** The glance:* RPC methods: the /glance page, and Settings › Phone widget. */
export function createGlanceHandlers(d: Pick<HandlerDeps, 'glance'>): AreaHandlers {
  const store = () => {
    if (!d.glance?.store) throw new Error(TEXT.unavailable)
    return d.glance.store
  }
  return {
    'glance:get': async () => {
      if (!d.glance) throw new Error(TEXT.unavailable)
      try {
        return await d.glance.service.snapshot()
      } catch {
        throw new Error(TEXT.other)
      }
    },
    'glance:tokens': async () => (d.glance?.store ? d.glance.store.view() : { available: false, tokens: [] }),
    'glance:createToken': async (name) => {
      const s = store()
      const wanted = strMax(name, 'name', GLANCE_CAPS.nameChars)
      try {
        const { token } = await s.create(wanted)
        return { token, view: await s.view() }
      } catch (e) {
        throw new Error(e instanceof GlanceTokenError ? TEXT[e.code] : TEXT.other)
      }
    },
    'glance:removeToken': (id) => store().remove(strMax(id, 'id', 64))
  }
}
