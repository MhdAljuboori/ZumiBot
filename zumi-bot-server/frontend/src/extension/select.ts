import type { WebSelection } from '@zumibot/shared/webSelection'
import { cutSelection } from '../state/webSelection'

// Runs in the tab beside the panel, once a click on the toolbar button let us in: tells the panel what text is selected
// (docs/architecture/chrome-extension.md). Built as one classic script. The words stay in the browser until the user sends them.

/** What the script tells the shell, which adds the address: a page's script does not get to name its own site. */
export type Selected = Omit<WebSelection, 'page'>

declare global {
  // eslint-disable-next-line no-var
  var __zumibotSelect: { stop(): void } | undefined
}

/** A drag changes the selection at every pixel. */
const SETTLE_MS = 200

/** Text the page draws as dots is a secret the user cannot see they selected. */
function hasDots(range: Range): boolean {
  const seen = new Set<Element>()
  const dots = (node: Node): boolean => {
    const el = node.parentElement
    if (!el || seen.has(el)) return false
    seen.add(el)
    const v = getComputedStyle(el).getPropertyValue('-webkit-text-security')
    return v !== '' && v !== 'none'
  }
  const root = range.commonAncestorContainer
  if (root.nodeType === Node.TEXT_NODE) return dots(root)
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while (walk.nextNode()) if (range.intersectsNode(walk.currentNode) && dots(walk.currentNode)) return true
  return false
}

/** Words of the page itself: what is selected inside an input or a text area is not in the document's selection. */
function read(): ReturnType<typeof cutSelection> {
  const s = document.getSelection()
  if (!s || s.isCollapsed || s.rangeCount === 0) return null
  const cut = cutSelection(s.toString())
  return cut && !hasDots(s.getRangeAt(0)) ? cut : null
}

function watcher() {
  let port: chrome.Port | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let last: Selected | null = null
  let n = 0
  // Not randomUUID: a page over plain http has none.
  const load = Math.random().toString(36).slice(2)
  const look = (): void => {
    const cut = read()
    if (!cut) {
      if (last) port?.postMessage((last = null))
    } else if (!last || cut.text !== last.text || cut.length !== last.length) {
      last = { id: `${load}-${++n}`, ...cut }
      port?.postMessage(last)
    }
  }
  const changed = (): void => {
    clearTimeout(timer)
    timer = setTimeout(look, SETTLE_MS)
  }
  const stop = (): void => {
    clearTimeout(timer)
    document.removeEventListener('selectionchange', changed)
    port = null
  }
  return {
    stop,
    start(p: chrome.Port): void {
      stop()
      port = p
      p.onDisconnect.addListener(() => {
        if (port === p) stop()
      })
      document.addEventListener('selectionchange', changed)
      // The same selection keeps its id, so one that was sent does not come back with the tab.
      const before = last
      look()
      if (last && last === before) p.postMessage(last)
    }
  }
}

// Injected once a page; an older copy (the extension was reloaded) ends first.
globalThis.__zumibotSelect?.stop()
const mine = watcher()
globalThis.__zumibotSelect = mine
chrome.runtime.onConnect.addListener((p) => {
  if (p.name === 'select' && globalThis.__zumibotSelect === mine) mine.start(p)
})
