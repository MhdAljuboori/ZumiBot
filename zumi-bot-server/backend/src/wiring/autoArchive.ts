import { AutoArchiver } from '../core/archive/autoArchiver'
import { archiveHolds } from '../core/archive/archiveHolds'
import type { AutopilotService } from '../core/autopilot/autopilotService'
import type { SideQuestions } from '../core/btw/sideQuestions'
import type { ChatService } from '../core/chat/chatService'
import type { WorktreeService } from '../core/git/worktrees'
import type { PullRequests } from '../core/github/pullRequests'
import type { InviteStore } from '../core/invites/inviteStore'
import type { NightShift } from '../core/nightShift/nightShift'
import type { Presence } from '../core/notify/presence'
import type { PreviewService } from '../core/previews/previewService'
import type { ProcessService } from '../core/processes/processService'
import type { ReminderService } from '../core/reminders/reminderService'
import type { RoutineStore } from '../core/routines/routineStore'
import type { ChatStore } from '../core/store/chatStore'
import type { SettingsStore } from '../core/store/settingsStore'
import type { SidebarStore } from '../core/store/sidebarStore'
import type { TerminalService } from '../core/terminals/terminalService'
import type { TodoService } from '../core/todos/todoService'
import type { WorkflowStore } from '../core/workflows/workflowStore'
import type { ArchiveChat } from '../rpc/handlers/deps'
import type { WiringContext } from './context'

export interface AutoArchiveNeeds {
  chats: ChatStore
  settings: Pick<SettingsStore, 'get'>
  sidebar: Pick<SidebarStore, 'get'>
  chatService: Pick<ChatService, 'isRunning' | 'pendingCount'>
  side: Pick<SideQuestions, 'answering'>
  presence: Pick<Presence, 'lookingAt'>
  processes: Pick<ProcessService, 'counts'>
  terminals: Pick<TerminalService, 'runningByChat'>
  previews: Pick<PreviewService, 'list'>
  nightShift: Pick<NightShift, 'inShift'>
  invites: Pick<InviteStore, 'list'>
  todos: Pick<TodoService, 'list'>
  autopilot: Pick<AutopilotService, 'list'>
  workflowStore: Pick<WorkflowStore, 'list' | 'runs'>
  routineStore: Pick<RoutineStore, 'list' | 'runs'>
  reminders: Pick<ReminderService, 'list'>
  worktrees: Pick<WorktreeService, 'status'>
  pullRequests: Pick<PullRequests, 'refreshPr'>
}

/** Auto-archive (docs/architecture/unread-and-archive.md). `setArchive` takes the handlers' archive path, which is built later. */
export function wireAutoArchive(ctx: Pick<WiringContext, 'now'>, n: AutoArchiveNeeds) {
  let archive: ArchiveChat | null = null
  const autoArchiver = new AutoArchiver({
    chats: n.chats,
    days: async () => (await n.settings.get()).autoArchiveDays,
    live: (id) => ({
      running: n.chatService.isRunning(id),
      answer: n.chatService.pendingCount(id) > 0,
      looking: n.presence.lookingAt(id),
      process: (n.processes.counts()[id] ?? 0) > 0,
      terminal: (n.terminals.runningByChat()[id] ?? 0) > 0,
      publicLink: n.previews.list(id).some((p) => p.publicLinks.some((l) => !l.revoked && l.expiresAt > ctx.now())),
      side: n.side.answering(id),
      shift: n.nightShift.inShift(id),
      guest: n.invites.list().some((i) => i.scope.kind === 'chat' && i.scope.chatId === id)
    }),
    stored: async () => {
      const [layout, todos, workflows, workflowRuns, routines, routineRuns] = await Promise.all([
        n.sidebar.get(),
        n.todos.list(null),
        n.workflowStore.list(),
        n.workflowStore.runs(),
        n.routineStore.list(),
        n.routineStore.runs()
      ])
      return archiveHolds({
        layout,
        todos: todos.items,
        autopilots: n.autopilot.list(),
        workflows,
        workflowRuns,
        routines,
        routineRuns,
        reminders: n.reminders.list()
      })
    },
    tree: async (meta) => {
      const s = await n.worktrees.status(meta)
      return s === null ? 'unknown' : s.changed > 0 ? 'dirty' : 'clean'
    },
    refreshPr: (id) => n.pullRequests.refreshPr(id),
    archive: ((id, auto) => {
      if (!archive) throw new Error('Archiving is not ready')
      return archive(id, auto)
    }) as ArchiveChat,
    now: ctx.now,
    log: (line) => console.error(line)
  })
  return { autoArchiver, setArchive: (a: ArchiveChat): void => void (archive = a) }
}
