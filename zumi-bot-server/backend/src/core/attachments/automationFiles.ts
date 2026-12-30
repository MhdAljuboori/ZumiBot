import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { Attachment } from '@zumibot/shared/types'
import { fileGoneText, INLINE_IMAGES_MAX } from '@zumibot/shared/automationFiles'
import { AttachmentStore } from './attachmentStore'

export class AutomationFiles {
  constructor(private readonly files: AttachmentStore) {}

  async resolve(key: string, wanted: Attachment[]): Promise<Attachment[]> {
    const stored: (Attachment | null)[] = []
    // All checked before any is committed: a refused save must leave every upload staged, ready for the next try.
    for (const a of wanted) {
      const record = await this.files.record(key, a.id)
      if (!record && !(await this.files.stagedFile(a.id))) throw new Error(fileGoneText(a.name))
      stored.push(record)
    }
    const out: Attachment[] = []
    for (const [i, a] of wanted.entries()) out.push(stored[i] ?? (await this.files.commit(key, [a.id]))[0]!)
    return out
  }

  async copy(from: string, to: string, files: Attachment[]): Promise<void> {
    const records: Attachment[] = []
    for (const a of files) {
      const record = await this.files.record(from, a.id)
      if (!record) throw new Error(fileGoneText(a.name))
      records.push(record)
    }
    await this.files.copyFiles(from, to, records)
    for (const a of records) if (!(await this.files.record(to, a.id))) throw new Error(fileGoneText(a.name))
  }

  async stage(key: string, files: Attachment[], allowStaged = false): Promise<string[]> {
    const ids: string[] = []
    let images = 0
    try {
      for (const a of files) {
        const record = await this.files.record(key, a.id)
        const path = record ? this.files.pathOf(key, record) : allowStaged ? await this.files.stagedFile(a.id) : null
        if (!path) throw new Error(fileGoneText(a.name))
        const inline = (record ?? a).kind !== 'image' || ++images <= INLINE_IMAGES_MAX
        const result = await this.files.stagePath(path, { inline })
        if (!result.ok) throw new Error(fileGoneText(a.name))
        ids.push(result.attachment.id)
      }
      return ids
    } catch (error) {
      await Promise.all(ids.map((id) => this.files.discard(id)))
      throw error
    }
  }

  async prune(key: string, keep: Iterable<string>): Promise<void> {
    const kept = new Set(keep)
    let ids: string[]
    try {
      ids = await fs.readdir(this.files.dirOf(key))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
    await this.files.removeFiles(
      key,
      ids.filter((id) => !kept.has(id))
    )
  }

  remove(key: string): Promise<void> {
    return this.files.removeChat(key)
  }

  /** Read owners without the stores' corrupt-file fallback: unknown owners must keep their files. */
  async sweepStoredOwners(dataDir: string): Promise<void> {
    const keys = await this.files.keys()
    const names = await fs.readdir(dataDir)
    const read = async (file: string, prefix: string, runs = false): Promise<string[]> => {
      const unknown = () => keys.filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length))
      if (names.some((name) => name.startsWith(`${file}.corrupt-`))) return unknown()
      try {
        let value: unknown
        try {
          value = JSON.parse(await fs.readFile(join(dataDir, file), 'utf8'))
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
          throw error
        }
        if (runs) {
          if (!value || typeof value !== 'object' || Array.isArray(value)) return unknown()
          const lists = Object.values(value)
          if (!lists.every(Array.isArray)) return unknown()
          value = lists.flat()
        }
        if (
          !Array.isArray(value) ||
          !value.every((row: unknown) => !!row && typeof row === 'object' && typeof (row as { id?: unknown }).id === 'string')
        )
          return unknown()
        return (value as { id: string }[]).map((row) => row.id)
      } catch {
        return unknown()
      }
    }
    await this.sweep({
      routines: await read('routines.json', 'routine-'),
      workflows: await read('workflows.json', 'workflow-'),
      runs: await read('workflow-runs.json', 'run-', true)
    })
  }

  async sweep(owners: { routines: string[]; workflows: string[]; runs: string[] }): Promise<void> {
    const kinds = [
      ['routine-', owners.routines],
      ['workflow-', owners.workflows],
      ['run-', owners.runs]
    ] as const
    for (const key of await this.files.keys()) {
      for (const [prefix, ids] of kinds) {
        if (key.startsWith(prefix) && !ids.includes(key.slice(prefix.length))) await this.remove(key)
      }
    }
  }
}
