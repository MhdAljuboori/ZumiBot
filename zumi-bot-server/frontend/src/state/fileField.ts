import { attachmentUrl } from '@zumibot/shared/attachments'
import type { Attachment } from '@zumibot/shared/types'

/**
 * The uploads one editor made and no save has kept yet. It lives with the editor, not the field: a field comes and goes
 * with the step shown, and a removed chip can come back by undo. What no save kept is discarded when the editor closes.
 */
export function stagedUploads(discard: (id: string) => void) {
  const ids = new Set<string>()
  let closed = false
  return {
    add(id: string): void {
      if (closed) discard(id)
      else ids.add(id)
    },
    has: (id: string): boolean => ids.has(id),
    /** A save kept these: they are the saved item's own now. */
    kept(files: readonly { id: string }[]): void {
      for (const f of files) ids.delete(f.id)
    },
    open(): void {
      closed = false
    },
    close(): void {
      closed = true
      for (const id of ids) discard(id)
      ids.clear()
    }
  }
}
export type StagedUploads = ReturnType<typeof stagedUploads>

export const fieldUrl = (file: Attachment, savedKey: string | null, staged: Pick<StagedUploads, 'has'>): string =>
  attachmentUrl(staged.has(file.id) ? null : savedKey, file.id)

export function fieldBlocker(count: number, max: number, busy: boolean, disabledReason?: string): string | null {
  if (disabledReason) return disabledReason
  if (busy) return 'Uploading files'
  return count >= max ? `At most ${max} files` : null
}

export function fieldIncoming(count: number, incoming: number, max: number, busy: boolean, disabledReason?: string): string | null {
  return fieldBlocker(count, max, busy, disabledReason) ?? (count + incoming > max ? `At most ${max} files` : null)
}
