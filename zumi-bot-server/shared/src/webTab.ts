// Side-panel tab control: docs/architecture/chrome-extension.md.
export const TAB_SERVER = 'zumibot_tab'
/** How long the page gets for one command. */
export const TAB_COMMAND_MS = 10_000
/** Several steps in one call begin no new one after this. */
export const TAB_STEPS_MS = 40_000
/** How long the server waits for a result: the steps, then the last one, the load it caused and the look at the page. */
export const TAB_RESULT_MS = TAB_STEPS_MS + 4 * TAB_COMMAND_MS
export const TAB_STEPS_MAX = 8
/** Carries a file's ticket: an address could end up in a log. */
export const TAB_FILE_HEADER = 'x-zumibot-file'
export const TAB_UPLOAD_FILES = 5
/** All files of one upload together: they pass through the browser's memory. */
export const TAB_UPLOAD_BYTES = 200 * 1024 * 1024
/** How long the files get to reach the page, over a slow line too. */
export const TAB_UPLOAD_MS = 300_000
/** A `ref` stands for one element as the agent read it: same element, same name, same row. Anything else is `stale`. */
export type TabAct =
  { op: 'click'; ref: string } | { op: 'type'; ref: string; text: string } | { op: 'select'; ref: string; values: string[] }
export type TabStep = TabAct | { op: 'scroll'; deltaY: number } | { op: 'wait'; text?: string; ms: number }
type TabPlain = { op: 'observe' } | { op: 'back' } | TabStep | { op: 'steps'; steps: TabStep[] }
/** What the agent asks for. An upload names files on the server, which the server checks and shows the user. */
export type TabCommand =
  | TabPlain
  | { op: 'upload'; ref: string; paths: string[] }
  // The server's own to do: they choose the tab the other commands go to.
  | { op: 'open'; url: string }
  | { op: 'open'; ref: string }
  | { op: 'use'; tab: number }
/** Tabs one reply may open. */
export const TAB_OPEN_MAX = 5
/** A file on its way to the page: the extension gets it once for its ticket, and never learns its path. */
export interface TabFile {
  name: string
  mime: string
  size: number
  ticket: string
}
/** What the extension is told: `canUpload` looks whether the field takes files, before the user is asked. */
export type TabWire =
  | TabPlain
  /** Where a link leads: the server's question for `open` by reference. */
  | { op: 'link'; ref: string }
  | { op: 'canUpload'; ref: string; count: number }
  | { op: 'attach'; ref: string; files: TabFile[] }
export type TabFailure =
  | 'denied'
  | 'expired'
  | 'interrupted'
  | 'stopped'
  | 'closed'
  | 'moved'
  | 'ended'
  | 'stale'
  | 'gone'
  | 'covered'
  | 'protected'
  | 'disabled'
  | 'waiting'
  | 'invalid'
  | 'changed'
  | 'slow'
  | 'newtab'
  | 'address'
  | 'access'
  | 'outdated'
  | 'many'
  | 'load'
  | 'unavailable'
  | 'notFileField'
  | 'badFile'
  | 'privateFile'
  | 'bigFile'
  | 'fileChanged'
  | 'fileLost'
  | 'uploadDenied'
  | 'uploadExpired'
  | 'old'
export interface TabElement {
  ref: string
  role: string
  name: string
  text: string
}
export interface TabObservation {
  path: string
  title: string
  text: string
  elements: TabElement[]
}
/** One thing that was done; `label` is the element's own name. */
export interface TabDone {
  op: TabStep['op'] | 'back' | 'open' | 'use' | 'upload'
  label?: string
}
/** `done` is what happened, also before a failure; `page` is the page after it, so no second call is needed to see it. */
interface TabSeen {
  done?: TabDone[]
  navigated?: true
  page?: TabObservation
  /** Where a link leads, for `link` only: the server keeps it to itself. */
  link?: string
}
export type TabResult = ({ ok: true } & TabSeen) | ({ ok: false; code: TabFailure } & TabSeen)
export interface TabOffer {
  key: string
  origin: string
  /** The extension can open tabs; one downloaded before that never says so. */
  opens?: true
}
export type TabRequestStatus = 'pending' | 'allowed' | 'denied' | 'expired' | 'interrupted'
export interface TabRequest {
  id: string
  chatId: string
  turnId: string
  agent: string
  site: string
  /** Set when it is a new tab that is asked for: its origin, which Chrome is asked for in the click on Allow. */
  opens?: string
  createdAt: number
  status: TabRequestStatus
  /** Set on the card of one upload; without it the card is for the use of the tab. */
  upload?: { path: string; size: number }[]
}
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const keys = (v: Record<string, unknown>, allowed: string[]) => Object.keys(v).every((k) => allowed.includes(k))
const string = (v: unknown, max = 200000): v is string => typeof v === 'string' && v.length <= max
const id = (v: unknown): v is string => string(v, 1024) && v.length > 0
const integer = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max
export const isTabKey = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
export function parseTabOffer(v: unknown): TabOffer | null {
  if (!record(v) || !keys(v, ['key', 'origin', 'opens']) || !isTabKey(v.key) || !string(v.origin, 2048)) return null
  if (Object.hasOwn(v, 'opens') && v.opens !== true) return null
  try {
    const u = new URL(v.origin)
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.origin === v.origin
      ? { key: v.key, origin: v.origin, ...(v.opens ? { opens: true } : {}) }
      : null
  } catch {
    return null
  }
}
/** An address a tab may be opened at: what the extension's optional permissions cover, which is https and this computer. */
export function openTarget(v: unknown): URL | null {
  if (!string(v, 8192)) return null
  try {
    const u = new URL(v)
    const here = u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')
    return (u.protocol === 'https:' || here) && u.username === '' && u.password === '' ? u : null
  } catch {
    return null
  }
}
/** A site's origin, and its `www.` twin: one mostly sends you on to the other. */
export function siteOrigins(origin: string): string[] {
  const u = new URL(origin)
  const host = u.hostname
  if (u.protocol !== 'https:' || /^[\d.]+$|^\[/.test(host)) return [origin]
  if (host.startsWith('www.')) return [origin, origin.replace('//www.', '//')]
  // example.com and example.co.uk, not app.example.com.
  return /^[^.]+\.([^.]+|[^.]{2,3}\.[^.]{2})$/.test(host) ? [origin, origin.replace('//', '//www.')] : [origin]
}
const STEPS = new Set<unknown>(['click', 'type', 'select', 'scroll', 'wait'] satisfies TabStep['op'][])
const STEPS_CHARS = 32_000
const list = (v: unknown, max: number, each: (x: unknown) => boolean): boolean =>
  Array.isArray(v) && v.length >= 1 && v.length <= max && v.every(each)
const tabFile = (v: unknown): boolean =>
  record(v) &&
  keys(v, ['name', 'mime', 'size', 'ticket']) &&
  id(v.name) &&
  string(v.mime, 128) &&
  integer(v.size, 0, TAB_UPLOAD_BYTES) &&
  isTabTicket(v.ticket)
export const isTabTicket = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v)

export function parseTabCommand(v: unknown): TabCommand | null {
  if (record(v) && v.op === 'upload')
    return keys(v, ['op', 'ref', 'paths']) && id(v.ref) && list(v.paths, TAB_UPLOAD_FILES, (p) => string(p, 4096) && p !== '')
      ? (structuredClone(v) as TabCommand)
      : null
  if (record(v) && v.op === 'open') {
    const valid = Object.hasOwn(v, 'url')
      ? keys(v, ['op', 'url']) && string(v.url, 8192) && v.url !== ''
      : keys(v, ['op', 'ref']) && id(v.ref)
    return valid ? (structuredClone(v) as TabCommand) : null
  }
  if (record(v) && v.op === 'use')
    return keys(v, ['op', 'tab']) && integer(v.tab, 1, TAB_OPEN_MAX + 1) ? (structuredClone(v) as TabCommand) : null
  return parsePlain(v)
}
export function parseTabWire(v: unknown): TabWire | null {
  if (record(v) && v.op === 'link') return keys(v, ['op', 'ref']) && id(v.ref) ? (structuredClone(v) as TabWire) : null
  if (record(v) && v.op === 'canUpload')
    return keys(v, ['op', 'ref', 'count']) && id(v.ref) && integer(v.count, 1, TAB_UPLOAD_FILES) ? (structuredClone(v) as TabWire) : null
  if (record(v) && v.op === 'attach')
    return keys(v, ['op', 'ref', 'files']) && id(v.ref) && list(v.files, TAB_UPLOAD_FILES, tabFile) ? (structuredClone(v) as TabWire) : null
  return parsePlain(v)
}
function parsePlain(v: unknown): TabPlain | null {
  if (!record(v)) return null
  let valid = false
  switch (v.op) {
    case 'observe':
    case 'back':
      valid = keys(v, ['op'])
      break
    case 'click':
      valid = keys(v, ['op', 'ref']) && id(v.ref)
      break
    case 'type':
      valid = keys(v, ['op', 'ref', 'text']) && id(v.ref) && string(v.text, 16384)
      break
    case 'select':
      valid =
        keys(v, ['op', 'ref', 'values']) &&
        id(v.ref) &&
        Array.isArray(v.values) &&
        v.values.length >= 1 &&
        v.values.length <= 32 &&
        v.values.every((x) => string(x, 1024))
      break
    case 'scroll':
      valid = keys(v, ['op', 'deltaY']) && integer(v.deltaY, -10000, 10000)
      break
    case 'wait':
      valid = keys(v, ['op', 'text', 'ms']) && integer(v.ms, 0, 10000) && (!Object.hasOwn(v, 'text') || string(v.text))
      break
    case 'steps':
      valid =
        keys(v, ['op', 'steps']) &&
        Array.isArray(v.steps) &&
        v.steps.length >= 1 &&
        v.steps.length <= TAB_STEPS_MAX &&
        v.steps.every((s) => record(s) && STEPS.has(s.op) && parsePlain(s) !== null) &&
        JSON.stringify(v.steps).length <= STEPS_CHARS
      break
  }
  return valid ? (structuredClone(v) as TabPlain) : null
}
const failures: Record<TabFailure, string> = {
  denied: 'The user did not allow use of this tab.',
  expired: 'No answer from the user in time.',
  interrupted: 'Tab access was interrupted.',
  stopped: 'The user stopped tab access.',
  closed: 'The tab was closed.',
  moved: 'The tab moved to another site. Ask the user to click the ZumiBot button there and send a new message.',
  ended: 'The panel connection ended.',
  stale: 'That reference is out of date. Use one from the latest page content, or observe again.',
  gone: 'The element is no longer visible.',
  covered: 'Another element covers this element.',
  protected: 'This field is protected.',
  disabled: 'This element is disabled.',
  waiting: 'The page is waiting. Ask the user to close any open dialog.',
  invalid: 'The tab command is invalid.',
  changed: 'A new page opened, so the remaining steps were not done.',
  slow: 'The page was too slow, so the remaining steps were not done.',
  newtab: 'This link opens a new tab, so it was not followed. Call tab_open with its reference.',
  address: 'Only https addresses can be opened.',
  access: 'Chrome gave no access to that site. The user has to press Allow in the side panel, and Allow again if Chrome asks.',
  outdated: "The user's ZumiBot extension cannot open tabs yet. Ask them to download it again in Settings, Chrome extension.",
  many: 'No more tabs can be opened in this reply.',
  load: 'The page did not load.',
  unavailable: 'Tab access is unavailable in this run.',
  notFileField:
    'This is no field for that many files. Use the reference of an element with the role "file"; a page may show it only after you click its upload button.',
  badFile: 'A file could not be read. Give the absolute path of a file on the computer ZumiBot runs on.',
  privateFile: 'ZumiBot keeps that file private: it cannot be uploaded.',
  bigFile: `The files are too large: at most ${TAB_UPLOAD_BYTES / 1024 / 1024} MB together.`,
  fileChanged: 'A file changed after the user was asked. Ask again once it is finished.',
  fileLost: 'The file did not reach the browser. Nothing was attached.',
  uploadDenied: 'The user did not allow this upload. Do not try it again unless they ask for it.',
  uploadExpired: 'No answer from the user about this upload in time. Nothing was attached.',
  old: "The user's ZumiBot extension is too old to upload files. Ask them to download it again in Settings, Chrome extension."
}
export function tabFailureText(code: TabFailure): string {
  return failures[code]
}
export function parseTabResult(v: unknown): TabResult | null {
  if (!record(v)) return null
  if (v.ok === false) {
    if (typeof v.code !== 'string' || !Object.hasOwn(failures, v.code)) return null
  } else if (v.ok !== true || Object.hasOwn(v, 'code')) return null
  if (!keys(v, ['ok', 'code', 'page', 'navigated', 'done', 'link'])) return null
  if (Object.hasOwn(v, 'link') && !string(v.link, 8192)) return null
  if (Object.hasOwn(v, 'navigated') && v.navigated !== true) return null
  if (Object.hasOwn(v, 'done')) {
    const one = (d: unknown): boolean =>
      record(d) &&
      keys(d, ['op', 'label']) &&
      (STEPS.has(d.op) || d.op === 'back' || d.op === 'upload') &&
      (!Object.hasOwn(d, 'label') || string(d.label))
    if (!Array.isArray(v.done) || v.done.length > TAB_STEPS_MAX || !v.done.every(one)) return null
  }
  if (Object.hasOwn(v, 'page')) {
    const p = v.page
    if (
      !record(p) ||
      !keys(p, ['path', 'title', 'text', 'elements']) ||
      !string(p.path) ||
      !string(p.title) ||
      !string(p.text) ||
      !Array.isArray(p.elements) ||
      p.elements.length > 400
    )
      return null
    if (
      !p.elements.every(
        (e) => record(e) && keys(e, ['ref', 'role', 'name', 'text']) && id(e.ref) && string(e.role) && string(e.name) && string(e.text)
      )
    )
      return null
  }
  // Count all strings, including names, paths and labels, against one budget.
  let chars = 0
  JSON.stringify(v, (_k, x: unknown) => {
    if (typeof x === 'string') chars += x.length
    return x
  })
  return chars <= 200000 ? (structuredClone(v) as unknown as TabResult) : null
}
