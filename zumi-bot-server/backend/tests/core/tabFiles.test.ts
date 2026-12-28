import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { TAB_UPLOAD_BYTES } from '@zumibot/shared/webTab'
import { TabFiles } from '../../src/core/webtab/tabFiles'

let dir: string, files: TabFiles
beforeEach(async () => {
  dir = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'zumibot-tab-files-')))
  await fs.mkdir(join(dir, 'keys'))
  await fs.writeFile(join(dir, 'keys', 'key'), 'secret')
  await fs.writeFile(join(dir, 'vault.json'), 'vault')
  files = new TabFiles([join(dir, 'keys'), join(dir, 'vault.json')])
})
afterEach(() => fs.rm(dir, { recursive: true, force: true }))
const code = async (...paths: string[]) => {
  const r = await files.open(paths)
  if ('code' in r) return r.code
  await r.close()
  return r.shown
}

it('shows the file a link leads to', async () => {
  await fs.writeFile(join(dir, 'real.txt'), 'abc')
  await fs.symlink(join(dir, 'real.txt'), join(dir, 'holiday.png'))
  expect(await code(join(dir, 'holiday.png'))).toEqual([{ path: join(dir, 'real.txt'), size: 3 }])
})
it('never opens what ZumiBot keeps private, by a link or a second name either', async () => {
  await fs.symlink(join(dir, 'keys'), join(dir, 'soft'))
  await fs.link(join(dir, 'keys', 'key'), join(dir, 'hard-key'))
  await fs.link(join(dir, 'vault.json'), join(dir, 'hard-vault'))
  for (const p of ['keys/key', 'vault.json', 'soft/key', 'hard-key', 'hard-vault', 'keys/../keys/key'])
    expect(await code(`${dir}/${p}`), p).toBe('privateFile')
})
it('takes only readable files with a whole path, up to the limit together', async () => {
  for (const p of ['a.txt', join(dir, 'none'), dir, `~/${'none'.repeat(5)}`]) expect(await code(p), p).toBe('badFile')
  for (const n of ['a', 'b']) {
    const h = await fs.open(join(dir, n), 'w')
    await h.truncate(TAB_UPLOAD_BYTES / 2 + 1)
    await h.close()
  }
  expect(await code(join(dir, 'a'))).toHaveLength(1)
  expect(await code(join(dir, 'a'), join(dir, 'b'))).toBe('bigFile')
})
