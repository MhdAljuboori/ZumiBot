import type { ShellMessage } from '@zumibot/shared/webPanel'
import {
  TAB_COMMAND_MS,
  TAB_STEPS_MS,
  openTarget,
  TAB_UPLOAD_MS,
  parseTabResult,
  siteOrigins,
  type TabDone,
  type TabFailure,
  type TabObservation,
  type TabOffer,
  type TabResult,
  type TabStep,
  type TabWire
} from '@zumibot/shared/webTab'
import { serverPattern } from '../state/webPick'
import { settled, tabOrigin, type Settle } from '../state/tabPage'
import type { TabPage } from './tab'

// The panel's hold on the user's tabs (docs/architecture/chrome-extension.md). A key stands for one tab on one site; the page and
// the server only ever name keys, so nothing outside this file can point a command at another tab.

interface Use {
  tabId: number
  origin: string
  agent: string
  port: chrome.Port | null
  /** Aborted when the use ends, so a file under way stops too. */
  over: AbortController
}
type Over = 'stopped' | 'closed' | 'moved'
type Asked = Pick<TabPage, 'observe' | 'act' | 'link' | 'scroll' | 'quiet' | 'has' | 'canUpload' | 'part' | 'attach'>
/** The page did not answer in time: a dialog of its own is open, most often. */
class Waiting extends Error {}
/** The next step's element was there already, so only what the last one set off has to pass. */
const BETWEEN: Settle = { quiet: 120, first: 200, cap: 1500 }
const AFTER: Settle = { quiet: 300, first: 700, cap: 3000 }
/** A button a form enables, or a menu that is closing, gets this long within one call. */
const RETRY_MS = 1500
/** One message to the page holds this much of a file. Divisible by 3, so its base64 has no padding in the middle. */
const PART_BYTES = 3 * 1024 * 1024
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

async function inPage<T, A extends unknown[] = []>(
  o: Parameters<typeof chrome.scripting.executeScript<T, A>>[0],
  ms = TAB_COMMAND_MS
): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_r, reject) => {
    timer = setTimeout(() => reject(new Waiting()), ms)
  })
  try {
    const [out] = await Promise.race([chrome.scripting.executeScript<T, A>({ ...o, injectImmediately: true }), late])
    return out?.result as T | undefined
  } finally {
    clearTimeout(timer)
  }
}

const base64 = (part: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve((r.result as string).split(',', 2)[1] ?? '')
    r.onerror = () => reject(new Error('unreadable'))
    r.readAsDataURL(part)
  })

export class TabRun {
  private readonly keys = new Map<string, { tabId: number; origin: string }>()
  private readonly uses = new Map<string, Use>()
  /** One thing at a time per key: showing the outline again after a load must not cross a command. */
  private readonly tails = new Map<string, Promise<unknown>>()
  /** Tabs being opened: gone from here, one that comes later is not used. */
  private readonly opening = new Set<string>()
  /** Chrome's own question for a site, while it is open. */
  private asked: Promise<unknown> = Promise.resolve()
  constructor(
    private readonly server: string,
    private readonly tell: (m: ShellMessage) => void,
    private readonly file: (ticket: string, signal: AbortSignal) => Promise<Blob | null>
  ) {}

  /** The tab as the page may offer it, or null where Chrome lets us in no more (or never did). */
  async offer(tabId: number): Promise<TabOffer | null> {
    const tab = await chrome.tabs.get(tabId).catch(() => null)
    const origin = tab && tabOrigin(tab.url, this.server)
    if (!origin) return null
    for (const [key, k] of this.keys) if (k.tabId === tabId && k.origin === origin) return { key, origin }
    const key = crypto.randomUUID()
    this.keys.set(key, { tabId, origin })
    return { key, origin }
  }

  begin(key: string, agent: string): void {
    const k = this.keys.get(key)
    if (!k) return this.tell({ type: 'tab-ended', key, code: 'closed' })
    const old = this.uses.get(key)
    if (old) old.agent = agent
    else this.uses.set(key, { ...k, agent, port: null, over: new AbortController() })
    void this.queue(key, (use) => this.attach(key, use)).catch(() => undefined)
  }

  /** Called in the message of the click on Allow: Chrome asks only then. A site allowed before is not asked for again. */
  access(origin: string): void {
    this.asked = chrome.permissions.request({ origins: siteOrigins(origin).map(serverPattern) }).catch(() => false)
  }
  open(key: string, id: string, url: string, agent: string, windowId: number): void {
    this.opening.add(key)
    this.answer(
      key,
      id,
      this.opened(key, url, agent, windowId).finally(() => this.opening.delete(key))
    )
  }
  private async opened(key: string, url: string, agent: string, windowId: number): Promise<TabResult> {
    const no = (code: TabFailure): TabResult => ({ ok: false, code })
    const origin = tabOrigin(openTarget(url)?.href, this.server)
    if (!origin) return no('address')
    await this.asked
    if (!(await chrome.permissions.contains({ origins: [serverPattern(origin)] }))) return no('access')
    if (!this.opening.has(key)) return no('ended')
    const { id: tabId } = await chrome.tabs.create({ url, windowId, active: true })
    if (tabId === undefined) return no('load')
    const end = Date.now() + 2 * TAB_COMMAND_MS
    let at: string | null = null
    for (;;) {
      const tab = await chrome.tabs.get(tabId).catch(() => null)
      if (!tab) return no('closed')
      if (!this.opening.has(key)) return no('ended')
      at = tabOrigin(tab.url, this.server)
      const late = Date.now() > end
      if ((tab.status !== 'loading' && !tab.pendingUrl) || late) {
        // Nothing came at all.
        if (late && (!tab.url || tab.url === 'about:blank')) return no('load')
        break
      }
      await sleep(100)
    }
    // Sent on to a site the user did not allow, such as a sign-in page of another.
    if (!at || !siteOrigins(origin).includes(at)) return no('moved')
    this.keys.set(key, { tabId, origin: at })
    this.uses.set(key, { tabId, origin: at, agent, port: null, over: new AbortController() })
    const r = await this.queue(key, async (use): Promise<TabResult> => {
      try {
        await this.attach(key, use)
      } catch (e) {
        // Chrome's own error page lets nobody in.
        if (e instanceof Waiting) throw e
        return no('load')
      }
      const after = await this.settle(key, use, AFTER)
      return typeof after === 'string' ? no(after) : this.command(key, use, { op: 'observe' })
    })
    return r ?? no('ended')
  }

  run(key: string, id: string, command: TabWire): void {
    this.answer(
      key,
      id,
      this.queue(key, (use) => this.command(key, use, command))
    )
  }
  private answer(key: string, id: string, work: Promise<TabResult | undefined>): void {
    void work
      .catch((e): TabResult => ({ ok: false, code: e instanceof Waiting ? 'waiting' : 'unavailable' }))
      .then((r) => {
        const result = parseTabResult(r ?? { ok: false, code: 'ended' }) ?? { ok: false, code: 'unavailable' }
        this.tell({ type: 'tab-result', id, result })
        // After the result, which says what was done before the tab left.
        if (!result.ok && (result.code === 'closed' || result.code === 'moved')) this.over(key, result.code)
      })
  }

  end(key: string): void {
    this.opening.delete(key)
    const use = this.uses.get(key)
    if (!use) return
    this.uses.delete(key)
    use.over.abort()
    // The page's script takes the outline away when the port closes; asked as well, for a page that never got the port.
    use.port?.disconnect()
    void inPage({ target: { tabId: use.tabId }, func: () => globalThis.__zumibotTab?.hide() }).catch(() => undefined)
  }
  endAll(): void {
    this.opening.clear()
    for (const key of [...this.uses.keys()]) this.end(key)
  }

  /** A tab in use loaded a page, or left the site. */
  updated(tabId: number): void {
    for (const [key, use] of this.uses)
      if (use.tabId === tabId)
        void this.queue(key, async (u) => void ((await this.gone(key, u)) ?? (await this.attach(key, u)))).catch(() => undefined)
  }
  removed(tabId: number): void {
    for (const [key, use] of this.uses) if (use.tabId === tabId) this.over(key, 'closed')
    for (const [key, k] of this.keys) if (k.tabId === tabId) this.keys.delete(key)
  }

  private queue<T>(key: string, job: (use: Use) => Promise<T>): Promise<T | undefined> {
    const run = (this.tails.get(key) ?? Promise.resolve()).then(() => {
      const use = this.uses.get(key)
      return use ? job(use) : undefined
    })
    const tail = run.catch(() => undefined)
    this.tails.set(key, tail)
    void tail.then(() => this.tails.get(key) === tail && this.tails.delete(key))
    return run
  }
  private over(key: string, code: Over): void {
    if (!this.uses.has(key)) return
    this.end(key)
    this.tell({ type: 'tab-ended', key, code })
  }
  /** Whether the tab is still there and on its site; if not, the use is over. */
  private async gone(key: string, use: Use): Promise<Over | null> {
    const code = await this.left(use)
    if (code) this.over(key, code)
    return code
  }
  private async left(use: Use): Promise<'closed' | 'moved' | null> {
    const tab = await chrome.tabs.get(use.tabId).catch(() => null)
    return !tab ? 'closed' : tabOrigin(tab.url, this.server) !== use.origin ? 'moved' : null
  }
  /** Null when the page has no script of ours: it went away. The site is checked in the page too, as the tab may have moved since. */
  private async ask<K extends keyof Asked>(use: Use, what: K, arg?: Parameters<Asked[K]>[0]): Promise<ReturnType<Asked[K]> | null> {
    const call = inPage({
      target: { tabId: use.tabId },
      func: (what: string, arg: unknown, origin: string) => {
        const page = globalThis.__zumibotTab as unknown as Record<string, (a: unknown) => unknown> | undefined
        return page && location.origin === origin ? page[what]!(arg) : null
      },
      args: [what, arg ?? null, use.origin]
    })
    return (await call.catch((e) => {
      if (e instanceof Waiting) throw e
      return null
    })) as ReturnType<Asked[K]> | null
  }
  /** The script and its outline, in a page that has none yet. */
  private async attach(key: string, use: Use): Promise<void> {
    const target = { tabId: use.tabId }
    if (use.port && (await inPage({ target, func: () => globalThis.__zumibotTab?.shown() === true }))) return
    await inPage({ target, files: ['tab.js'] })
    use.port?.disconnect()
    const port = chrome.tabs.connect(use.tabId, { name: 'tab' })
    use.port = port
    port.onMessage.addListener((m) => {
      if (m === 'stop' && use.port === port) this.over(key, 'stopped')
    })
    port.onDisconnect.addListener(() => {
      if (use.port === port) use.port = null
    })
    await inPage({ target, func: (agent: string) => globalThis.__zumibotTab?.show(agent), args: [use.agent] })
    // Ended while it was being shown.
    if (this.uses.get(key) !== use) {
      port.disconnect()
      await inPage({ target, func: () => globalThis.__zumibotTab?.hide() })
    }
  }
  /** Waits for a load under way; a page that never finishes is used as it is. */
  private async loaded(use: Use): Promise<boolean> {
    const end = Date.now() + TAB_COMMAND_MS
    let was = false
    while (Date.now() < end && (await chrome.tabs.get(use.tabId).catch(() => null))?.status === 'loading') {
      was = true
      await sleep(100)
    }
    return was
  }

  /** Waits until the page rests after an act: whether a new page came, or why the use is over. */
  private async settle(key: string, use: Use, how: Settle): Promise<boolean | Over | 'ended'> {
    let since = Date.now(),
      navigated = false
    const end = since + 3 * TAB_COMMAND_MS
    for (;;) {
      await sleep(40)
      await this.loaded(use)
      if (this.uses.get(key) !== use) return 'ended'
      const q = await this.ask(use, 'quiet')
      if (!q) {
        const over = await this.left(use)
        if (over) return over
        await this.attach(key, use)
        navigated = true
        since = Date.now()
        how = AFTER
      } else if (settled(q, Date.now() - since, how)) return navigated
      if (Date.now() > end) return navigated
    }
  }
  /** Fetches the files and hands them to the page in parts; the field gets them only once all are there. */
  private async give(
    key: string,
    use: Use,
    c: Extract<TabWire, { op: 'attach' }>
  ): Promise<{ label?: string } | { code: TabFailure } | null> {
    const signal = AbortSignal.any([use.over.signal, AbortSignal.timeout(TAB_UPLOAD_MS)])
    const lost = (): { code: TabFailure } => ({ code: this.uses.get(key) === use ? 'fileLost' : 'ended' })
    for (const [i, f] of c.files.entries()) {
      const blob = await this.file(f.ticket, signal).catch(() => undefined)
      if (blob === null) return { code: 'fileChanged' }
      if (!blob || blob.size !== f.size) return lost()
      for (let at = 0; at === 0 || at < blob.size; at += PART_BYTES) {
        const data = await base64(blob.slice(at, at + PART_BYTES)).catch(() => null)
        if (data === null || signal.aborted) return lost()
        // The page went away: its copy of the parts is gone with it.
        if (!(await this.ask(use, 'part', { file: i, first: at === 0, data }))) return lost()
      }
    }
    return this.ask(use, 'attach', { ref: c.ref, files: c.files.map(({ name, mime, size }) => ({ name, mime, size })) })
  }
  private async step(
    key: string,
    use: Use,
    c: TabStep | { op: 'back' } | Extract<TabWire, { op: 'attach' }>,
    retry: boolean
  ): Promise<{ label?: string } | { code: TabFailure } | null> {
    if (c.op === 'attach') return this.give(key, use, c)
    if (c.op === 'scroll') return this.ask(use, 'scroll', c.deltaY)
    if (c.op === 'back') {
      // Only where the page before is of the same site: Chrome lists no other.
      const can = await inPage({
        target: { tabId: use.tabId },
        func: () => (globalThis as { navigation?: { canGoBack: boolean } }).navigation?.canGoBack === true
      })
      if (!can) return { code: 'invalid' }
      await chrome.tabs.goBack(use.tabId)
      return {}
    }
    if (c.op === 'wait') {
      const end = Date.now() + c.ms
      while (Date.now() < end && this.uses.get(key) === use && !(c.text !== undefined && (await this.ask(use, 'has', c.text))))
        await sleep(Math.min(200, Math.max(0, end - Date.now())))
      return {}
    }
    const end = Date.now() + (retry ? RETRY_MS : 0)
    for (;;) {
      const r = await this.ask(use, 'act', c)
      if (!r || !('code' in r) || (r.code !== 'disabled' && r.code !== 'covered') || Date.now() >= end) return r
      await sleep(120)
      if (this.uses.get(key) !== use) return { code: 'ended' }
    }
  }

  private async command(key: string, use: Use, c: TabWire): Promise<TabResult> {
    const began = Date.now()
    await this.loaded(use)
    const before = await this.left(use)
    if (before) return { ok: false, code: before }
    await this.attach(key, use)
    if (this.uses.get(key) !== use) return { ok: false, code: 'ended' }
    if (c.op === 'link') {
      const r = await this.ask(use, 'link', c.ref)
      return !r ? { ok: false, code: 'stale' } : 'code' in r ? { ok: false, code: r.code } : { ok: true, link: r.link }
    }
    if (c.op === 'canUpload') {
      const r = await this.ask(use, 'canUpload', { ref: c.ref, count: c.count })
      return !r ? { ok: false, code: 'stale' } : 'code' in r ? { ok: false, code: r.code } : { ok: true }
    }
    const steps = c.op === 'observe' ? [] : c.op === 'steps' ? c.steps : [c]
    const done: TabDone[] = []
    let navigated = false
    let code: TabFailure | null = null
    const told = (): { done?: TabDone[]; navigated?: true } => ({ ...(done.length ? { done } : {}), ...(navigated ? { navigated } : {}) })
    try {
      for (const [i, s] of steps.entries()) {
        if (navigated) code = 'changed'
        else if (i > 0 && Date.now() - began > TAB_STEPS_MS) code = 'slow'
        if (code) break
        const r = await this.step(key, use, s, i > 0)
        // No answer: the page went away under the act, which is what a link does.
        if (r && 'code' in r) {
          code = r.code
          break
        }
        if (s.op === 'attach') done.push(...s.files.map((f): TabDone => ({ op: 'upload', label: f.name })))
        else done.push({ op: s.op, ...(r?.label === undefined ? {} : { label: r.label }) })
        const after = await this.settle(key, use, i === steps.length - 1 ? AFTER : BETWEEN)
        if (typeof after === 'string') return { ok: false, code: after, ...told() }
        navigated = after
      }
      if (code === 'ended') return { ok: false, code, ...told() }
      const page: TabObservation | { code: TabFailure } | null = await this.ask(use, 'observe')
      if (!page) {
        const over = await this.left(use)
        if (over) return { ok: false, code: over, ...told() }
        // It loads again: what was done stands, and the agent reads it with its next call.
        return code || !done.length ? { ok: false, code: code ?? 'stale', ...told() } : { ok: true, ...told(), navigated: true }
      }
      if ('code' in page) return { ok: false, code: page.code, ...told() }
      return code ? { ok: false, code, ...told(), page } : { ok: true, ...told(), page }
    } catch (e) {
      if (!(e instanceof Waiting)) throw e
      return { ok: false, code: 'waiting', ...told() }
    }
  }
}
