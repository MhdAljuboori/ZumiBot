import { ZUMI_PATHS } from '@zumibot/shared/botShapes'
import { isAccent, type Accent } from '@zumibot/shared/types'
import { TILE_COLOR, TILE_CORNER, Z_COLORS, zPlace } from '../state/toolbarIcon'

function draw(accent: Accent, size: number): ImageData {
  const c = new OffscreenCanvas(size, size).getContext('2d')!
  c.fillStyle = TILE_COLOR
  c.beginPath()
  c.roundRect(0, 0, size, size, size * TILE_CORNER)
  c.fill()
  const { scale, x, y } = zPlace(size)
  c.setTransform(scale, 0, 0, scale, x, y)
  c.fillStyle = Z_COLORS[accent]
  c.fill(new Path2D(`${ZUMI_PATHS.body} ${ZUMI_PATHS.eyes}`), 'evenodd')
  return c.getImageData(0, 0, size, size)
}

/** Shows the kept color theme on the toolbar button; with none (not paired), the packed icon. */
export async function showToolbarIcon(): Promise<void> {
  const { accent } = await chrome.storage.local.get('accent')
  if (!isAccent(accent) || accent === 'blue') return chrome.action.setIcon({ path: { 192: 'icon-192.png' } })
  return chrome.action.setIcon({ imageData: { 16: draw(accent, 16), 32: draw(accent, 32), 48: draw(accent, 48) } })
}
