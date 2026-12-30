import { constants, promises as fs } from 'node:fs'
import { basename, isAbsolute, relative, resolve, sep } from 'node:path'
import { ATTACH_MAX_BYTES } from '@zumibot/shared/attachments'
import { isHiddenFile } from '../webtab/tabFiles'
import { AUTOMATION_FILES_MAX } from '@zumibot/shared/automationFiles'

export type HandOver = (chatId: string, agent: string, paths: string[]) => Promise<string>
export const NO_LATER_STEP = 'Nothing to hand files to: this turn is not a workflow step.'
const inside = (root: string, path: string): boolean => {
  const fold = (s: string): string => (process.platform === 'linux' ? s : s.toLowerCase())
  const rel = relative(fold(root), fold(path))
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`))
}

/**
 * Opens every file an agent names, or none. A file must be in the chat's folder or among its attachments, never in `hidden`
 * (ZumiBot's own data, the vault key). The copy is read from the handle that was checked, so a path swapped later changes nothing.
 */
export async function openHandOver(paths: string[], cwd: string, attachments: string, hidden: string[]) {
  if (!paths.length || paths.length > AUTOMATION_FILES_MAX) throw new Error('Hand over 1 to 10 files')
  const root = await fs.realpath(cwd).catch(() => {
    throw new Error("This chat's folder is gone")
  })
  const own = await fs.realpath(attachments).catch(() => resolve(attachments))
  const privateRoots = await Promise.all(hidden.map((p) => fs.realpath(p).catch(() => resolve(p))))
  const held: { path: string; handle: fs.FileHandle }[] = []
  const close = async (): Promise<void> => {
    await Promise.all(held.map((h) => h.handle.close()))
  }
  try {
    for (const given of paths) {
      let handle: fs.FileHandle | undefined
      try {
        const path = await fs.realpath(resolve(root, given))
        if (held.some((h) => h.path === path)) continue
        const outside = new Error(`${given} is outside this chat's folder. Copy it into the folder first, then hand it over.`)
        // Before the open: a file it may not hand over is not touched at all.
        if (!inside(own, path) && (!inside(root, path) || privateRoots.some((r) => inside(r, path)))) throw outside
        handle = await fs.open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
        const stat = await handle.stat()
        if (!stat.isFile()) throw new Error(`${given} is not a regular file`)
        if ((await fs.realpath(path)) !== path) throw new Error(`${given} changed while opening`)
        const now = await fs.stat(path)
        if (now.ino !== stat.ino || now.dev !== stat.dev) throw new Error(`${given} changed while opening`)
        if (await isHiddenFile(stat, hidden)) throw outside
        if (stat.size > ATTACH_MAX_BYTES) throw new Error(`${given} exceeds the file size limit`)
        held.push({ path, handle })
        handle = undefined
      } catch (error) {
        await handle?.close()
        if (error instanceof Error && !('code' in error)) throw error
        throw new Error(`${given} could not be opened`)
      }
    }
    return {
      paths: held.map((h) => h.path),
      close,
      /** One file in memory at a time: ten at the limit would hold 250 MB. */
      async *files(): AsyncGenerator<{ path: string; name: string; bytes: Buffer }> {
        for (const h of held) {
          const chunks: Buffer[] = []
          let size = 0
          for (;;) {
            const buffer = Buffer.alloc(Math.min(65536, ATTACH_MAX_BYTES + 1 - size))
            const { bytesRead } = await h.handle.read(buffer, 0, buffer.length, size)
            if (!bytesRead) break
            size += bytesRead
            if (size > ATTACH_MAX_BYTES) throw new Error(`${basename(h.path)} exceeds the file size limit`)
            chunks.push(buffer.subarray(0, bytesRead))
          }
          yield { path: h.path, name: basename(h.path), bytes: Buffer.concat(chunks) }
        }
      }
    }
  } catch (error) {
    await close()
    throw error
  }
}
