// Last step of `npm run build`: writes each page's rendered body into its built HTML in dist/, so crawlers that run no
// script (AI search bots, link previews) read the page text instead of an empty root. The browser then hydrates it.
// dist-ssr/ is the server-side pass of the same build (vite build --ssr src/prerender.tsx), removed once used.
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const site = fileURLToPath(new URL('..', import.meta.url))
const dist = join(site, 'dist')
const ssrDir = join(site, 'dist-ssr')
const { PAGES, fillRoot, renderPage } = await import(join(ssrDir, 'prerender.js'))

for (const file of readdirSync(dist).filter((f) => f.endsWith('.html'))) {
  if (!(file in PAGES)) throw new Error(`prerender: ${file} has no component in PAGES (src/prerender.tsx)`)
  const path = join(dist, file)
  writeFileSync(path, fillRoot(file, readFileSync(path, 'utf8'), renderPage(file)))
  console.log(`prerender: ${file}`)
}
rmSync(ssrDir, { recursive: true, force: true })
