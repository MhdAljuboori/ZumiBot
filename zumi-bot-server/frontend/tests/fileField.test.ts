import { expect, it } from 'vitest'
import { fieldUrl, fieldBlocker, stagedUploads } from '../src/state/fileField'
const file = { id: 'one', name: 'a', mime: '', size: 1, kind: 'file' as const }
it('shows an upload by its staged URL until a save keeps it', () => {
  const staged = stagedUploads(() => {})
  staged.add('one')
  expect(fieldUrl(file, 'routine-one', staged)).toContain('/staged/')
  staged.kept([file])
  expect(fieldUrl({ ...file }, 'routine-one', staged)).toContain('/chat/routine-one/')
})
it('closing discards only what no save kept, and an upload that lands later', () => {
  const gone: string[] = []
  const staged = stagedUploads((id) => gone.push(id))
  staged.add('saved')
  staged.add('unsaved')
  staged.kept([{ id: 'saved' }])
  staged.close()
  staged.add('late')
  expect(gone).toEqual(['unsaved', 'late'])
})
it('blocks disabled, uploading and full fields', () => {
  expect(fieldBlocker(1, 10, true)).toBe('Uploading files')
  expect(fieldBlocker(10, 10, false)).toBe('At most 10 files')
  expect(fieldBlocker(0, 10, false, 'Quiet')).toBe('Quiet')
})

it('refuses a whole incoming selection over the limit', async () => {
  const { fieldIncoming } = await import('../src/state/fileField')
  expect(fieldIncoming(9, 2, 10, false)).toBe('At most 10 files')
  expect(fieldIncoming(9, 1, 10, false)).toBeNull()
  expect(fieldIncoming(0, 1, 10, true)).toBe('Uploading files')
  expect(fieldIncoming(0, 1, 10, false, 'Quiet')).toBe('Quiet')
})
