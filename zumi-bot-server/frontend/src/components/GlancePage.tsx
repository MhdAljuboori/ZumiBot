import { useEffect, useRef } from 'react'
import type { AgentSummary, ChatMeta } from '@zumibot/shared/types'
import { GLANCE_ROWS, glanceView, type GlanceState } from '../state/glance'
import { entryHeader, type WaitingEntry } from '../state/inbox'

/** /glance: the three numbers and the oldest waiting items, over the whole app. Dashes, never old numbers, while not live. */
export function GlancePage(p: {
  state: GlanceState
  entries: readonly WaitingEntry[]
  chats: readonly ChatMeta[]
  agents: readonly AgentSummary[]
  onClose(): void
  onInbox(): void
  onOpen(entry: WaitingEntry): void
}) {
  const page = useRef<HTMLElement>(null)
  // The app behind it is inert: without this the focus would stay there.
  useEffect(() => page.current?.focus(), [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.modal-backdrop')) p.onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [p.onClose])
  const { status, snapshot } = p.state
  const v = glanceView(status, snapshot)
  const rows = status === 'live' ? p.entries.slice(0, GLANCE_ROWS) : []
  return (
    <section ref={page} tabIndex={-1} className="glance-page" role="dialog" aria-label="Glance" data-testid="glance-page">
      <header>
        <h1>Glance</h1>
        <button type="button" className="btn" data-testid="glance-close" onClick={p.onClose}>
          Close
        </button>
      </header>
      <dl className="glance-numbers" aria-live="polite" data-testid="glance-numbers" data-status={status}>
        <div>
          <dt>Running</dt>
          <dd>{v.running}</dd>
        </div>
        <div>
          <dt>Waiting</dt>
          <dd>{v.waiting}</dd>
        </div>
        <div>
          <dt>Spent today</dt>
          <dd>{v.spent}</dd>
        </div>
      </dl>
      {status === 'loading' && <p className="glance-note">Loading…</p>}
      {status === 'offline' && (
        <p className="glance-note" role="status">
          Offline{v.at !== null && ` · Last updated ${new Date(v.at).toLocaleString()}`}
        </p>
      )}
      {v.empty && <p className="glance-note">Nothing waiting for you.</p>}
      {rows.length > 0 && (
        <>
          <h2>Waiting longest</h2>
          <ul className="glance-rows">
            {rows.map((e) => {
              const h = entryHeader(e, p.chats, p.agents)
              return (
                <li key={e.key}>
                  <button type="button" className="glance-row" data-testid="glance-row" onClick={() => p.onOpen(e)}>
                    {h.who !== null && <b>{h.who}</b>}
                    <span>{h.where || 'Open Inbox'}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </>
      )}
      {v.waitingCount > rows.length && (
        <button type="button" className="btn" data-testid="glance-inbox" onClick={p.onInbox}>
          Open Inbox
        </button>
      )}
    </section>
  )
}
