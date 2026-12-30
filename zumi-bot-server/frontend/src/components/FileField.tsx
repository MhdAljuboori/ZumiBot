import { useRef, useState, type ReactNode } from 'react'
import type { Attachment } from '@zumibot/shared/types'
import { ATTACH_MAX_BYTES, stageErrors } from '@zumibot/shared/attachments'
import { api } from '../api'
import { draftFileName, type FileOrigin } from '../state/draftFiles'
import { fieldBlocker, fieldIncoming, fieldUrl, type StagedUploads } from '../state/fileField'
import { DraftAttachments } from './Attachments'

interface Props {
  files: Attachment[]
  savedKey: string | null
  max: number
  staged: StagedUploads
  disabledReason?: string
  onChange(files: Attachment[]): void
  onBusy(busy: boolean): void
  testId: string
  children: ReactNode
}

export function FileField({ files, savedKey, max, staged, disabledReason, onChange, onBusy, testId, children }: Props) {
  const picker = useRef<HTMLInputElement>(null)
  const current = useRef(files)
  current.current = files
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const blocker = fieldBlocker(files.length, max, busy, disabledReason)
  const attach = async (incoming: File[], origin: FileOrigin): Promise<void> => {
    const refusal = fieldIncoming(current.current.length, incoming.length, max, pending.current, disabledReason)
    if (refusal) {
      setError(refusal)
      return
    }
    pending.current = true
    setBusy(true)
    onBusy(true)
    try {
      for (const file of incoming) {
        const name = draftFileName(file, origin, new Date())
        if (file.size > ATTACH_MAX_BYTES) throw new Error(stageErrors.tooBig(name))
        const result = await api.attachments.stageBytes(name, new Uint8Array(await file.arrayBuffer()))
        if (!result.ok) throw new Error(result.error)
        staged.add(result.attachment.id)
        current.current = [...current.current, result.attachment]
        onChange(current.current)
      }
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not attach file')
    } finally {
      pending.current = false
      setBusy(false)
      onBusy(false)
    }
  }
  return (
    <div
      className="file-field"
      data-testid={testId}
      onPaste={(e) => {
        const incoming = Array.from(e.clipboardData.files)
        if (incoming.length) {
          e.preventDefault()
          void attach(incoming, 'paste')
        }
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault()
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files.length) {
          e.preventDefault()
          void attach(Array.from(e.dataTransfer.files), 'drop')
        }
      }}
    >
      {children}
      <DraftAttachments
        files={files.map((attachment) => ({ key: attachment.id, name: attachment.name, status: 'ready', attachment }))}
        urlOf={(file) => fieldUrl(file, savedKey, staged)}
        onRemove={(id) => onChange(files.filter((a) => a.id !== id))}
      />
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        aria-label="Choose attachments"
        onChange={(e) => {
          void attach(Array.from(e.target.files ?? []), 'pick')
          e.target.value = ''
        }}
      />
      <div className="file-field-row">
        <button type="button" className="btn small" disabled={!!blocker} onClick={() => picker.current?.click()}>
          Attach files
        </button>
        {blocker && <span className="rt-hint">{blocker}</span>}
      </div>
      {error && (
        <p className="file-field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
