import type { Accent } from '@zumibot/shared/types'

// The Chrome extension's toolbar icon in the user's color theme (extension/background.ts draws it). The packed icon is Blue.

/** Each color theme's `--bot-zumi` in dark, since the tile is dark in both (tests/toolbarIcon.test.ts holds them to tokens.css). */
export const Z_COLORS: Readonly<Record<Accent, string>> = {
  blue: '#4a86ff',
  teal: '#2dd4bf',
  coral: '#ff8a5b',
  graphite: '#f4f4f5'
}
/** The tile and its corners, as design/zumibot-icon/make-icons.mjs draws them. */
export const TILE_COLOR = '#0d1016'
export const TILE_CORNER = 0.1875
const Z_SHARE = 0.7
/** The Z's own bounds in its 100 box. */
const Z = { left: 8.68, right: 90.89, top: 5.67, bottom: 90.86 }

/** Where the Z goes on a tile of `size`: scaled, then moved. */
export function zPlace(size: number): { scale: number; x: number; y: number } {
  const scale = (Z_SHARE * size) / (Z.bottom - Z.top)
  return { scale, x: size / 2 - ((Z.left + Z.right) / 2) * scale, y: size / 2 - ((Z.top + Z.bottom) / 2) * scale }
}
