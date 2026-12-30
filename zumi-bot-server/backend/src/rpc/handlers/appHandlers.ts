import { basename } from 'node:path'
import { AUTO_ARCHIVE_DAYS, isAutoArchiveDays, type AutoArchiveDays } from '@zumibot/shared/autoArchive'
import { KEEP_WARM_CHAT_HOURS, KEEP_WARM_ROOM_HOURS, keepWarmOf } from '@zumibot/shared/keepWarm'
import { isAccent, isThemePref, type Accent, type ThemePref } from '@zumibot/shared/types'
import { UI_PREFS, type UiPrefs } from '@zumibot/shared/uiPrefs'
import { bool, isDir, str } from '../args'
import type { AreaHandlers, HandlerDeps } from './deps'

export type AppHandlerDeps = Pick<
  HandlerDeps,
  | 'account'
  | 'autoArchive'
  | 'autoArchiveChanged'
  | 'builtInCwd'
  | 'claude'
  | 'home'
  | 'mode'
  | 'settings'
  | 'suggestedRepliesChanged'
  | 'testPickFolder'
  | 'uiPrefsChanged'
  | 'welcome'
  | 'worktrees'
>

function themePref(v: unknown): ThemePref {
  if (!isThemePref(v)) throw new TypeError('theme must be system, light or dark')
  return v
}

function uiPrefsPatch(v: unknown): Partial<UiPrefs> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new TypeError('prefs must be an object')
  const out: Partial<UiPrefs> = {}
  for (const [k, on] of Object.entries(v)) {
    const name = UI_PREFS.find((p) => p === k)
    if (!name) throw new TypeError(`prefs may hold only ${UI_PREFS.join(', ')}`)
    out[name] = bool(on, name)
  }
  return out
}

function accentOf(v: unknown): Accent {
  if (!isAccent(v)) throw new TypeError('accent must be blue, teal, coral or graphite')
  return v
}

function quietDays(v: unknown): AutoArchiveDays {
  if (!isAutoArchiveDays(v)) throw new TypeError(`days must be one of ${AUTO_ARCHIVE_DAYS.join(', ')}`)
  return v
}

/** The app:* RPC methods: server settings, the claude CLI, the account and appearance. */
export function createAppHandlers(d: AppHandlerDeps): AreaHandlers {
  const { settings } = d
  return {
    // Where the folder browser opens. fixed = the chat's folder is decided and the browser is skipped.
    // agentName is null when the folder is picked before the agent (the no-chat-open screen).
    'app:folderStart': async (agentName) => {
      const name = agentName === null ? null : str(agentName, 'agentName')
      const builtIn = name === null ? null : d.builtInCwd(name)
      if (builtIn) return { fixed: true, path: builtIn }
      if (d.testPickFolder) return { fixed: true, path: d.testPickFolder }
      const last = name === null ? undefined : (await settings.get()).lastFolderByAgent[name]
      // A saved folder deleted since would make the browser fail, so fall back to home.
      return { fixed: false, path: last && (await isDir(last)) ? last : d.home }
    },
    'app:mode': () => d.mode,
    // Whether the folder is in a git repo, and whether that repo's "Isolate in worktree" toggle is on.
    'app:gitFolder': async (cwd) => {
      const top = await d.worktrees?.topOf(str(cwd, 'cwd'))
      return top ? { repo: true, worktree: await settings.worktreeOn(top) } : { repo: false, worktree: false }
    },
    'app:setWorktreeFolder': async (cwd, on) => {
      const dir = str(cwd, 'cwd')
      const want = bool(on, 'on')
      const top = await d.worktrees?.topOf(dir)
      if (!top) throw new Error(`Not a git repository: ${basename(dir)}`)
      await settings.setWorktreeFolder(top, want)
    },
    'app:lastFolder': async (agentName) => {
      const name = str(agentName, 'agentName')
      const fixed = d.builtInCwd(name)
      if (fixed) return fixed
      const last = (await settings.get()).lastFolderByAgent[name]
      if (!last) return null
      // A folder deleted since its last chat would only fail later, when claude starts in it.
      return (await isDir(last)) ? last : null
    },
    'app:lastGroupFolder': async () => {
      const last = (await settings.get()).lastGroupFolder
      if (!last) return null
      return (await isDir(last)) ? last : null
    },
    'app:claudeStatus': async () => ({ path: await d.claude.status() }),
    'app:setClaudePath': async (path) => ({ path: await d.claude.setPath(str(path, 'path')) }),
    'app:getTheme': async () => (await settings.get()).theme,
    'app:account': () => d.account(),
    // Only saves: the desktop shell applies the theme to its own window.
    'app:setTheme': async (v) => {
      const theme = themePref(v)
      await settings.set({ theme })
      return theme
    },
    'app:getAccent': async () => (await settings.get()).accent,
    'app:setAccent': async (v) => {
      const accent = accentOf(v)
      await settings.set({ accent })
      return accent
    },
    'app:getKeepWarm': async () => (await settings.get()).keepWarm,
    'app:setKeepWarm': async (v) => {
      const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
      if (!(KEEP_WARM_ROOM_HOURS as readonly unknown[]).includes(o.roomHours))
        throw new TypeError(`roomHours must be one of ${KEEP_WARM_ROOM_HOURS.join(', ')}`)
      if (!(KEEP_WARM_CHAT_HOURS as readonly unknown[]).includes(o.chatHours))
        throw new TypeError(`chatHours must be one of ${KEEP_WARM_CHAT_HOURS.join(', ')}`)
      const keepWarm = keepWarmOf(o)
      await settings.set({ keepWarm })
      return keepWarm
    },
    'app:getAutoArchive': async () => (await settings.get()).autoArchiveDays,
    'app:setAutoArchive': async (v) => {
      const autoArchiveDays = quietDays(v)
      await settings.set({ autoArchiveDays })
      d.autoArchiveChanged(autoArchiveDays)
      d.autoArchive.changed()
      return autoArchiveDays
    },
    'app:countAutoArchive': (v) => d.autoArchive.count(quietDays(v)),
    'app:setTimeZone': async (tz) => {
      await settings.setTimeZone(str(tz, 'tz'))
    },
    'app:getHouseStyle': async () => (await settings.get()).houseStyle,
    'app:setHouseStyle': async (v) => {
      const houseStyle = bool(v, 'on')
      await settings.set({ houseStyle })
      return houseStyle
    },
    'app:getAiTitles': async () => (await settings.get()).aiTitles,
    'app:setAiTitles': async (v) => {
      const aiTitles = bool(v, 'on')
      await settings.set({ aiTitles })
      return aiTitles
    },
    'app:getWelcomeBack': async () => (await settings.get()).welcomeBack,
    'app:setWelcomeBack': async (v) => {
      const welcomeBack = bool(v, 'on')
      await settings.set({ welcomeBack })
      if (!welcomeBack) await d.welcome.dismiss()
      return welcomeBack
    },
    'app:getAutoskill': async () => (await settings.get()).autoskill,
    'app:setAutoskill': async (v) => {
      const autoskill = bool(v, 'on')
      await settings.set({ autoskill })
      return autoskill
    },
    'app:getSuggestedReplies': async () => (await settings.get()).suggestedReplies,
    'app:setSuggestedReplies': async (v) => {
      const suggestedReplies = bool(v, 'on')
      await settings.set({ suggestedReplies })
      // Every tab, this one too: a switched-off block must vanish everywhere without a reload.
      d.suggestedRepliesChanged(suggestedReplies)
      return suggestedReplies
    },
    'app:getUiPrefs': async () => (await settings.get()).uiPrefs ?? {},
    'app:setUiPrefs': async (v) => {
      const prefs = await settings.setUiPrefs(uiPrefsPatch(v))
      d.uiPrefsChanged(prefs)
      return prefs
    }
  }
}
