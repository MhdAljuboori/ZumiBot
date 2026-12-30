import type { GlanceSnapshot } from '@zumibot/shared/glance'

/** How many of the oldest waiting items the page lists. */
export const GLANCE_ROWS = 5

export type GlanceStatus = 'loading' | 'live' | 'offline'
/** What the page draws: a number only while it is live. */
export function glanceView(status: GlanceStatus, snapshot: GlanceSnapshot | null) {
  const live = status === 'live' && snapshot !== null
  return {
    running: live ? String(snapshot.running) : '—',
    waiting: live ? String(snapshot.waiting) : '—',
    spent: live ? `$${snapshot.spentToday.toFixed(2)}` : '—',
    empty: live && snapshot.waiting === 0,
    waitingCount: live ? snapshot.waiting : 0,
    at: snapshot?.at ?? null
  }
}

export interface GlanceState {
  status: GlanceStatus
  snapshot: GlanceSnapshot | null
}

/** Socket generations prevent an earlier fetch from replacing an event or reconnect. */
export function watchGlance(
  api: Pick<import('@zumibot/shared/types').ZumiBotApi, 'connection' | 'glance'>,
  publish: (state: GlanceState) => void,
  live?: (snapshot: GlanceSnapshot) => void
): () => void {
  let alive = true
  let connected = false
  let seq = 0
  let snapshot: GlanceSnapshot | null = null
  const accept = (s: GlanceSnapshot): void => {
    if (!alive || !connected) return
    snapshot = s
    publish({ status: 'live', snapshot })
    live?.(s)
  }
  const offEvent = api.glance.onChanged((s) => {
    ++seq
    accept(s)
  })
  const offStatus = api.connection.onStatus((s) => {
    connected = s === 'connected'
    const ticket = ++seq
    if (!connected) {
      publish({ status: 'offline', snapshot })
      return
    }
    publish({ status: 'loading', snapshot })
    api.glance.get().then(
      (s) => {
        if (ticket === seq) accept(s)
      },
      () => {
        if (alive && ticket === seq) publish({ status: 'offline', snapshot })
      }
    )
  })
  return () => {
    alive = false
    ++seq
    offEvent()
    offStatus()
  }
}
