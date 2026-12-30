import type { Attachment } from './types'

export const AUTOMATION_FILES_MAX = 10
export const STEP_FILES_MAX = 50
export const INLINE_IMAGES_MAX = 10
export const routineFilesKey = (id: string): string => `routine-${id}`
export const workflowFilesKey = (id: string): string => `workflow-${id}`
export const runFilesKey = (id: string): string => `run-${id}`
export const fileGoneText = (name: string): string => `The file "${name}" is gone. Attach it again.`
export const TOO_MANY_FILES = 'At most 10 files'

export function parseFiles(v: unknown): Attachment[] {
  if (v === undefined) return []
  if (!Array.isArray(v)) throw new TypeError('Files must be a list')
  if (v.length > AUTOMATION_FILES_MAX) throw new TypeError(TOO_MANY_FILES)
  const ids = new Set<string>()
  return v.map((value: unknown) => {
    const a = value as Attachment | null
    if (
      !a ||
      typeof a !== 'object' ||
      typeof a.id !== 'string' ||
      !/^[A-Za-z0-9-]+$/.test(a.id) ||
      typeof a.name !== 'string' ||
      !a.name ||
      typeof a.mime !== 'string' ||
      typeof a.size !== 'number' ||
      !Number.isFinite(a.size) ||
      a.size < 0 ||
      (a.kind !== 'file' && a.kind !== 'image') ||
      ids.has(a.id)
    )
      throw new TypeError('Invalid file record')
    ids.add(a.id)
    return { id: a.id, name: a.name, mime: a.mime, size: a.size, kind: a.kind }
  })
}
