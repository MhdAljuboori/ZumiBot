import { afterEach, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openHandOver } from '../../src/core/workflows/handOver'
let dir: string
afterEach(async () => {
  if (dir) await fs.rm(dir, { recursive: true, force: true })
})
it('checks the entire list before reading and snapshots from open handles', async () => {
  dir = await fs.mkdtemp(join(tmpdir(), 'handover-'))
  await fs.writeFile(join(dir, 'a'), 'before')
  await expect(openHandOver(['a', 'missing'], dir, join(dir, 'attachments'), [])).rejects.toThrow()
  const held = await openHandOver(['a', 'a'], dir, join(dir, 'attachments'), [])
  try {
    // The real path: the temp folder is a short name on Windows runners and a link on macOS.
    expect(held.paths).toEqual([await fs.realpath(join(dir, 'a'))])
    for await (const f of held.files()) expect(f.bytes.toString()).toBe('before')
  } finally {
    await held.close()
  }
})
it('refuses private folders inside the working root', async () => {
  dir = await fs.mkdtemp(join(tmpdir(), 'handover-'))
  await fs.mkdir(join(dir, 'private'))
  await fs.writeFile(join(dir, 'private', 'secret'), 'secret')
  await expect(openHandOver(['private/secret'], dir, join(dir, 'attachments'), [join(dir, 'private')])).rejects.toThrow('outside')
})
it('refuses directories, oversized files and symlinks leaving the root', async () => {
  dir = await fs.mkdtemp(join(tmpdir(), 'handover-'))
  await fs.mkdir(join(dir, 'work'))
  await fs.writeFile(join(dir, 'outside'), 'outside')
  await expect(openHandOver(['.'], join(dir, 'work'), join(dir, 'attachments'), [])).rejects.toThrow('regular')
  const handle = await fs.open(join(dir, 'work', 'big'), 'w')
  await handle.truncate(26 * 1024 * 1024)
  await handle.close()
  await expect(openHandOver(['big'], join(dir, 'work'), join(dir, 'attachments'), [])).rejects.toThrow('size')
  if (process.platform !== 'win32') {
    await fs.symlink(join(dir, 'outside'), join(dir, 'work', 'link'))
    await expect(openHandOver(['link'], join(dir, 'work'), join(dir, 'attachments'), [])).rejects.toThrow('outside')
  }
})

const work = async (): Promise<string> => {
  dir = await fs.mkdtemp(join(tmpdir(), 'handover-'))
  await fs.mkdir(join(dir, 'work'))
  await fs.mkdir(join(dir, 'data'))
  return join(dir, 'work')
}

it("takes the chat's own attachments, though they lie in the hidden data folder", async () => {
  const root = await work()
  const own = join(dir, 'data', 'attachments', 'c1')
  await fs.mkdir(own, { recursive: true })
  await fs.mkdir(join(dir, 'data', 'attachments', 'c2'))
  await fs.writeFile(join(own, 'mine.png'), 'x')
  await fs.writeFile(join(dir, 'data', 'attachments', 'c2', 'theirs.png'), 'x')
  const held = await openHandOver([join(own, 'mine.png')], root, own, [join(dir, 'data')])
  await held.close()
  expect(held.paths).toHaveLength(1)
  await expect(openHandOver([join(dir, 'data', 'attachments', 'c2', 'theirs.png')], root, own, [join(dir, 'data')])).rejects.toThrow(
    'outside'
  )
})

it.skipIf(process.platform === 'win32')('refuses a hard link to a private file and a folder link leading out', async () => {
  const root = await work()
  await fs.writeFile(join(dir, 'data', 'vault.json'), 'secret')
  await fs.link(join(dir, 'data', 'vault.json'), join(root, 'innocent.json'))
  await fs.symlink(join(dir, 'data'), join(root, 'sub'))
  for (const path of ['innocent.json', 'sub/vault.json', '../data/vault.json'])
    await expect(openHandOver([path], root, join(dir, 'none'), [join(dir, 'data')])).rejects.toThrow('outside')
})

it('refuses more than 10 files and a missing working folder in plain words', async () => {
  const root = await work()
  await expect(
    openHandOver(
      Array.from({ length: 11 }, (_, i) => `${i}`),
      root,
      dir,
      []
    )
  ).rejects.toThrow('1 to 10 files')
  await expect(openHandOver(['a'], join(dir, 'gone'), dir, [])).rejects.toThrow("This chat's folder is gone")
})
