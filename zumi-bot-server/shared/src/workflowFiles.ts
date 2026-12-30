import { INLINE_IMAGE_MAX_BYTES, INLINE_IMAGE_TYPES } from './attachments'
import type { Attachment } from './types'
import type { Delivery, Step, Visit } from './workflows'

export function outFiles(step: Step, visit: Visit): Attachment[] {
  switch (step.kind) {
    case 'agent':
    case 'room':
    case 'chat':
    case 'workflow':
      return visit.handed ?? []
    case 'foreach':
      return gatherFiles(
        (visit.items ?? []).flatMap((i) => i.handed ?? []),
        [],
        []
      )
    default:
      return visit.files ?? []
  }
}

export function gatherFiles(own: Attachment[], inputs: Delivery[], named: Attachment[]): Attachment[] {
  const seen = new Set<string>()
  return [...own, ...inputs.flatMap((i) => i.files ?? []), ...named].filter((f) => {
    if (seen.has(f.id)) return false
    seen.add(f.id)
    return true
  })
}

export const tooManyStepFiles = (n: number): string => `${n} files reach this step; it takes at most 50`

// The store marks oversized or unsupported images as files, just as it does for chat.
export const readsStepImage = (file: Attachment): boolean =>
  file.kind === 'image' && INLINE_IMAGE_TYPES.includes(file.mime) && file.size <= INLINE_IMAGE_MAX_BYTES
