import { useCallback, useEffect, useRef, useState } from 'react'
import { GLANCE_API, GLANCE_CAPS, type GlanceToken, type GlanceTokensView } from '@zumibot/shared/glance'
import { api } from '../api'
import { errorMessage } from '../errors'
import { scriptableScript } from '../state/glanceScript'
import { lastUsedText } from '../state/peersForm'
import { isNotConnected } from '../state/resync'
import { useConnected } from '../useConnected'
import { ConfirmDialog } from './ConfirmDialog'

/** Settings › Phone widget: make a read-only token (shown once), copy the Scriptable script, and revoke a token. */
export function GlanceSettings() {
  const [view, setView] = useState<GlanceTokensView | null>(null)
  const [name, setName] = useState('')
  const [token, setToken] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState<'token' | 'script' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<GlanceToken | null>(null)
  // Outlives renders: a slow answer must not overwrite a newer view.
  const gen = useRef(0)

  const connected = useConnected()
  const load = useCallback(async (): Promise<void> => {
    const g = ++gen.current
    try {
      const v = await api.glance.tokens()
      if (g === gen.current) setView(v)
    } catch (e) {
      if (g === gen.current && !isNotConnected(e)) setError(errorMessage(e))
    }
  }, [])
  // Asked again on each reconnect: a change pushed while the socket was down is missed.
  useEffect(() => {
    if (!connected) return
    void load()
    return api.glance.onTokens((v) => {
      gen.current++
      setView(v)
    })
  }, [connected, load])
  useEffect(() => {
    if (copied === null) return
    const t = setTimeout(() => setCopied(null), 1500)
    return () => clearTimeout(t)
  }, [copied])

  const act = async (fn: () => Promise<GlanceTokensView>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const v = await fn()
      gen.current++
      setView(v)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const create = (): Promise<void> =>
    act(async () => {
      const r = await api.glance.createToken(name.trim())
      setToken(r.token)
      setName('')
      return r.view
    })
  const copy = (what: 'token' | 'script', text: string): void => {
    navigator.clipboard.writeText(text).then(
      () => setCopied(what),
      () => setError('This browser did not allow copying.')
    )
  }
  const full = view !== null && view.tokens.length >= GLANCE_CAPS.tokens

  return (
    <div data-testid="settings-widget">
      <p className="set-intro">
        Running agents, items waiting for you and today’s spend on your phone’s home screen. A widget’s token reads those three numbers and
        nothing else: no chats, names or messages.
      </p>
      {error !== null && (
        <p className="set-note bad" role="alert" data-testid="widget-error">
          {error}
        </p>
      )}

      <div className="set-card">
        <form
          className="set-block"
          onSubmit={(e) => {
            e.preventDefault()
            void create()
          }}
        >
          <label className="set-label" htmlFor="widget-name">
            Make a token
          </label>
          <div className="set-key">
            <input
              id="widget-name"
              className="field"
              placeholder="Name, such as My iPhone"
              maxLength={GLANCE_CAPS.nameChars}
              value={name}
              data-testid="widget-name"
              onChange={(e) => setName(e.target.value)}
            />
            <button
              type="submit"
              className="btn small"
              data-testid="widget-create"
              disabled={busy || !connected || full || name.trim() === ''}
            >
              Create token
            </button>
          </div>
          {full && <p className="set-hint">You have {GLANCE_CAPS.tokens} tokens, the most there can be. Revoke one to make another.</p>}
        </form>
        {token !== null && (
          <div className="set-block" data-testid="widget-issued">
            <div className="set-key">
              <input
                className="field"
                readOnly
                aria-label="Widget token"
                data-testid="widget-token"
                value={token}
                onFocus={(e) => e.currentTarget.select()}
              />
              <button type="button" className="btn small" onClick={() => copy('token', token)}>
                {copied === 'token' ? 'Copied' : 'Copy'}
              </button>
              <button type="button" className="btn small" data-testid="widget-done" onClick={() => setToken(null)}>
                Done
              </button>
            </div>
            <p className="set-hint">Copy it now: it is shown only here, this once.</p>
          </div>
        )}
        <div className="set-row">
          <span className="set-text">
            <span className="set-label">Scriptable script</span>
            <span className="set-hint">
              For iPhone. Paste it into a new script in the free Scriptable app and run it there once. It asks for the token and keeps it in
              the phone’s Keychain. Then add a small or medium Scriptable widget and pick the script.
            </span>
          </span>
          <button
            type="button"
            className="btn small"
            data-testid="widget-script"
            onClick={() => copy('script', scriptableScript(location.origin))}
          >
            {copied === 'script' ? 'Copied' : 'Copy script'}
          </button>
        </div>
        <div className="set-block">
          <span className="set-label">Android</span>
          <p className="set-hint">
            Use a widget app that can send a header. Have it GET <code>{`${location.origin}${GLANCE_API}`}</code> with the header{' '}
            <code>Authorization: Bearer</code> and the token after it.
          </p>
        </div>
      </div>

      <h2 className="set-group">Tokens</h2>
      {view && view.tokens.length === 0 && <p className="set-hint">None yet.</p>}
      {view && view.tokens.length > 0 && (
        <div className="set-card">
          {view.tokens.map((t) => (
            <div key={t.id} className="set-row" data-testid="widget-row">
              <span className="set-text">
                <span className="set-name">{t.name}</span>
                <span className="set-hint">{lastUsedText(t.lastUsedAt, Date.now())}</span>
              </span>
              <button type="button" className="btn small danger" disabled={busy || !connected} onClick={() => setConfirm(t)}>
                Revoke
              </button>
            </div>
          ))}
        </div>
      )}
      <p className="set-hint">Log out everywhere does not revoke these. Revoke a lost phone’s token here.</p>
      {confirm && (
        <ConfirmDialog
          title={`Revoke ${confirm.name}?`}
          message="Its widget shows Offline from its next update. To use it again, make a new token."
          buttons={[
            { label: 'Cancel', value: 'cancel' },
            { label: 'Revoke', value: 'revoke', danger: true }
          ]}
          onResolve={(v) => {
            if (v === 'revoke') void act(() => api.glance.removeToken(confirm.id))
            setConfirm(null)
          }}
        />
      )}
    </div>
  )
}
