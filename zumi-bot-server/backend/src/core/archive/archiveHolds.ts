import type { AutoArchiveFacts } from '@zumibot/shared/autoArchive'
import { isRunOpen, type AutopilotRun } from '@zumibot/shared/autopilot'
import type { Reminder } from '@zumibot/shared/reminders'
import type { Routine, RoutineRun, RunStatus } from '@zumibot/shared/routines'
import type { SidebarLayout } from '@zumibot/shared/sidebarLayout'
import { statusOf, type TodoItem } from '@zumibot/shared/todos'
import type { Workflow, WorkflowRun } from '@zumibot/shared/workflows'

/** What is stored outside a chat's meta and may still need the chat. */
export interface HoldSources {
  layout: SidebarLayout
  todos: readonly TodoItem[]
  autopilots: readonly AutopilotRun[]
  workflows: readonly Workflow[]
  workflowRuns: Readonly<Record<string, readonly WorkflowRun[]>>
  routines: readonly Routine[]
  routineRuns: Readonly<Record<string, readonly RoutineRun[]>>
  reminders: readonly Reminder[]
}

export type StoredHold = 'pinned' | 'card' | 'proof' | 'autopilot' | 'workflow' | 'routine' | 'reports' | 'reminder'
export type StoredHolds = Partial<Pick<AutoArchiveFacts, StoredHold>>

const ROUTINE_OPEN: readonly RunStatus[] = ['running', 'waiting', 'limited', 'paused']

/** Which chats those hold, and by what. A chat not in the map is held by none of them. */
export function archiveHolds(s: HoldSources): Map<string, StoredHolds> {
  const out = new Map<string, StoredHolds>()
  const hold = (chatId: string | null | undefined, by: StoredHold): void => {
    if (chatId) out.set(chatId, { ...out.get(chatId), [by]: true })
  }
  for (const id of s.layout.pinned) hold(id, 'pinned')
  for (const t of s.todos) {
    if (t.removed) continue
    if (t.proof?.state === 'recording') hold(t.proof.chatId, 'proof')
    if (statusOf(t) === 'done') continue
    hold(t.task?.chatId, 'card')
    for (const a of t.attempts?.attempts ?? []) hold(a.chatId, 'card')
  }
  for (const r of s.autopilots) {
    if (!isRunOpen(r)) continue
    hold(r.chatId, 'autopilot')
    for (const c of r.cards ?? []) hold(c.chatId, 'autopilot')
  }
  for (const w of s.workflows) {
    hold(w.watch?.chatId, 'reports')
    for (const step of w.steps) {
      if (step.kind === 'chat') hold(step.chat, 'workflow')
      else if (step.kind === 'room') hold(step.room, 'workflow')
    }
  }
  for (const r of Object.values(s.workflowRuns).flat()) {
    if (r.status !== 'running' && r.status !== 'waiting') continue
    hold(r.chat?.chatId, 'workflow')
    for (const v of r.visits) {
      hold(v.chatId, 'workflow')
      for (const i of v.items ?? []) hold(i.chatId, 'workflow')
    }
  }
  for (const r of s.routines) {
    // Also while it is off: turned on again, it posts there.
    if (r.target.kind === 'chat') hold(r.target.chatId, 'routine')
    hold(r.watch?.chatId, 'reports')
  }
  for (const r of Object.values(s.routineRuns).flat()) if (ROUTINE_OPEN.includes(r.status)) hold(r.chatId, 'routine')
  for (const r of s.reminders) if (r.done === null && r.target.kind === 'chat') hold(r.target.chatId, 'reminder')
  return out
}
