import { afterEach, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { AttachmentStore } from '../../src/core/attachments/attachmentStore'
import { AutomationFiles } from '../../src/core/attachments/automationFiles'

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs) await fs.rm(dir, { recursive: true, force: true })
})
it('resolves authoritative records, stages copies, prunes and sweeps only automation folders', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'automation-files-'))
  dirs.push(dir)
  const store = new AttachmentStore(dir, randomUUID)
  const files = new AutomationFiles(store)
  const staged = await store.stageBytes('real.txt', Buffer.from('hello'))
  if (!staged.ok) throw new Error(staged.error)
  const [record] = await files.resolve('routine-one', [{ ...staged.attachment, name: 'lie', size: 0 }])
  expect(record).toEqual(staged.attachment)
  const ids = await files.stage('routine-one', [record!])
  expect(await store.stagedFile(ids[0]!)).not.toBeNull()
  await expect(files.resolve('routine-one', [{ ...record!, id: 'gone' }])).rejects.toThrow('Attach it again')
  await fs.mkdir(join(dir, 'chat'))
  await fs.mkdir(join(dir, 'todos'))
  await files.prune('routine-one', [])
  expect(await store.record('routine-one', record!.id)).toBeNull()
  await files.sweep({ routines: [], workflows: [], runs: [] })
  expect(await store.keys()).toEqual(expect.arrayContaining(['chat', 'todos']))
  expect(await store.keys()).not.toContain('routine-one')
})
it('a failed stage discards earlier copies and a corrupt owner list prevents sweeping that kind', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'automation-files-'))
  dirs.push(dir)
  const store = new AttachmentStore(join(dir, 'attachments'), randomUUID)
  const files = new AutomationFiles(store)
  const result = await store.stageBytes('a.txt', Buffer.from('a'))
  if (!result.ok) throw new Error(result.error)
  await files.resolve('routine-one', [result.attachment])
  await expect(files.stage('routine-one', [result.attachment, { ...result.attachment, id: 'gone' }])).rejects.toThrow('gone')
  expect(await fs.readdir(join(dir, 'attachments', '.staged'))).toEqual([])
  await fs.writeFile(join(dir, 'routines.json'), '{bad')
  await files.sweepStoredOwners(dir)
  expect(await store.keys()).toContain('routine-one')
})

it('stages twelve images but inlines only the first ten', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'automation-files-'))
  dirs.push(dir)
  const store = new AttachmentStore(dir, randomUUID)
  const files = new AutomationFiles(store)
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex')
  const records = []
  for (let i = 0; i < 12; i++) {
    const result = await store.stageBytes('same.png', png)
    if (!result.ok) throw new Error(result.error)
    records.push(result.attachment)
  }
  await files.resolve('routine-one', records)
  const ids = await files.stage('routine-one', records)
  const staged = await store.commit('chat', ids)
  expect(staged).toHaveLength(12)
  expect(staged.filter((a) => a.kind === 'image')).toHaveLength(10)
})

it('a refused resolve leaves every upload staged', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'automation-files-'))
  dirs.push(dir)
  const store = new AttachmentStore(dir, randomUUID)
  const a = await store.stageBytes('a.txt', Buffer.from('a'))
  if (!a.ok) throw new Error(a.error)
  const files = new AutomationFiles(store)
  await expect(files.resolve('routine-one', [a.attachment, { ...a.attachment, id: 'gone', name: 'b.txt' }])).rejects.toThrow(
    '"b.txt" is gone'
  )
  expect(await store.stagedFile(a.attachment.id)).not.toBeNull()
  expect(await files.resolve('routine-one', [a.attachment])).toEqual([a.attachment])
})
