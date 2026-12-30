export interface BadgeNavigator {
  setAppBadge?(n: number): Promise<void>
  clearAppBadge?(): Promise<void>
}

export async function applyBadge(nav: BadgeNavigator, n: number): Promise<void> {
  try {
    if (n === 0) await nav.clearAppBadge?.()
    else await nav.setAppBadge?.(n)
  } catch {
    // Badging must never interrupt delivery.
  }
}
