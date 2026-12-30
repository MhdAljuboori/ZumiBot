import { HistoryStore } from '../../src/core/history/historyStore'
import type { WorkflowDef } from '@zumibot/shared/definitionHistory'
import { randomUUID } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { workflowFilesKey } from '@zumibot/shared/automationFiles'
import type { WorkflowInput } from '@zumibot/shared/workflows'
import { AttachmentStore } from '../../src/core/attachments/attachmentStore'
import { AutomationFiles } from '../../src/core/attachments/automationFiles'
import { WorkflowStore } from '../../src/core/workflows/workflowStore'
import { workflowEditing } from '../../src/core/workflows/workflowEditing'

const dirs: string[] = []
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })))
})
it('resolves all steps once, deduplicates shared ids, and cleans up on delete', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'workflow-user-files-'))
  dirs.push(dir)
  const attachments = new AttachmentStore(dir, randomUUID)
  const files = new AutomationFiles(attachments)
  const resolve = vi.spyOn(files, 'resolve')
  const staged = await attachments.stageBytes('brief.txt', Buffer.from('hello'))
  if (!staged.ok) throw new Error('stage failed')
  const a = staged.attachment
  const step = { id: 'a', handle: 'a', name: 'A', x: 0, y: 0, kind: 'agent' as const, agent: 'A', cwd: '', prompt: 'Read', files: [a] }
  const input: WorkflowInput = {
    id: null,
    name: 'Files',
    enabled: false,
    timeZone: 'UTC',
    trigger: { kind: 'manual' },
    steps: [step, { ...step, id: 'b', handle: 'b' }],
    edges: []
  }
  const edit = workflowEditing({
    files,
    store: new WorkflowStore(dir),
    runner: { problems: async () => [], stopAllOf: async () => {} },
    scheduler: { rearm: async () => {} },
    changed: () => {},
    newSecret: () => 'secret'
  })
  const { workflow } = await edit.save(input)
  expect(resolve).toHaveBeenCalledExactlyOnceWith(workflowFilesKey(workflow.id), [a])
  expect(await attachments.record(workflowFilesKey(workflow.id), a.id)).not.toBeNull()
  expect(workflow.steps).toEqual(input.steps)
  await edit.remove(workflow.id)
  expect(await attachments.record(workflowFilesKey(workflow.id), a.id)).toBeNull()
})

it('checks every step before consuming uploads and leaves no failed new folder', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'workflow-user-files-'))
  dirs.push(dir)
  const attachments = new AttachmentStore(join(dir, 'attachments'), randomUUID)
  const files = new AutomationFiles(attachments)
  const staged = await attachments.stageBytes('brief.txt', Buffer.from('hello'))
  if (!staged.ok) throw new Error('stage failed')
  const step = {
    id: 'a',
    handle: 'a',
    name: 'A',
    x: 0,
    y: 0,
    kind: 'agent' as const,
    agent: 'A',
    cwd: '',
    prompt: 'Read',
    files: [staged.attachment]
  }
  const input: WorkflowInput = {
    id: null,
    name: 'Files',
    enabled: false,
    timeZone: 'UTC',
    trigger: { kind: 'manual' },
    steps: [step, { ...step, id: 'b', handle: 'b', files: [{ ...staged.attachment, id: 'gone' }] }],
    edges: []
  }
  const store = new WorkflowStore(dir)
  const edit = workflowEditing({
    files,
    store,
    runner: { problems: async () => [], stopAllOf: async () => {} },
    scheduler: { rearm: async () => {} },
    changed: () => {},
    newSecret: () => 'secret'
  })
  await expect(edit.save(input)).rejects.toThrow('Attach it again')
  expect(await attachments.stagedFile(staged.attachment.id)).not.toBeNull()
  expect(await store.list()).toEqual([])
  expect((await attachments.keys()).filter((key) => key.startsWith('workflow-'))).toEqual([])
})

it('keeps removed files through history and prunes them after the last retained reference goes', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'workflow-user-files-'))
  dirs.push(dir)
  const attachments = new AttachmentStore(join(dir, 'attachments'), randomUUID)
  const files = new AutomationFiles(attachments)
  const history = new HistoryStore<WorkflowDef>(join(dir, 'history'), { newId: randomUUID, now: Date.now, label: 'workflow' })
  const staged = await attachments.stageBytes('brief.txt', Buffer.from('hello'))
  if (!staged.ok) throw new Error('stage failed')
  const step = {
    id: 'a',
    handle: 'a',
    name: 'A',
    x: 0,
    y: 0,
    kind: 'agent' as const,
    agent: 'A',
    cwd: '',
    prompt: 'Read',
    files: [staged.attachment]
  }
  const input: WorkflowInput = {
    id: null,
    name: 'Files',
    enabled: false,
    timeZone: 'UTC',
    trigger: { kind: 'manual' },
    steps: [step],
    edges: []
  }
  const edit = workflowEditing({
    files,
    history,
    store: new WorkflowStore(dir),
    runner: { problems: async () => [], stopAllOf: async () => {} },
    scheduler: { rearm: async () => {} },
    changed: () => {},
    newSecret: () => 'secret'
  })
  const { workflow } = await edit.save(input)
  const { files: _files, ...bare } = step
  const empty = { ...input, id: workflow.id, steps: [bare] }
  await edit.save(empty)
  expect(await attachments.record(workflowFilesKey(workflow.id), staged.attachment.id)).not.toBeNull()
  await history.remove(workflow.id)
  await edit.save({ ...empty, name: 'Changed' })
  expect(await attachments.record(workflowFilesKey(workflow.id), staged.attachment.id)).toBeNull()
})
