import { useEffect, useState } from 'react'
import type { ZumiBotApi } from '@zumibot/shared/types'
import { watchGlance, type GlanceState } from './state/glance'
import { applyBadge } from './state/appBadge'

export function useGlance(api: ZumiBotApi, main: boolean) {
  const [state, setState] = useState<GlanceState>({ status: 'loading', snapshot: null })
  useEffect(() => {
    if (!main) return
    return watchGlance(api, setState, (snapshot) => {
      if (main && !api.desktop) void applyBadge(navigator, snapshot.waiting)
    })
  }, [api, main])
  return state
}
