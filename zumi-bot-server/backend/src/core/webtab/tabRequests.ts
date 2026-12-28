import {
  TAB_OPEN_MAX,
  TAB_RESULT_MS,
  TAB_UPLOAD_MS,
  openTarget,
  parseTabResult,
  type TabCommand,
  type TabFailure,
  type TabRequest,
  type TabResult,
  type TabWire
} from '@zumibot/shared/webTab'
import type { RpcEvent } from '@zumibot/shared/rpc'
import type { TabFiles } from './tabFiles'
import type { BoundTabOffer } from './tabOffers'

/** `messageId`: the user's message the turn answers, which the tab came with. */
export interface TabOwner {
  chatId: string
  turnId: string
  agent: () => string
  messageId: string
}
const NO_MORE: ReadonlySet<TabFailure> = new Set(['denied', 'expired', 'stopped', 'ended', 'interrupted'])
/** One tab of a turn: the one its message came with, or one it opened. */
interface Session {
  owner: TabOwner
  offer: BoundTabOffer
  card: (r: TabRequest) => Promise<void>
  request?: TabRequest
  permission?: Promise<boolean>
  answer?: (allow: boolean) => void
  final?: TabFailure
  /** A tab the agent asked for, not the user's own. */
  opens?: true
  /** It is open and was read. */
  opened?: true
  /** The extension was told of the use, so it is told of its end. */
  begun?: true
  waiting?: { id: string; resolve: (r: TabResult) => void }
  timer?: ReturnType<typeof setTimeout>
  published?: Promise<void>
  /** The card of one upload. Its answer is for that upload only, so Deny does not end the use of the tab. */
  asking?: { request: TabRequest; resolve: (code: TabFailure | null) => void }
}

/**
 * The tabs in use. A turn's first command shows its card; after Allow its commands go one at a time to the socket that sent the
 * message, and only that socket's results count. Whatever ends the use of a tab is final for the turn. `tab_open` adds a tab with
 * a card of its own, for each new site.
 */
export class TabRequests {
  private readonly sessions = new Set<Session>()
  constructor(
    private readonly d: {
      waitMs: number
      files: Pick<TabFiles, 'open'>
      now(): number
      newId(): string
      send(connId: string, event: RpcEvent): boolean
    }
  ) {}
  create(owner: TabOwner, offer: BoundTabOffer, card: (r: TabRequest) => Promise<void>) {
    const first: Session = { owner, offer, card }
    // Every tab asked for in this turn, and the ones that can be used by number.
    const all = [first]
    const tabs = [first]
    let current = first
    let tail: Promise<unknown> = Promise.resolve()
    this.sessions.add(first)

    const command = async (s: Session, c: TabWire | Extract<TabCommand, { op: 'upload' }>): Promise<TabResult> => {
      if (!(await this.permission(s)) || s.final) return { ok: false, code: s.final ?? 'interrupted' }
      return c.op === 'upload' ? this.upload(s, c) : this.order(s, c)
    }
    const did = (op: 'open' | 'use', s: Session, r: TabResult): TabResult => ({
      ...r,
      done: [{ op, label: `tab ${tabs.indexOf(s) + 1}: ${new URL(s.offer.origin).host}` }]
    })
    const open = async (c: Extract<TabCommand, { op: 'open' }>): Promise<TabResult> => {
      if (!offer.opens) return { ok: false, code: 'outdated' }
      // A no from the user, on any tab, is a no to more of them.
      const no = all.find((s) => s.final && NO_MORE.has(s.final))
      if (no) return { ok: false, code: no.final! }
      if (tabs.length > TAB_OPEN_MAX) return { ok: false, code: 'many' }
      let address: string | undefined
      if ('url' in c) address = c.url
      else {
        const link = await command(current, { op: 'link', ref: c.ref })
        if (!link.ok) return link
        address = link.link
      }
      const target = openTarget(address)
      if (!target) return { ok: false, code: 'address' }
      const { origin } = target
      const s: Session = { owner, offer: { key: this.d.newId(), origin, connId: offer.connId }, card, opens: true }
      // One card a site: the user's Allow for it stands until the reply ends.
      if (all.some((o) => o.opened && o.offer.origin === origin)) s.permission = Promise.resolve(true)
      all.push(s)
      this.sessions.add(s)
      if (!(await this.permission(s)) || s.final) return { ok: false, code: s.final ?? 'interrupted' }
      s.begun = true
      const r = await this.ask(s, (id) => ({
        event: 'webtab:open',
        payload: { key: s.offer.key, id, url: target.href, agent: owner.agent() }
      }))
      if (!r.ok) {
        // Also when it only took too long: a tab that comes later is not used.
        this.end(s, r.code)
        return r
      }
      s.opened = true
      tabs.push(s)
      current = s
      return did('open', s, r)
    }
    const use = async (n: number): Promise<TabResult> => {
      const s = tabs[n - 1]
      if (!s) return { ok: false, code: 'invalid' }
      const r = await command(s, { op: 'observe' })
      if (!r.ok) return r
      current = s
      return did('use', s, r)
    }
    return {
      site: new URL(offer.origin).host,
      run: (c: TabCommand): Promise<TabResult> => {
        const run = tail.then(() => (c.op === 'open' ? open(c) : c.op === 'use' ? use(c.tab) : command(current, c)))
        tail = run.catch(() => {})
        return run
      },
      dispose: () => {
        for (const s of all) {
          this.end(s, 'interrupted')
          this.sessions.delete(s)
        }
      }
    }
  }
  /** Sends one thing to the session's socket and waits for its result. */
  private ask(s: Session, event: (id: string) => RpcEvent, ms = TAB_RESULT_MS): Promise<TabResult> {
    if (s.final) return Promise.resolve({ ok: false, code: s.final })
    return new Promise<TabResult>((resolve) => {
      const id = this.d.newId()
      s.waiting = { id, resolve }
      s.timer = setTimeout(() => this.complete(s, { ok: false, code: 'waiting' }), ms)
      if (!this.d.send(s.offer.connId, event(id))) this.end(s, 'ended')
    })
  }
  private order(s: Session, command: TabWire, ms?: number): Promise<TabResult> {
    return this.ask(s, (id) => ({ event: 'webtab:command', payload: { key: s.offer.key, id, command } }), ms)
  }
  /** The files are held open from before the card, so what the user allowed is what goes out. */
  private async upload(s: Session, c: Extract<TabCommand, { op: 'upload' }>): Promise<TabResult> {
    const held = await this.d.files.open(c.paths)
    if ('code' in held) return { ok: false, code: held.code }
    try {
      // First, so the user is not asked about a field that takes no file.
      const can = await this.order(s, { op: 'canUpload', ref: c.ref, count: held.shown.length })
      if (!can.ok) return can
      const refused = await this.askUpload(s, held.shown)
      if (refused) return { ok: false, code: refused }
      return await this.order(s, { op: 'attach', ref: c.ref, files: held.tickets() }, TAB_UPLOAD_MS)
    } finally {
      await held.close()
    }
  }
  private askUpload(s: Session, upload: { path: string; size: number }[]): Promise<TabFailure | null> {
    if (s.final) return Promise.resolve(s.final)
    const request: TabRequest = { ...this.request(s), upload }
    return new Promise((resolve) => {
      s.asking = { request, resolve }
      s.timer = setTimeout(() => this.answerUpload(s, 'expired', 'uploadExpired'), this.d.waitMs)
      this.show(s, request)
    })
  }
  private answerUpload(s: Session, status: TabRequest['status'], code: TabFailure | null): void {
    const asking = s.asking
    if (!asking) return
    s.asking = undefined
    clearTimeout(s.timer)
    asking.request.status = status
    this.show(s, asking.request)
    asking.resolve(code)
  }
  /** One card write after the other, so an answer never lands before its question. */
  private show(s: Session, request: TabRequest): void {
    const card = { ...request }
    s.published = (s.published ?? Promise.resolve()).then(() => s.card(card))
    void s.published.catch(() => this.end(s, 'interrupted'))
  }
  private request(s: Session): TabRequest {
    return {
      id: this.d.newId(),
      chatId: s.owner.chatId,
      turnId: s.owner.turnId,
      agent: s.owner.agent(),
      site: new URL(s.offer.origin).host,
      createdAt: this.d.now(),
      status: 'pending'
    }
  }
  private permission(s: Session): Promise<boolean> {
    if (s.final) return Promise.resolve(false)
    if (s.permission) return s.permission
    const request: TabRequest = { ...this.request(s), ...(s.opens ? { opens: s.offer.origin } : {}) }
    s.request = request
    s.permission = new Promise((resolve) => {
      s.answer = resolve
    })
    const pendingCard = { ...request }
    s.published = Promise.resolve().then(() => s.card(pendingCard))
    void s.published.catch(() => this.end(s, 'interrupted'))
    s.timer = setTimeout(() => this.end(s, 'expired'), this.d.waitMs)
    return s.permission
  }
  answer(chatId: string, id: string, allow: boolean): boolean {
    const asked = [...this.sessions].find((s) => s.asking?.request.id === id && s.owner.chatId === chatId && !s.final)
    if (asked) {
      this.answerUpload(asked, allow ? 'allowed' : 'denied', allow ? null : 'uploadDenied')
      return true
    }
    const s = [...this.sessions].find(
      (s) => s.request?.id === id && s.owner.chatId === chatId && s.request.status === 'pending' && !s.final
    )
    if (!s) return false
    if (!allow) this.end(s, 'denied')
    else {
      clearTimeout(s.timer)
      s.request!.status = 'allowed'
      void s
        .published!.then(() => s.card({ ...s.request! }))
        .then(() => {
          if (s.final) return
          // A new tab begins by being opened.
          if (s.opens) return s.answer?.(true)
          s.begun = true
          const begin: RpcEvent = { event: 'webtab:begin', payload: { key: s.offer.key, agent: s.owner.agent() } }
          if (this.d.send(s.offer.connId, begin)) s.answer?.(true)
          else this.end(s, 'ended')
        })
        .catch(() => this.end(s, 'interrupted'))
    }
    return true
  }
  result(connId: string, id: string, raw: unknown): boolean {
    const s = [...this.sessions].find((s) => s.offer.connId === connId && s.waiting?.id === id && !s.final)
    const result = parseTabResult(raw)
    if (!s || !result) return false
    if (!result.ok && ['stopped', 'closed', 'moved', 'ended'].includes(result.code)) this.end(s, result.code, result)
    else this.complete(s, result)
    return true
  }
  ended(connId: string, key: string, code: 'stopped' | 'closed' | 'moved'): void {
    for (const s of this.sessions) if (s.offer.connId === connId && s.offer.key === key) this.end(s, code)
  }
  dropConnection(connId: string): void {
    for (const s of this.sessions) if (s.offer.connId === connId) this.end(s, 'ended')
  }
  private complete(s: Session, r: TabResult): void {
    clearTimeout(s.timer)
    const waiting = s.waiting
    s.waiting = undefined
    waiting?.resolve(r)
  }
  private end(s: Session, code: TabFailure, last: TabResult = { ok: false, code }): void {
    if (s.final) return
    s.final = code
    clearTimeout(s.timer)
    this.answerUpload(s, 'interrupted', code)
    this.complete(s, last)
    if (s.request?.status === 'pending') {
      s.request.status = code === 'denied' || code === 'expired' ? code : 'interrupted'
      void s.published
        ?.catch(() => {})
        .then(() => s.card({ ...s.request! }))
        .catch(() => {})
    }
    s.answer?.(false)
    if (s.begun) this.d.send(s.offer.connId, { event: 'webtab:end', payload: { key: s.offer.key } })
  }
}
