import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { releaseVersion, withJsonLd } from './src/jsonLd.ts'
import { pageUrl, sitemapXml } from './src/sitemap.ts'

const root = fileURLToPath(new URL('.', import.meta.url))

// Every root *.html is a page (vercel.json's cleanUrls drops the .html), so a new page needs no entry here. The home
// page keeps the input name `main`, which names its chunks.
const pages = readdirSync(root)
  .filter((f) => f.endsWith('.html'))
  .sort()
const input = Object.fromEntries(pages.map((f) => [f === 'index.html' ? 'main' : f.slice(0, -'.html'.length), join(root, f)]))

// sitemap.xml lists the same pages by their og:url; a page without one, or with a canonical that differs, fails the build.
const sitemap = (): Plugin => ({
  name: 'zumibot-sitemap',
  apply: 'build',
  generateBundle() {
    const urls = pages.map((f) => pageUrl(f, readFileSync(join(root, f), 'utf8')))
    this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemapXml(urls) })
  }
})

// The home page's structured data, with the version from release.json (the prebuild writes it; absent in a fresh checkout).
const structuredData = (): Plugin => ({
  name: 'zumibot-json-ld',
  apply: 'build',
  transformIndexHtml(html, ctx) {
    if (basename(ctx.filename) !== 'index.html') return html
    const release = join(root, 'src', 'release.json')
    return withJsonLd(html, releaseVersion(existsSync(release) ? readFileSync(release, 'utf8') : null))
  }
})

// The live CSP from vercel.json, so `vite preview` blocks what production would (an inline script, say).
const csp = (JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8')) as { headers: { headers: { key: string; value: string }[] }[] }).headers
  .flatMap((h) => h.headers)
  .find((h) => h.key === 'Content-Security-Policy')?.value

// `vite build --ssr src/prerender.tsx` is the build's second pass (package.json `build`, scripts/prerender.mjs): it only
// renders the pages, so it needs no sitemap or structured data, and public/ holds the release files, far too big to copy a second time.
export default defineConfig(({ isSsrBuild }) => ({
  plugins: isSsrBuild ? [react()] : [react(), sitemap(), structuredData()],
  build: isSsrBuild ? { copyPublicDir: false } : { rolldownOptions: { input } },
  preview: { headers: csp ? { 'Content-Security-Policy': csp } : {} }
}))
