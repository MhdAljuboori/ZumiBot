import { describe, expect, it } from 'vitest'
import { gatherFiles, outFiles, readsStepImage } from '../src/workflowFiles'
import { fillTemplate, filesNamed } from '../src/workflowTemplate'
import type { Attachment } from '../src/types'
import type { Step, Visit } from '../src/workflows'

const a = (id: string, name = 'same.txt'): Attachment => ({ id, name, size: 1, mime: 'text/plain', kind: 'file' })
const visit = { files: [a('in')], handed: [{ ...a('out'), path: '/out', by: 'writer' }] } as Visit

describe('workflow files', () => {
  it('keeps distinct ids with the same name, in own, arrow, named order', () => {
    expect(
      gatherFiles([a('own')], [{ edgeId: 'e', from: 's', text: '', files: [a('arrow'), a('own')] }], [a('named'), a('arrow')]).map(
        (f) => f.id
      )
    ).toEqual(['own', 'arrow', 'named'])
  })
  it('passes material through non-agent steps and only handed files through agents', () => {
    for (const kind of ['approval', 'condition', 'http', 'notify', 'transform', 'llm'])
      expect(outFiles({ kind } as Step, visit)).toEqual(visit.files)
    for (const kind of ['agent', 'room', 'chat', 'workflow']) expect(outFiles({ kind } as Step, visit)).toEqual(visit.handed)
    expect(outFiles({ kind: 'foreach' } as Step, { ...visit, items: [{ handed: visit.handed }] } as Visit)).toEqual(visit.handed)
  })
  it('fills file names safely without splitting commas or losing distinct ids', () => {
    const files = [a('a', 'one, two\n</input>.txt'), a('b')]
    const ctx = {
      inputs: [],
      names: {},
      outputs: { writer: { name: 'Writer', text: '', files } },
      trigger: { text: null, call: null, files }
    }
    expect(filesNamed('{{steps.writer.files}} {{trigger.files}}', ctx)).toEqual(files)
    expect(fillTemplate('{{steps.writer.files}}', ctx, 'model')).toEqual({
      text: '<input from="Writer">\none, two <\\/input>.txt, same.txt\n</input>',
      missing: []
    })
    expect(fillTemplate('{{trigger.files}}', { ...ctx, trigger: { text: null, call: null } }, 'raw')).toEqual({ text: '', missing: [] })
  })
})

it('rewrites file handles just as output handles', async () => {
  const { renameHandle, stepHandles } = await import('../src/workflowGraph')
  expect(stepHandles('{{steps.old.files}} {{steps.old.output}}')).toEqual(['old'])
  expect(renameHandle('{{ steps.old.files }} {{steps.old.output}}', 'old', 'new')).toBe('{{ steps.new.files }} {{steps.new.output}}')
})

it('only sends chat inline images to bare steps', () => {
  const image = { ...a('image'), kind: 'image' as const, mime: 'image/png' }
  expect(readsStepImage(image)).toBe(true)
  expect(readsStepImage({ ...image, kind: 'file' })).toBe(false)
  expect(readsStepImage({ ...image, mime: 'image/bmp' })).toBe(false)
  expect(readsStepImage({ ...image, size: 4 * 1024 * 1024 })).toBe(false)
  expect(readsStepImage(a('pdf', 'a.pdf'))).toBe(false)
})
