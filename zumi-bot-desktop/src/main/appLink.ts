import { CHROME_SETTINGS_LINK } from '@zumibot/shared/webPick'

/** Any website can offer a `zumibot://` link, so only this exact one counts and it carries no parameters. */
export function wantsChromeSettings(argv: string[]): boolean {
  return argv.includes(CHROME_SETTINGS_LINK)
}
