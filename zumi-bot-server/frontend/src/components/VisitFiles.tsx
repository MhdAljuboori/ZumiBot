import { runFilesKey } from '@zumibot/shared/automationFiles'
import type { Attachment } from '@zumibot/shared/types'
import type { Step } from '@zumibot/shared/workflows'
import { readsStepImage } from '@zumibot/shared/workflowFiles'
import { SentAttachments } from './Attachments'

interface Props {
  label: 'Files in' | 'Files handed on'
  runId: string
  files: Attachment[] | undefined
  testId: string
  /** The step the files came into, to say which ones it could not read. */
  into?: Step
  /** In a room, who handed each file on. */
  by?: { id: string; by: string }[]
}

/** A visit's files, in the run view and in its audit log (the phone's only one). */
export function VisitFiles({ label, runId, files, testId, into, by }: Props) {
  if (!files?.length) return null
  const unread = into?.kind === 'llm' || into?.kind === 'condition' ? files.filter((f) => !readsStepImage(f)) : []
  return (
    <div className="wf-visit-part wf-visit-files" data-testid={testId}>
      <div className="rt-label">{label}</div>
      <SentAttachments chatId={runFilesKey(runId)} attachments={files} />
      {unread.map((f) => (
        <div key={f.id} className="rt-hint">
          {f.name} · Not read by this step
        </div>
      ))}
      {by?.map((h) => (
        <div key={h.id} className="rt-hint">
          {files.find((f) => f.id === h.id)?.name} · {h.by}
        </div>
      ))}
    </div>
  )
}
