import { describe, expect, it } from 'vitest'
import { panelMessage } from '@zumibot/shared/webPanel'
import { ACCENTS } from '@zumibot/shared/types'
import { TILE_COLOR, Z_COLORS, zPlace } from '../src/state/toolbarIcon'
import { styleFile } from './stylesheet'

describe('the toolbar icon in the color theme', () => {
  it("takes each theme's own Zumi Bot color, as the app shows it in dark", () => {
    const css = styleFile('tokens.css')
    for (const accent of ACCENTS) {
      const from = accent === 'blue' ? 0 : css.indexOf(`:root[data-accent='${accent}'] {`)
      const dark = /--bot-zumi: light-dark\(#[0-9a-f]{6}, (#[0-9a-f]{6})\)/.exec(css.slice(from))?.[1]
      expect(Z_COLORS[accent], accent).toBe(dark)
    }
    expect(TILE_COLOR).toBe('#0d1016')
  })
  it('puts the Z in the middle, at 70% of the height, as the packed icon does', () => {
    const { scale, x, y } = zPlace(100)
    // The Z's own bounds in its 100 box.
    const [left, right, top, bottom] = [8.68, 90.89, 5.67, 90.86]
    expect((bottom - top) * scale).toBeCloseTo(70, 1)
    expect((left + right) * 0.5 * scale + x).toBeCloseTo(50, 1)
    expect((top + bottom) * 0.5 * scale + y).toBeCloseTo(50, 1)
  })
  it('crosses from the page to the extension only as a known theme', () => {
    expect(panelMessage({ type: 'accent', accent: 'coral' })).toEqual({ type: 'accent', accent: 'coral' })
    for (const accent of ['purple', '', null, undefined]) expect(panelMessage({ type: 'accent', accent })).toBeNull()
    expect(panelMessage({ type: 'accent', accent: 'coral', more: 1 })).toBeNull()
  })
})
