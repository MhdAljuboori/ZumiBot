import { useEffect, useRef, useState } from 'react'
import { AUTO_ARCHIVE_DAYS, autoArchiveDaysOf, needsAutoArchiveConfirm, type AutoArchiveDays } from '@zumibot/shared/autoArchive'
import { api } from '../api'
import { autoArchiveConfirm, autoArchiveOption } from '../state/autoArchive'
import { useConnected } from '../useConnected'
import { ConfirmDialog } from './ConfirmDialog'
import { SearchSelect } from './SearchSelect'

/** The Auto-archive choice. One that archives chats at once says how many first, and is not saved until the user agrees. */
export function AutoArchiveSettings() {
  const connected = useConnected()
  const [days, setDays] = useState<AutoArchiveDays | null>(null)
  // The choice being counted, asked about or saved: shown in the box meanwhile.
  const [picked, setPicked] = useState<AutoArchiveDays | null>(null)
  const [ask, setAsk] = useState<{ days: AutoArchiveDays; count: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => void (open.current = false)
  }, [])
  useEffect(() => {
    if (!connected) return
    const off = api.app.onAutoArchiveChanged(setDays)
    api.app.getAutoArchive().then(setDays, () => {})
    return off
  }, [connected])

  const save = async (next: AutoArchiveDays): Promise<void> => {
    try {
      setDays(await api.app.setAutoArchive(next))
    } catch {
      setError('Could not save. Try again.')
    } finally {
      setPicked(null)
    }
  }
  const pick = async (next: AutoArchiveDays): Promise<void> => {
    if (days === null || next === days) return
    setError(null)
    setPicked(next)
    if (!needsAutoArchiveConfirm(days, next)) return save(next)
    try {
      const count = await api.app.countAutoArchive(next)
      // Settings closed meanwhile: nothing was agreed to, so nothing is saved.
      if (!open.current) return
      if (count > 0) setAsk({ days: next, count })
      else await save(next)
    } catch {
      setPicked(null)
      setError('Could not count the quiet chats. Nothing was changed. Try again.')
    }
  }
  const words = ask && autoArchiveConfirm(ask.count, ask.days)
  return (
    <>
      <h2 className="set-group">Chats</h2>
      <div className="set-card">
        <div className="set-row">
          <span className="set-text">
            <span className="set-label">Auto-archive quiet chats</span>
            <span className="set-hint">
              Move chats and rooms nobody wrote in or opened for this long to Archived. Nothing is deleted. Pinned and unread chats stay,
              and so does any chat that still waits on something or has uncommitted changes.
            </span>
            {picked !== null && picked !== 0 && ask === null && (
              <span className="set-hint" role="status" data-testid="auto-archive-counting">
                Checking your chats…
              </span>
            )}
          </span>
          <SearchSelect
            className="field"
            data-testid="auto-archive"
            disabled={days === null || picked !== null}
            value={picked ?? days ?? ''}
            onChange={(v) => void pick(autoArchiveDaysOf(Number(v)))}
          >
            {AUTO_ARCHIVE_DAYS.map((d) => (
              <option key={d} value={d}>
                {autoArchiveOption(d)}
              </option>
            ))}
          </SearchSelect>
        </div>
        {error !== null && (
          <div className="set-block">
            <p className="set-note bad" role="alert" data-testid="auto-archive-error">
              {error}
            </p>
          </div>
        )}
      </div>
      {ask && words && (
        <ConfirmDialog
          title={words.title}
          message={words.message}
          buttons={[
            { label: 'Cancel', value: 'cancel' },
            { label: words.button, value: 'archive' }
          ]}
          onResolve={(v) => {
            setAsk(null)
            if (v === 'archive') void save(ask.days)
            else setPicked(null)
          }}
        />
      )}
    </>
  )
}
