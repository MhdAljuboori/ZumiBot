import { expect, it } from 'vitest'
import { CHROME_SETTINGS_LINK } from '@zumibot/shared/webPick'
import { wantsChromeSettings } from '../src/main/appLink'

it('accepts only the fixed Chrome settings link', () => {
  expect(wantsChromeSettings(['zumibot', CHROME_SETTINGS_LINK])).toBe(true)
  for (const url of [
    'zumibot://settings',
    'zumibot://settings/vault',
    'zumibot://settings/chrome/../vault',
    'zumibot://settings/chrome?x=1',
    'zumibot://settings/chrome#x',
    'zumibot://user@settings/chrome',
    'https://settings/chrome',
    'zumibot://settings/chrome\n',
    'zumibot://sync'
  ])
    expect(wantsChromeSettings(['zumibot', url])).toBe(false)
})
