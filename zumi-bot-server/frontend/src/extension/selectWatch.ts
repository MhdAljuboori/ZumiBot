import type { ShellMessage } from '@zumibot/shared/webPanel'
import { parseSelection, selectionPage, type WebSelection } from '@zumibot/shared/webSelection'

/** Follows the text selected in the one tab beside the panel, where Chrome lets us in (docs/architecture/chrome-extension.md). */
export class SelectWatch {
  private tabId: number | null = null
  private port: chrome.Port | null = null
  private last: WebSelection | null = null
  constructor(private readonly tell: (m: ShellMessage) => void) {}

  /** The tab now in front, or null where we may not look. Asked at every change of a tab, so mostly nothing is new. */
  watch(tabId: number | null): void {
    if (tabId === this.tabId) return
    this.stop()
    this.tabId = tabId
    if (tabId !== null) void this.attach(tabId).catch(() => this.tabId === tabId && this.stop())
  }
  /** The page in the frame loaded anew, and knows of no selection. */
  again(): void {
    this.tell({ type: 'selection', selection: this.last })
  }
  stop(): void {
    const port = this.port
    this.port = null
    this.tabId = null
    port?.disconnect()
    this.say(null)
  }

  private say(selection: WebSelection | null): void {
    if (selection === null && this.last === null) return
    this.last = selection
    this.tell({ type: 'selection', selection })
  }
  private async attach(tabId: number): Promise<void> {
    const target = { tabId }
    const [has] = await chrome.scripting.executeScript({ target, func: () => globalThis.__zumibotSelect !== undefined })
    if (!has?.result) await chrome.scripting.executeScript({ target, files: ['select.js'] })
    if (this.tabId !== tabId || this.port) return
    const port = chrome.tabs.connect(tabId, { name: 'select' })
    this.port = port
    port.onMessage.addListener((m) => void this.heard(port, tabId, m))
    // The page went away; the tab is looked at again once the next one has loaded.
    port.onDisconnect.addListener(() => this.port === port && this.stop())
  }
  private async heard(port: chrome.Port, tabId: number, m: unknown): Promise<void> {
    const tab = await chrome.tabs.get(tabId).catch(() => null)
    if (this.port !== port) return
    const page = selectionPage(tab?.url)
    this.say(m && typeof m === 'object' && page ? parseSelection({ ...m, page }) : null)
  }
}
