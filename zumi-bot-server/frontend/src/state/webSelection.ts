import { SELECTION_MAX, type WebSelection } from '@zumibot/shared/webSelection'
import { quoteMarkdown } from './reply'

// The text selected in the tab beside the side panel, as the message box holds it (docs/architecture/chrome-extension.md).

export interface PanelSelection {
  now: WebSelection | null
  /** Sent or dropped. The page tells of a selection again when the user comes back to its tab. */
  done: readonly string[]
}
export const noSelection: PanelSelection = { now: null, done: [] }
const DONE_MAX = 50

export const selectionOffered = (s: PanelSelection, now: WebSelection | null): PanelSelection => ({ ...s, now })
export const selectionShown = (s: PanelSelection): WebSelection | null => (s.now && !s.done.includes(s.now.id) ? s.now : null)
export const selectionDone = (s: PanelSelection): PanelSelection =>
  selectionShown(s) ? { ...s, done: [...s.done, s.now!.id].slice(-DONE_MAX) } : s

/** What of the selected words may go with a message, or null when there are none. */
export function cutSelection(selected: string): Pick<WebSelection, 'text' | 'length'> | null {
  const all = selected.trim()
  if (all === '') return null
  // Half an emoji at the cut is left out.
  return { text: all.slice(0, SELECTION_MAX).replace(/[\ud800-\udbff]$/, ''), length: all.length }
}

const count = (n: number): string => n.toLocaleString('en-US')
export function selectionLabel(s: WebSelection): string {
  const site = new URL(s.page).host
  if (s.length > SELECTION_MAX) return `${site} · first ${count(SELECTION_MAX)} of ${count(s.length)} characters`
  return `${site} · ${count(s.length)} ${s.length === 1 ? 'character' : 'characters'} selected`
}

/**
 * The message with the selected text quoted after it: a command or an @mention has to stay first. The words are the page's, not
 * the user's, so none of them may call an agent of a room, or open a code block that swallows what follows.
 */
export function withSelection(text: string, s: WebSelection | null): string {
  if (!s) return text
  const words = s.text
    .replace(/[\u2028\u2029]/g, '\n')
    .replace(/`{3,}/g, "'''")
    .replace(/@(?=[a-z0-9-])/gi, '@\u2060')
  // Empty when only files go with it.
  const before = text.trimEnd()
  return `${before}${before && '\n'}From ${s.page}:\n${quoteMarkdown(words)}`
}
