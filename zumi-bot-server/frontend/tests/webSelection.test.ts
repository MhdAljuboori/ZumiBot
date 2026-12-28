import { expect, it } from 'vitest'
import { findMentions } from '@zumibot/shared/mentions'
import { shellMessage } from '@zumibot/shared/webPanel'
import { SELECTION_MAX, parseSelection } from '@zumibot/shared/webSelection'
import {
  cutSelection,
  noSelection,
  selectionDone,
  selectionLabel,
  selectionOffered,
  selectionShown,
  withSelection
} from '../src/state/webSelection'

const sel = (o = {}) => ({ id: 's1', page: 'https://x.com/zumi/status/1', text: 'ten letter', length: 10, ...o })

it('keeps the address to its origin and path, and refuses what is no selection', () => {
  expect(parseSelection(sel({ page: 'https://x.com/a?token=1#b' }))?.page).toBe('https://x.com/a')
  for (const bad of [
    null,
    sel({ id: '' }),
    sel({ page: 'javascript:alert(1)' }),
    sel({ page: 'nope' }),
    sel({ text: '  \n' }),
    sel({ text: 'a'.repeat(SELECTION_MAX + 1), length: SELECTION_MAX + 1 }),
    sel({ length: 3 }),
    sel({ length: '10' })
  ])
    expect(parseSelection(bad)).toBeNull()
})
it('travels from the shell to the page', () => {
  expect(shellMessage({ type: 'selection', selection: sel() })).toEqual({ type: 'selection', selection: sel() })
  expect(shellMessage({ type: 'selection', selection: null })).toEqual({ type: 'selection', selection: null })
  expect(shellMessage({ type: 'selection', selection: { text: 'x' } })).toBeNull()
  expect(shellMessage({ type: 'selection' })).toBeNull()
})
it('cuts a long selection and says its whole length, never in the middle of an emoji', () => {
  expect(cutSelection('  hello \n')).toEqual({ text: 'hello', length: 5 })
  expect(cutSelection(' \n ')).toBeNull()
  const long = cutSelection('a'.repeat(SELECTION_MAX - 1) + '😀b')!
  expect(long.text).toBe('a'.repeat(SELECTION_MAX - 1))
  expect(long.length).toBe(SELECTION_MAX + 2)
})
it('names the site and the length', () => {
  expect(selectionLabel(sel())).toBe('x.com · 10 characters selected')
  expect(selectionLabel(sel({ text: 'a', length: 1 }))).toBe('x.com · 1 character selected')
  expect(selectionLabel(sel({ length: 12_345 }))).toBe('x.com · first 10,000 of 12,345 characters')
})
it('shows a selection until it is sent, dropped or gone, and the same one never comes back', () => {
  const on = selectionOffered(noSelection, sel())
  expect(selectionShown(on)).toEqual(sel())
  expect(selectionShown(selectionOffered(on, null))).toBeNull()
  const done = selectionDone(on)
  expect(selectionShown(done)).toBeNull()
  // The user looked at another tab and came back.
  const other = selectionDone(selectionOffered(done, sel({ id: 's2' })))
  expect(selectionShown(selectionOffered(other, sel()))).toBeNull()
  expect(selectionShown(selectionOffered(other, sel({ id: 's3' })))?.id).toBe('s3')
})
it('quotes it after the message, every line inside the quote', () => {
  expect(withSelection('Explain', null)).toBe('Explain')
  expect(withSelection('', sel())).toBe('From https://x.com/zumi/status/1:\n> ten letter')
  expect(withSelection('Explain ', sel({ text: 'one\r\n\ntwo\u2028three' }))).toBe(
    'Explain\nFrom https://x.com/zumi/status/1:\n> one\n>\n> two\n> three'
  )
})
it('lets no words of a page call an agent of a room or open a code block', () => {
  const text = withSelection('@web-dev look', sel({ text: 'ask @reviewer or @everyone\n```\nx' }))
  expect(findMentions(text, ['web-dev', 'reviewer', 'everyone'])).toEqual(['web-dev'])
  expect(text).not.toContain('```')
})
