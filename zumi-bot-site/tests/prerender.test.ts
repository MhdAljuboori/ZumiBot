import { describe, expect, it } from 'vitest'
import { readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bobTiming } from '../src/Bot.tsx'
import { PAGES, renderPage } from '../src/prerender.tsx'
import { fillRoot } from '../src/prerenderHtml.ts'
import { SCENES } from '../src/showcase.ts'

const site = join(dirname(fileURLToPath(import.meta.url)), '..')

// The page's words as a crawler reads them: no tags, React's text separators or entities.
const textOf = (html: string): string =>
  html
    .replace(/<!--.*?-->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')

describe('prerendered pages', () => {
  it('cover every root html page, which the build would otherwise fail on', () => {
    const files = readdirSync(site).filter((f) => f.endsWith('.html'))
    expect(Object.keys(PAGES).sort()).toEqual(files.sort())
  })

  it('home holds the hero headline and every section, with its text', () => {
    const html = renderPage('index.html')
    expect(html).toContain('<h1>Chat with your Claude Code agents, alone or together.</h1>')
    const text = textOf(html)
    expect(text).toContain('Your Claude Code setup, working as a team.')
    expect(text).toContain('ZumiBot is a free chat app for Claude Code agents that you run yourself')
    expect(text).toContain('Or keep it on a server.')
    for (const id of SCENES) expect(html).toContain(`data-scene="${id}"`)
    expect(html.match(/<h2\b/g)?.length ?? 0).toBeGreaterThanOrEqual(SCENES.length)
  })

  it('sponsor holds its headline and the ways to help', () => {
    const text = textOf(renderPage('sponsor.html'))
    expect(text).toContain('Help keep ZumiBot going.')
    expect(text).toContain('Other ways to help')
  })

  it('render the same markup every time, so hydration never sees a random value', () => {
    for (const file of Object.keys(PAGES)) expect(renderPage(file)).toBe(renderPage(file))
  })

  it('hold no script, which the CSP would block', () => {
    for (const file of Object.keys(PAGES)) expect(renderPage(file)).not.toMatch(/<script\b/i)
  })
})

describe('fillRoot', () => {
  const page = '<head></head><body><div id="root"></div><script type="module" src="/a.js"></script></body>'

  it('puts the body into the empty root and leaves the rest', () => {
    expect(fillRoot('x.html', page, '<p>Cost: $5 &amp; $&</p>')).toBe(
      '<head></head><body><div id="root"><p>Cost: $5 &amp; $&</p></div><script type="module" src="/a.js"></script></body>'
    )
  })

  it('moves style attributes, which the CSP blocks, to data-style for mount.ts', () => {
    const out = fillRoot('x.html', page, '<svg style="--bob-delay:-0.4s"><path style="animation-delay:.2s"></path></svg><p>a style=&quot;b&quot;</p>')
    expect(out).toContain('<svg data-style="--bob-delay:-0.4s"><path data-style="animation-delay:.2s"></path></svg>')
    expect(out).toContain('<p>a style=&quot;b&quot;</p>')
    expect(out).not.toMatch(/\sstyle="/)
  })

  it('fails on a missing, filled or doubled root, an empty render, or a script', () => {
    expect(() => fillRoot('x.html', '<body></body>', '<p>a</p>')).toThrow('x.html: needs exactly one empty')
    expect(() => fillRoot('x.html', '<div id="root"><p>a</p></div>', '<p>a</p>')).toThrow('needs exactly one empty')
    expect(() => fillRoot('x.html', '<div id="root"></div><div id="root"></div>', '<p>a</p>')).toThrow('needs exactly one empty')
    expect(() => fillRoot('x.html', page, ' ')).toThrow('rendered nothing')
    expect(() => fillRoot('x.html', page, '<p>a</p><script>alert(1)</script>')).toThrow('holds a <script>')
  })
})

describe('bobTiming', () => {
  it('is the same for an id every time, within the app’s range, and differs between icons', () => {
    expect(bobTiming('_r_1_')).toEqual(bobTiming('_r_1_'))
    const all = ['_r_1_', '_r_2_', '_r_3_', '_r_a_', '_r_b_'].map(bobTiming)
    for (const t of all) {
      expect(Number.parseFloat(t.duration)).toBeGreaterThanOrEqual(0.9)
      expect(Number.parseFloat(t.duration)).toBeLessThanOrEqual(1.5)
      expect(Number.parseFloat(t.delay)).toBeLessThanOrEqual(0)
      expect(Number.parseFloat(t.delay)).toBeGreaterThanOrEqual(-1)
    }
    expect(new Set(all.map((t) => t.duration)).size).toBeGreaterThan(1)
  })
})
