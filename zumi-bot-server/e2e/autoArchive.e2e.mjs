// End-to-end check of Auto-archive in the built server + web UI against the FAKE claude: no real CLI turn is ever sent,
// so no login or quota is used. Usage: npm run e2e:auto-archive   (builds first)
//
// Hard rules enforced here:
//  - nothing in ~/.claude or the real data folder is touched: the harness gives the server a throwaway HOME, agents dir,
//    data dir and vault key file;
//  - only the mkdtemp dirs created here (plus the harness's own temp root) are ever deleted, in `finally`;
//  - the server and Chrome started here are stopped in `finally`; overall timeout 2 min.
// The chats are made over a raw /ws RPC, then aged by editing chats.json while the server is down.
//
// DOM hooks relied on (data-testid): agent-row (+ data-agent-name), auto-archive, archived-open, archived-row
//   (+ data-chat-id), archived-auto, archived-note, archived-unarchive.
// Stored state read: <dataDir>/chats.json (archivedAt, unarchivedAt, autoArchived, updatedAt), <dataDir>/settings.json.

import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pickOption, selectValue, start, unexpectedErrors } from './harness.mjs'

const AGENT = 'e2e-quiet-agent'
const OTHER = 'e2e-quiet-other'
const DAY = 86_400_000
const T = 15_000
const SHOTS = process.env.SHOTS_DIR // set to keep screenshots

let h = null
const made = []
const t0 = Date.now()
const ok = (m) => console.log(`ok ${m}  [${((Date.now() - t0) / 1000).toFixed(1)}s]`)
function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const tid = (id) => `[data-testid="${id}"]`
const chatsFile = () => join(h.dataDir, 'chats.json')
const metaOf = async (id) => JSON.parse(await readFile(chatsFile(), 'utf8')).chats.find((c) => c.id === id)
const archived = (m) => (m.archivedAt ?? 0) > (m.unarchivedAt ?? 0)
const shot = async (page, name) => SHOTS && page.screenshot({ path: join(SHOTS, `${name}.png`) })

async function waitFor(fn, timeout, what) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (await fn()) return
    await sleep(100)
  }
  throw new Error(`ASSERT FAILED: timed out after ${timeout} ms waiting for ${what}`)
}

const rpc = (page, method, ...args) =>
  page.evaluate(
    async ({ method, args }) => {
      const ws = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/ws`)
      await new Promise((res, rej) => ((ws.onopen = res), (ws.onerror = () => rej(new Error('the socket did not open')))))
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

async function main() {
  const mk = async (n) => (made.push(await mkdtemp(join(tmpdir(), `zumibot-e2e-quiet-${n}-`))), made.at(-1))
  const top = await mk('repo')
  const folder = await mk('folder')
  const dataDir = await mk('data')
  const agentsDir = await mk('agents')
  const repo = join(top, 'site')
  const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', ...a], { cwd, stdio: 'pipe' })
  git(top, 'init', '-q', repo)
  await writeFile(join(repo, 'a.txt'), 'a\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-qm', 'first')
  for (const name of [AGENT, OTHER])
    await writeFile(
      join(agentsDir, `${name}.md`),
      `---\nname: ${name}\ndescription: Quiet e2e agent.\nmodel: haiku\n---\nYou are a test agent.\n`
    )

  h = await start({ fake: true, dataDir, agentsDir })
  h.dataDir ??= dataDir
  const page = h.page
  const agentRow = page.locator(`${tid('agent-row')}[data-agent-name="${AGENT}"]`)
  await agentRow.waitFor({ timeout: 30_000 })

  // 1. seven chats, all then made 40 days old
  const make = async (title, cwd = folder) => {
    const c = await rpc(page, 'chats:create', AGENT, cwd)
    await rpc(page, 'chats:rename', c.id, title)
    return c.id
  }
  const quiet = await make('Quiet plan')
  const pinned = await make('Pinned plan')
  const unread = await make('Unread plan')
  const reminded = await make('Reminded plan')
  const recent = await make('Recent plan')
  const room = (await rpc(page, 'chats:createGroup', [AGENT, OTHER], folder, '')).id
  await rpc(page, 'app:setWorktreeFolder', repo, true)
  const clean = await make('Clean worktree', repo)
  const dirty = await make('Dirty worktree', repo)
  const cleanRoot = (await metaOf(clean)).worktree?.root
  const dirtyRoot = (await metaOf(dirty)).worktree?.root
  assert(cleanRoot && dirtyRoot && cleanRoot !== dirtyRoot, 'the repo chats got no worktrees of their own')
  await writeFile(join(dirtyRoot, 'unsaved.txt'), 'work\n')
  await rpc(page, 'sidebar:save', { sections: [], unassigned: [], pinned: [pinned] })
  await rpc(page, 'reminders:add', {
    text: 'look again',
    when: 'tomorrow at 9:00',
    target: { kind: 'chat', chatId: reminded },
    via: 'message',
    timeZone: 'UTC'
  })
  await page.goto('about:blank') // nobody looks at any of them
  h.server.kill('SIGTERM')
  await waitFor(() => h.server.exitCode !== null || h.server.signalCode !== null, 15_000, 'the server to stop')
  const old = Date.now() - 40 * DAY
  const index = JSON.parse(await readFile(chatsFile(), 'utf8'))
  for (const c of index.chats) {
    if (c.id === recent) continue
    Object.assign(c, { createdAt: old, updatedAt: old, seenAt: old })
    if (c.id === unread) c.replyAt = old + 1000
  }
  await writeFile(chatsFile(), JSON.stringify(index))
  await h.restartServer()
  await page.goto(h.origin)
  await agentRow.waitFor({ timeout: 30_000 })
  const all = { quiet, pinned, unread, reminded, recent, room, clean, dirty }
  const went = async () => {
    const out = []
    for (const [name, id] of Object.entries(all)) if (archived(await metaOf(id))) out.push(name)
    return out.join(' ')
  }
  ok('eight chats, seven of them 40 days old')

  // 2. off by default; picking 30 days counts first and asks, and Cancel changes nothing
  await page.goto(`${h.origin}/settings/general`)
  const select = page.locator(tid('auto-archive'))
  await waitFor(async () => (await selectValue(select)) === '0', T, 'Auto-archive to show Off')
  await select.scrollIntoViewIfNeeded()
  await pickOption(select, '30')
  const dialog = page.locator('[role="dialog"]')
  await dialog.filter({ hasText: 'Archive 3 quiet chats?' }).waitFor({ timeout: T })
  await shot(page, 'confirm')
  await dialog.locator('button', { hasText: 'Cancel' }).click()
  await waitFor(async () => (await selectValue(select)) === '0', T, 'Cancel to go back to Off')
  assert((await rpc(page, 'app:getAutoArchive')) === 0, 'Cancel saved the choice')
  assert((await went()) === '', `Cancel archived ${await went()}`)
  ok('30 days asks about 3 chats first; Cancel leaves it Off and archives nothing')

  // 3. confirmed: exactly those three go, a second page follows the choice
  const second = await h.newPage()
  await second.goto(`${h.origin}/settings/general`)
  await waitFor(async () => (await selectValue(second.locator(tid('auto-archive')))) === '0', T, 'the second page to show Off')
  await pickOption(select, '30')
  await dialog.locator('button', { hasText: 'Archive 3 chats' }).click()
  await waitFor(async () => (await went()) === 'quiet room clean', T, 'the quiet chat, the room and the clean worktree chat to go')
  await waitFor(async () => (await selectValue(second.locator(tid('auto-archive')))) === '30', T, 'the second page to follow')
  await second.close()
  const m = await metaOf(quiet)
  assert(m.updatedAt === old, 'archiving moved updatedAt')
  assert(m.autoArchived?.days === 30 && m.autoArchived.at === m.archivedAt, `the mark is ${JSON.stringify(m.autoArchived)}`)
  await waitFor(() => !existsSync(cleanRoot), T, "the clean chat's worktree folder to be removed")
  assert(existsSync(join(dirtyRoot, 'unsaved.txt')), 'uncommitted work is gone')
  await sleep(500)
  assert((await went()) === 'quiet room clean', `also archived: ${await went()}`)
  ok('confirmed: exactly those 3 go, updatedAt stays, the clean worktree is released, the dirty one kept')

  // 4. Archived says why; Unarchive works, restarts the clock, and a manual archive has no such line
  const row = (id) => page.locator(`${tid('archived-row')}[data-chat-id="${id}"]`)
  const line = 'Archived automatically after 30 quiet days'
  await page.goto(`${h.origin}/archived/${quiet}`)
  await row(quiet).locator(tid('archived-auto')).filter({ hasText: line }).waitFor({ timeout: T })
  await page
    .locator(tid('archived-note'))
    .filter({ hasText: `${line}. Sending a message brings it back.` })
    .waitFor({ timeout: T })
  await shot(page, 'archived')
  await page.locator(tid('archived-unarchive')).click()
  await waitFor(async () => !archived(await metaOf(quiet)), T, 'Unarchive to bring it back')
  await page.goto('about:blank')
  await page.goto(`${h.origin}/settings/general`)
  await waitFor(async () => (await selectValue(select)) === '30', T, 'the choice after a reload')
  assert((await rpc(page, 'app:countAutoArchive', 7)) === 0, 'an unarchived chat counts as quiet at once')
  await pickOption(select, '7')
  await waitFor(async () => (await rpc(page, 'app:getAutoArchive')) === 7, T, '7 days to be saved')
  assert((await dialog.count()) === 0, 'a choice that archives nothing asked anyway')
  await rpc(page, 'chats:archive', quiet, true)
  await page.goto(`${h.origin}/archived`)
  await row(quiet).waitFor({ timeout: T })
  await row(room).locator(tid('archived-auto')).filter({ hasText: line }).waitFor({ timeout: T })
  assert((await row(quiet).locator(tid('archived-auto')).count()) === 0, 'a manual archive shows the automatic line')
  ok('the list and the note say why, with the days of then; Unarchive restarts the clock; a manual archive has no such line')

  // 5. opening a chat restarts its clock: the dirty one, cleaned but just opened, is no longer due
  await rm(join(dirtyRoot, 'unsaved.txt'))
  assert((await rpc(page, 'app:countAutoArchive', 7)) === 1, 'the cleaned worktree chat is not due')
  await page.goto(`${h.origin}/chat/${dirty}`)
  await waitFor(async () => ((await metaOf(dirty)).seenAt ?? 0) > old, T, 'the open to move seenAt')
  await page.goto('about:blank')
  await page.goto(`${h.origin}/settings/general`)
  await settingsUp(page)
  assert((await rpc(page, 'app:countAutoArchive', 7)) === 0, 'an opened chat is still due')
  ok('opening a read chat restarts its quiet time')

  const bad = unexpectedErrors(h.errors, [])
  assert(bad.length === 0, `unexpected console/server errors:\n${bad.join('\n')}`)
  ok('no unexpected console or server errors')
}

/** The settings page is up, so an RPC can go over its origin. */
const settingsUp = (page) => page.locator(tid('auto-archive')).waitFor({ timeout: T })

const timer = setTimeout(() => {
  console.error('FAIL overall timeout')
  void h?.stop().finally(() => process.exit(1))
}, 2 * 60_000)
timer.unref()

let failed = false
try {
  await main()
} catch (err) {
  failed = true
  console.error(`FAIL ${err instanceof Error ? err.message : err}`)
} finally {
  await h?.stop().catch(() => {})
  for (const d of made) await rm(d, { recursive: true, force: true }).catch(() => {})
}
console.log(failed ? 'e2e:auto-archive FAILED' : 'e2e:auto-archive passed')
process.exit(failed ? 1 : 0)
