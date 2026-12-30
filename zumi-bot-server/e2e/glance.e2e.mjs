// End-to-end check of Glance in the built server + web UI (VPS mode) against the FAKE claude: the /glance page, the app
// badge, sign-in's return, Settings › Phone widget and GET /api/glance. Usage: npm run e2e:glance   (builds first)
//
// Nothing in ~/.claude is touched (the harness gives the server a throwaway HOME, agents dir and data dir), and the server
// and Chrome are stopped in `finally`. ZUMIBOT_E2E_SHOTS=<dir> also saves screenshots at phone size, in both themes.
// DOM hooks (data-testid): glance-page, glance-numbers (+ data-status), glance-row, glance-close, settings-widget,
//   widget-name, widget-create, widget-token, widget-done, widget-script, widget-row, approval-allow-once.
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { start } from './harness.mjs'

const T = 15_000
const SHOTS = process.env.ZUMIBOT_E2E_SHOTS
const AGENT = 'e2e-glance-agent'
const SID = '3b1f5c2a-9d4e-4f60-8a71-b2c3d4e5f608'
const tid = (id) => `[data-testid="${id}"]`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ok = (m) => console.log(`ok ${m}`)
function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`)
}
async function until(fn, what) {
  const end = Date.now() + T
  let last
  while (Date.now() < end) {
    last = await fn()
    if (last === true) return
    await sleep(100)
  }
  throw new Error(`ASSERT FAILED: timed out waiting for ${what} (last: ${JSON.stringify(last)})`)
}

const root = await mkdtemp(join(tmpdir(), 'zumibot-e2e-glance-'))
let h = null
const timer = setTimeout(() => {
  console.error('overall timeout')
  process.exit(1)
}, 120_000)
try {
  const agentsDir = join(root, 'agents')
  await mkdir(agentsDir)
  await writeFile(
    join(agentsDir, `${AGENT}.md`),
    `---\nname: ${AGENT}\ndescription: Glance e2e.\nmodel: haiku\n---\nYou are a test agent.\n`
  )
  h = await start({
    mode: 'vps',
    fake: true,
    agentsDir,
    dataDir: join(root, 'data'),
    contextOptions: { viewport: { width: 375, height: 812 } }
  })
  await h.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: h.origin })
  // Chrome on Linux has no badge to look at: record what the page asks for.
  await h.context.addInitScript(() => {
    window.__badge = []
    navigator.setAppBadge = async (n) => void window.__badge.push(n)
    navigator.clearAppBadge = async () => void window.__badge.push(0)
  })
  const page = h.page
  const numbers = async (p = page) =>
    p.evaluate(() => {
      const el = document.querySelector('[data-testid="glance-numbers"]')
      return el && [el.dataset.status, ...[...el.querySelectorAll('dd')].map((d) => d.textContent)].join(' ')
    })
  const shot = async (name) => {
    if (!SHOTS) return
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme })
      await sleep(400) // the buttons' color transition
      await page.screenshot({ path: join(SHOTS, `${name}-${colorScheme}.png`) })
    }
  }

  await page.goto(`${h.origin}/glance`)
  await until(async () => (await numbers()) === 'live 0 0 $0.00', 'live zeros')
  await until(() => page.evaluate(() => window.__badge.at(-1) === 0), 'the badge to clear')
  await shot('empty')
  ok('the page opens at its address with live zeros, and the badge is cleared')

  const line = (o) => JSON.stringify(o)
  await writeFile(
    h.script,
    [
      line({ type: 'system', subtype: 'init', session_id: SID, model: 'claude-haiku-5-5', permissionMode: 'default' }),
      line({
        type: 'control_request',
        request_id: 'g1',
        request: {
          subtype: 'can_use_tool',
          tool_name: 'Bash',
          input: { command: 'echo SECRET-COMMAND' },
          description: 'card',
          decision_reason: 'x',
          tool_use_id: 'toolu_g1'
        }
      }),
      '#WAIT_RESPONSE g1',
      line({
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'Done.',
        session_id: SID,
        total_cost_usd: 1.5,
        usage: { input_tokens: 2, output_tokens: 2 },
        modelUsage: {
          'claude-haiku-5-5': { inputTokens: 2, outputTokens: 2, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 1.5 }
        }
      })
    ].join('\n') + '\n'
  )
  // A second tab does the work, so the page changes only through its live event.
  const other = await h.newPage()
  await other.goto(`${h.origin}/favicon.png`)
  const rpc = (method, ...args) =>
    other.evaluate(
      async ({ method, args }) => {
        const ws = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/ws`)
        await new Promise((res) => (ws.onopen = res))
        try {
          return await new Promise((res, rej) => {
            ws.onmessage = (e) => {
              const m = JSON.parse(e.data)
              if (m.id === 1) m.ok ? res(m.value) : rej(new Error(m.error))
            }
            ws.send(JSON.stringify({ id: 1, method, args }))
          })
        } finally {
          ws.close()
        }
      },
      { method, args }
    )
  const chat = await rpc('chats:create', AGENT, root)
  const turn = rpc('chats:send', chat.id, 'Hello', [])
  turn.catch(() => {})
  await page.bringToFront()
  await until(async () => /^live 1 1 /.test(await numbers()) || (await numbers()), 'one running, one waiting')
  await page.locator(tid('glance-row')).waitFor({ timeout: T })
  await until(() => page.evaluate(() => window.__badge.at(-1) === 1), 'the badge to read 1')
  await shot('waiting')
  ok('a waiting card shows live: numbers, row and badge')

  await page.goto(`${h.origin}/settings/widget`)
  await page.fill(tid('widget-name'), 'My phone')
  await page.click(tid('widget-create'))
  const token = await page.locator(tid('widget-token')).inputValue({ timeout: T })
  await page.locator(tid('widget-row')).waitFor({ timeout: T })
  await shot('settings')
  await page.click(tid('widget-script'))
  const script = await page.evaluate(() => navigator.clipboard.readText())
  assert(script.includes(`"${h.origin}"`) && !script.includes(token), 'the script names this server and holds no token')
  await page.click(tid('widget-done'))
  await page.reload()
  await page.locator(tid('widget-row')).waitFor({ timeout: T })
  assert(!(await page.content()).includes(token), 'the token is shown once')
  const file = join(h.dataDir ?? join(root, 'data'), 'glance-tokens.json')
  assert(!(await readFile(file, 'utf8')).includes(token), 'only the hash is stored')
  assert(((await stat(file)).mode & 0o777) === 0o600, 'the token file is 0600')
  ok('Settings makes a token, shows it once and copies a script without it')

  const get = (path, headers = {}) => fetch(h.origin + path, { headers, redirect: 'manual' })
  const bearer = { Authorization: `Bearer ${token}` }
  const res = await get('/api/glance', bearer)
  const body = await res.json()
  assert(res.status === 200 && res.headers.get('cache-control') === 'no-store', `status ${res.status}`)
  assert(Object.keys(body).sort().join() === 'at,currency,running,spentToday,v,waiting', `keys ${Object.keys(body)}`)
  assert(body.running === 1 && body.waiting === 1, `the endpoint says ${JSON.stringify(body)}`)
  assert((await get('/api/glance')).status === 401, 'no token is refused')
  assert((await get(`/api/glance?token=${token}`)).status === 401, 'a token in the address is refused')
  assert((await get('/', bearer)).status === 302, 'the token opens no page')
  const cookie = (await h.context.cookies()).map((c) => `${c.name}=${c.value}`).join('; ')
  assert((await get('/api/glance', { Cookie: cookie })).status === 401, 'a session is not a widget token')
  ok('the endpoint gives the same numbers, to its token only')

  await page.goto(`${h.origin}/glance`)
  await page.click(tid('glance-row'))
  await page.click(tid('approval-allow-once'))
  await turn
  await page.goto(`${h.origin}/glance`)
  await until(
    async () => (await numbers()) === 'live 0 0 $1.50' || (await numbers()),
    'nothing running or waiting, and the turn in the spend'
  )
  await until(() => page.evaluate(() => window.__badge.at(-1) === 0), 'the badge to clear again')
  ok('a row opens its chat; answering brings the counts down and the turn into the spend')

  const view = await rpc('glance:tokens')
  await rpc('glance:removeToken', view.tokens[0].id)
  assert((await get('/api/glance', bearer)).status === 401, 'a revoked token is refused at once')
  ok('revoking works at once')

  const fresh = await h.browser.newContext({ viewport: { width: 375, height: 812 } })
  const visitor = await fresh.newPage()
  await visitor.goto(`${h.origin}/glance`)
  const login = visitor.url()
  assert(new URL(login).pathname === '/login', `signed out lands on ${login}`)
  await visitor.fill('#password', h.creds.password)
  await visitor.fill('#code', h.creds.nextCode())
  await visitor.click('#submit')
  await visitor.waitForURL(`${h.origin}/glance`, { timeout: T })
  await fresh.close()
  ok('signing in returns to /glance')

  h.server.kill('SIGTERM')
  await until(async () => (await numbers()) === 'offline — — —' || (await numbers()), 'dashes once the server is gone')
  await shot('offline')
  ok('offline shows dashes, not the last numbers')
  assert(!h.output.join('').includes(token), 'no token in the server log')
  console.log('PASS glance')
} catch (e) {
  console.error(e)
  process.exitCode = 1
  if (h && SHOTS) await h.page.screenshot({ path: join(SHOTS, 'failure.png') }).catch(() => {})
} finally {
  clearTimeout(timer)
  await h?.stop().catch(() => {})
  await rm(root, { recursive: true, force: true })
}
