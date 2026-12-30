import { expect, it } from 'vitest'
import { parseFiles, routineFilesKey } from '../src/automationFiles'

it('accepts absent files and refuses duplicate ids and overflow', () => {
  expect(parseFiles(undefined)).toEqual([])
  const file = { id: 'one', name: 'a', mime: 'text/plain', size: 1, kind: 'file' }
  expect(parseFiles([file])).toEqual([file])
  expect(() => parseFiles([file, file])).toThrow(TypeError)
  expect(() => parseFiles(Array.from({ length: 11 }, (_, i) => ({ ...file, id: String(i) })))).toThrow('At most 10 files')
  expect(routineFilesKey('one')).toBe('routine-one')
})
