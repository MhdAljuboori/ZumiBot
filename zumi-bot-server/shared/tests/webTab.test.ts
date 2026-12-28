import { describe, it, expect } from 'vitest'
import { openTarget, parseTabCommand, parseTabOffer, parseTabResult, parseTabWire, siteOrigins } from '../src/webTab'
import { panelMessage, shellMessage } from '../src/webPanel'
describe('tab contract', () => {
  const commands = [
    { op: 'observe' },
    { op: 'back' },
    { op: 'click', ref: '1' },
    { op: 'type', ref: '1', text: '' },
    { op: 'select', ref: '1', values: ['x'] },
    { op: 'scroll', deltaY: -10000 },
    { op: 'wait', ms: 10000, text: 'ready' },
    {
      op: 'steps',
      steps: [
        { op: 'type', ref: '1', text: '' },
        { op: 'click', ref: '2' }
      ]
    }
  ]
  it.each(commands)('round trips $op', (c) => expect(parseTabCommand(c)).toEqual(c))
  it.each([
    { op: 'observe', extra: true },
    { op: 'eval' },
    { op: 'type', ref: '1', text: 'x'.repeat(16385) },
    { op: 'wait', ms: 10001 },
    { op: 'click' },
    { op: 'click', ref: '1', stamp: {} },
    { op: 'steps', steps: [] },
    { op: 'steps', steps: Array(9).fill({ op: 'click', ref: '1' }) },
    { op: 'steps', steps: [{ op: 'back' }] },
    { op: 'steps', steps: [{ op: 'steps', steps: [{ op: 'click', ref: '1' }] }] },
    { op: 'steps', steps: Array(3).fill({ op: 'type', ref: '1', text: 'x'.repeat(16000) }) },
    { op: 'scroll', deltaY: 0.5 },
    { op: 'select', ref: '1', values: [] }
  ])('rejects invalid command %j', (c) => expect(parseTabCommand(c)).toBeNull())
  it('keeps paths on the server and tickets off the agent', () => {
    const asked = { op: 'upload', ref: '1', paths: ['/a.mp4'] }
    const file = { name: 'a.mp4', mime: 'video/mp4', size: 3, ticket: 'x'.repeat(43) }
    const told = { op: 'attach', ref: '1', files: [file] }
    const look = { op: 'canUpload', ref: '1', count: 1 }
    expect(parseTabCommand(asked)).toEqual(asked)
    expect(parseTabWire(asked)).toBeNull()
    for (const c of [told, look]) {
      expect(parseTabWire(c)).toEqual(c)
      expect(parseTabCommand(c)).toBeNull()
    }
    for (const paths of [[], [''], Array(6).fill('/a')]) expect(parseTabCommand({ ...asked, paths })).toBeNull()
    for (const f of [
      { ...file, path: '/a.mp4' },
      { ...file, ticket: 'x' },
      { ...file, size: -1 }
    ])
      expect(parseTabWire({ ...told, files: [f] })).toBeNull()
    expect(parseTabCommand({ op: 'steps', steps: [asked] })).toBeNull()
  })
  const offer = { key: '12345678-1234-4234-8234-123456789abc', origin: 'https://example.com' }
  it('accepts origin-only offers', () => {
    expect(parseTabOffer(offer)).toEqual(offer)
    for (const origin of ['https://example.com/', 'https://example.com/path', 'file:///tmp/a', 'https://example.com?secret'])
      expect(parseTabOffer({ ...offer, origin })).toBeNull()
    expect(parseTabOffer({ ...offer, key: 'no' })).toBeNull()
  })
  it('bounds and validates results', () => {
    const page = { path: '/', title: 'Title', text: 'Page', elements: [] }
    expect(parseTabResult({ ok: true, page })).toEqual({ ok: true, page })
    expect(parseTabResult({ ok: true, page: { ...page, text: 'x'.repeat(200001) } })).toBeNull()
    expect(
      parseTabResult({ ok: true, page: { ...page, elements: Array(401).fill({ ref: '1', role: '', name: '', text: '' }) } })
    ).toBeNull()
    expect(parseTabResult({ ok: false, code: 'unknown' })).toBeNull()
    const done = [{ op: 'click', label: 'Save' }, { op: 'wait' }]
    for (const r of [
      { ok: true, done, navigated: true, page },
      { ok: false, code: 'stale', done, page }
    ])
      expect(parseTabResult(r)).toEqual(r)
    for (const r of [
      { ok: true, code: 'stale' },
      { ok: true, done: [{ op: 'eval' }] },
      { ok: true, done: Array(9).fill({ op: 'wait' }) }
    ])
      expect(parseTabResult(r)).toBeNull()
  })
  it('validates messages', () => {
    expect(panelMessage({ type: 'tab-run', key: offer.key, id: 'command', command: commands[0] })).not.toBeNull()
    expect(panelMessage({ type: 'tab-run', key: offer.key, id: 'command', command: { op: 'eval' } })).toBeNull()
    expect(shellMessage({ type: 'tab', offer })).toEqual({ type: 'tab', offer })
    expect(shellMessage({ type: 'tab', offer: null })).toEqual({ type: 'tab', offer: null })
    expect(shellMessage({ type: 'tab-result', id: 'command', result: { ok: false, code: 'eval' } })).toBeNull()
    expect(shellMessage({ type: 'tab-ended', key: offer.key, code: 'denied' })).toBeNull()
  })
})

describe('opening a tab', () => {
  const key = '12345678-1234-4234-8234-123456789abc'
  it('takes an address or a reference, never both', () => {
    for (const c of [
      { op: 'open', url: 'https://example.com/a?b=1' },
      { op: 'open', ref: 'kqz1' },
      { op: 'use', tab: 1 }
    ]) {
      expect(parseTabCommand(c)).toEqual(c)
      expect(parseTabWire(c)).toBeNull()
    }
    // The server's own question: the shell answers it, no agent may ask it.
    expect(parseTabWire({ op: 'link', ref: 'kqz1' })).toEqual({ op: 'link', ref: 'kqz1' })
    expect(parseTabCommand({ op: 'link', ref: 'kqz1' })).toBeNull()
    for (const c of [{ op: 'open' }, { op: 'open', url: 'https://a.com', ref: 'kqz1' }, { op: 'use', tab: 0 }, { op: 'use' }])
      expect(parseTabCommand(c)).toBeNull()
    expect(parseTabCommand({ op: 'steps', steps: [{ op: 'open', url: 'https://a.com' }] })).toBeNull()
  })
  it('opens only what Chrome can let us into: https, or this computer', () => {
    expect(openTarget('https://example.com/a')?.origin).toBe('https://example.com')
    expect(openTarget('http://localhost:4200/')?.origin).toBe('http://localhost:4200')
    for (const u of [
      'http://example.com',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'https://u:p@example.com',
      'example.com',
      'chrome://x'
    ])
      expect(openTarget(u)).toBeNull()
  })
  it('counts a site and its www twin as one, and nothing else', () => {
    expect(siteOrigins('https://example.com')).toEqual(['https://example.com', 'https://www.example.com'])
    expect(siteOrigins('https://www.example.com')).toEqual(['https://www.example.com', 'https://example.com'])
    expect(siteOrigins('https://app.example.com')).toEqual(['https://app.example.com'])
    expect(siteOrigins('http://127.0.0.1:8080')).toHaveLength(1)
    expect(siteOrigins('http://localhost:4200')).toEqual(['http://localhost:4200'])
  })
  it('checks the messages, and an offer that says new tabs work', () => {
    const open = { type: 'tab-open', key, id: 'c', url: 'https://example.com/a', agent: 'A' }
    expect(panelMessage(open)).toEqual(open)
    expect(panelMessage({ ...open, url: 'http://example.com' })).toBeNull()
    expect(panelMessage({ type: 'tab-access', origin: 'https://example.com' })).not.toBeNull()
    expect(panelMessage({ type: 'tab-access', origin: 'https://example.com/a' })).toBeNull()
    expect(shellMessage({ type: 'tab-opens' })).toEqual({ type: 'tab-opens' })
    const offer = { key, origin: 'https://example.com', opens: true }
    expect(parseTabOffer(offer)).toEqual(offer)
    expect(parseTabOffer({ ...offer, opens: 'yes' })).toBeNull()
    expect(parseTabResult({ ok: true, link: 'https://example.com/x' })).toEqual({ ok: true, link: 'https://example.com/x' })
    // Only the server says these were done.
    expect(parseTabResult({ ok: true, done: [{ op: 'open', label: 'x' }] })).toBeNull()
  })
})
