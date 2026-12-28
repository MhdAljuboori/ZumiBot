import { useContext, useState } from 'react'
import { SELECTION_MAX } from '@zumibot/shared/webSelection'
import { selectionLabel } from '../state/webSelection'
import { PanelTabContext } from './TabChip'

/** The text selected on the page beside the side panel, which goes with the next message. A click shows it. */
export function SelectionChip() {
  const panel = useContext(PanelTabContext)
  const [open, setOpen] = useState<string | null>(null)
  const s = panel?.selection
  if (!panel || !s) return null
  const label = selectionLabel(s)
  return (
    <div className="draft-attachments tab-chip-row">
      <span className="tab-chip on" data-testid="selection-chip">
        <button
          type="button"
          className="picker-text"
          data-testid="selection-open"
          aria-expanded={open === s.id}
          data-tip="What is sent"
          onClick={() => setOpen(open === s.id ? null : s.id)}
        >
          {label}
        </button>
        <button
          type="button"
          className="attach-remove"
          data-testid="selection-remove"
          aria-label="Do not send the selected text"
          data-tip="Remove"
          onClick={panel.dropSelection}
        >
          ✕
        </button>
      </span>
      {open === s.id && (
        <div className="pick-local" data-testid="selection-card">
          <p>
            Sent with your message, from {s.page}
            {s.length > SELECTION_MAX && '. The rest of the selection is left out'}:
          </p>
          <pre data-testid="selection-text">{s.text}</pre>
        </div>
      )}
    </div>
  )
}
