// Text the user selected in the tab beside Chrome's side panel (docs/architecture/chrome-extension.md).

/** The most of a selection that goes with a message. */
export const SELECTION_MAX = 10_000

export interface WebSelection {
  /** One act of selecting: the same words selected again are a new one. */
  id: string
  /** The page's address, without anything after a `?` or `#`. */
  page: string
  text: string
  /** Of the whole selection, which may be longer than `text`. */
  length: number
}

/** An address as it may be sent: origin and path of a web page, or null. */
export function selectionPage(url: unknown): string | null {
  if (typeof url !== 'string' || url.length > 8192) return null
  try {
    const u = new URL(url)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin + u.pathname : null
  } catch {
    return null
  }
}

export function parseSelection(v: unknown): WebSelection | null {
  if (!v || typeof v !== 'object') return null
  const { id, page, text, length } = v as Record<string, unknown>
  const at = selectionPage(page)
  if (typeof id !== 'string' || id === '' || id.length > 64 || at === null) return null
  if (typeof text !== 'string' || text.trim() === '' || text.length > SELECTION_MAX) return null
  if (typeof length !== 'number' || !Number.isInteger(length) || length < text.length) return null
  return { id, page: at, text, length }
}
