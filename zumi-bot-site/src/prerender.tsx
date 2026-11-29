// Entry of the build's server-side pass (package.json `build`), run by scripts/prerender.mjs. Server code only: it is
// never part of a browser bundle, so it alone may list every page.
import type { ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { App } from './App.tsx'
import { pageTree } from './pageTree.tsx'
import { SponsorPage } from './SponsorPage.tsx'

export { fillRoot } from './prerenderHtml.ts'

// Every root *.html page and the component its entry mounts (main.tsx, sponsorMain.tsx). tests/prerender.test.ts
// fails when a page is missing here.
export const PAGES: Readonly<Record<string, ComponentType>> = {
  'index.html': App,
  'sponsor.html': SponsorPage
}

/** A page's body HTML, as its entry hydrates it. Browser-only values (system, theme) start neutral, see useVisitor. */
export function renderPage(file: string): string {
  const Page = PAGES[file]
  if (!Page) throw new Error(`${file}: no component in PAGES (src/prerender.tsx)`)
  return renderToString(pageTree(Page))
}
