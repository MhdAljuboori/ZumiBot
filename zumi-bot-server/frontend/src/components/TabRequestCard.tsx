import { useState } from 'react'
import { formatSize } from '@zumibot/shared/attachments'
import { visibleText } from '@zumibot/shared/visibleText'
import type { ChatItem } from '@zumibot/shared/types'
import { api } from '../api'
import { errorMessage } from '../errors'
import { tellShell } from '../net/panel'
import { mentionLabel } from '../state/agentNames'
import { tabOutcome } from '../state/webTab'

/** An agent asks to use the tab its message came with: one Allow holds until the reply ends. Each upload has a card of its own. */
export function TabRequestCard({ item }: { item: Extract<ChatItem, { type: 'tab-request' }> }) {
  const r = item.request
  const pending = r.status === 'pending'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const answer = async (allow: boolean): Promise<void> => {
    if (busy) return
    // In the click itself, or Chrome does not let the extension ask for the site.
    if (allow && r.opens) tellShell({ type: 'tab-access', origin: r.opens })
    setBusy(true)
    setError(null)
    try {
      await api.tabAnswer(r.chatId, r.id, allow)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section
      className={`screen-request${pending ? ' pending' : ''}`}
      data-testid="tab-request"
      data-status={r.status}
      data-request-id={r.id}
      aria-label={`Tab request from ${mentionLabel(item.agent ?? r.agent)}`}
    >
      <p>
        <strong>{mentionLabel(item.agent ?? r.agent)}</strong>{' '}
        {r.upload
          ? `wants to upload ${r.upload.length === 1 ? 'this file' : `these ${r.upload.length} files`} to`
          : r.opens
            ? 'wants to open a new tab:'
            : 'wants to use this tab:'}{' '}
        <strong>{r.site}</strong>
      </p>
      {r.upload && (
        <ul className="tab-upload-files" data-testid="tab-upload-files">
          {r.upload.map((f, i) => (
            <li key={i}>
              <code>{visibleText(f.path)}</code> <span>{formatSize(f.size)}</span>
            </li>
          ))}
        </ul>
      )}
      {pending && (
        <>
          <p className="screen-request-note">
            {r.upload
              ? `The site gets ${r.upload.length === 1 ? 'the file' : 'them'} as soon as you allow it.`
              : 'It can read the page, click and type until this reply ends. It asks again for each file.'}
            {r.opens && ' Chrome may ask you to allow this site too.'}
          </p>
          <div className="screen-request-buttons">
            <button type="button" className="btn small primary" data-testid="tab-allow" disabled={busy} onClick={() => void answer(true)}>
              Allow
            </button>
            <button type="button" className="btn small ghost" data-testid="tab-deny" disabled={busy} onClick={() => void answer(false)}>
              Deny
            </button>
          </div>
        </>
      )}
      <p className="screen-request-outcome" data-testid="tab-request-outcome" aria-live="polite">
        {tabOutcome(r)}
      </p>
      {error && (
        <p role="alert" className="browser-error">
          {error}
        </p>
      )}
    </section>
  )
}
