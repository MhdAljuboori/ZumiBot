import { describe, expect, it, vi } from 'vitest'
import type { WebSocket } from 'ws'
import type { ChatMeta } from '@zumibot/shared/types'
import { ZUMI_BOT_NAME } from '@zumibot/shared/zumiBot'
import { createHandlers, type HandlerDeps } from '../../src/rpc/handlers'
import { CHAT_ARG } from '../../src/rpc/embedGuard'
import { PANEL_METHODS, PANEL_TEXT, createPanelHub, panelHandlers, type PanelHubDeps } from '../../src/rpc/panelHub'

const chats: Record<string, Partial<ChatMeta>> = { c1: { id: 'c1' }, site: { id: 'site', embed: { embedId: 'e', visitorId: 'v' } } }
const deps = (handlers: PanelHubDeps['handlers']): PanelHubDeps => ({
  handlers,
  connHandlers: {},
  chat: async (id) => (chats[id] as ChatMeta) ?? null,
  lastFolders: async () => ({ bob: '/shop', eve: '/other' }),
  record: async () => ({}) as never,
  discard: async () => undefined,
  isValid: async () => true
})
const every = Object.fromEntries(Object.keys(createHandlers({} as HandlerDeps)).map((k) => [k, vi.fn(async () => k)]))

describe('what a paired browser may call', () => {
  it('names only methods that exist', () => {
    expect([...PANEL_METHODS].filter((m) => !(m in every))).toEqual([])
  })
  it('has nothing of the machine, the settings, the secrets or the sign-in', () => {
    const areas = new Set(Object.keys(panelHandlers(deps(every))).map((k) => k.split(':')[0]))
    expect([...areas].sort()).toEqual(['agents', 'app', 'approvals', 'attachments', 'chats', 'media', 'sidebar', 'tab', 'webpick'])
    const has = panelHandlers(deps(every))
    for (const m of [
      'chats:remove',
      'chats:setMembers',
      'agents:read',
      'agents:save',
      'app:setClaudePath',
      'webpick:pair',
      'webpick:list',
      'app:setAutoArchive',
      'app:countAutoArchive'
    ])
      expect(has[m], m).toBeUndefined()
    // Of the server's settings it may write only the look-and-feel switches (snow, undo send, time left).
    expect(Object.keys(has).filter((m) => m.startsWith('app:set') || m.startsWith('approvals:remove'))).toEqual(['app:setUiPrefs'])
  })
  it('leaves website visitors out of every chat method and of the list', async () => {
    const h = panelHandlers(deps({ ...every, 'chats:list': async () => Object.values(chats) }))
    for (const m of PANEL_METHODS) {
      const at = CHAT_ARG[m]
      if (!at || at.prop !== undefined) continue
      const args = Array.from({ length: at.arg + 1 }, () => 'site')
      await expect(h[m]!(...args), m).rejects.toThrow()
    }
    expect(await h['chats:list']!()).toEqual([{ id: 'c1' }])
  })
  describe('the folder of a new chat', () => {
    const used: Partial<ChatMeta>[] = [
      { id: 'c1', agentName: 'eve', cwd: '/api' },
      { id: 'c2', agentName: 'eve', cwd: '/data/worktrees/x', worktree: { folder: '/site' } as ChatMeta['worktree'] },
      { id: 'c3', agentName: 'eve', cwd: '/home/u/zumibot/cache/2026-12-26-ab' },
      { id: 'c4', agentName: ZUMI_BOT_NAME, cwd: '/home/u/.claude/agents' },
      { id: 'c5', agentName: 'eve', cwd: '/visitors', embed: { embedId: 'e', visitorId: 'v' } }
    ]
    const make = () => {
      const create = vi.fn(async () => 'made')
      return { create, h: panelHandlers(deps({ ...every, 'chats:create': create, 'chats:list': async () => used })) }
    }
    it('may be a fresh one, any agent’s last one or one a chat was started in', async () => {
      const { h, create } = make()
      for (const cwd of [null, '/shop', '/other', '/api', '/site']) expect(await h['chats:create']!('bob', cwd), String(cwd)).toBe('made')
      expect(create).toHaveBeenCalledTimes(5)
      expect(await h['app:gitFolder']!('/api')).toBe('app:gitFolder')
    })
    it('is refused anywhere else', async () => {
      const { h, create } = make()
      const paths = ['/etc', '/api/..', '/data/worktrees/x', '/home/u/zumibot/cache/2026-12-26-ab', '/home/u/.claude/agents', '/visitors']
      for (const cwd of [...paths, undefined, 'scratch']) {
        await expect(h['chats:create']!('bob', cwd), String(cwd)).rejects.toThrow(PANEL_TEXT.folder)
        await expect(h['app:gitFolder']!(cwd), String(cwd)).rejects.toThrow(PANEL_TEXT.folder)
      }
      expect(create).not.toHaveBeenCalled()
    })
    it('is not checked for Zumi Bot, which always runs in its own', async () => {
      expect(await make().h['chats:create']!(ZUMI_BOT_NAME, '/home/u/.claude/agents')).toBe('made')
    })
  })
})

describe('what a paired browser hears', () => {
  it('gets listed events in order, and none of a website visitor', async () => {
    const got: { event: string; payload: { chatId?: string } }[] = []
    const ws = {
      readyState: 1,
      OPEN: 1,
      on: vi.fn(),
      send: (t: string) => got.push(JSON.parse(t)),
      close: vi.fn(),
      terminate: vi.fn(),
      ping: vi.fn()
    }
    const hub = createPanelHub(deps({}))
    hub.attach(ws as unknown as WebSocket, 'b1')
    const push = (chatId: string): void => hub.broadcast({ event: 'chats:push', payload: { chatId, kind: 'delta', text: 'x' } as never })
    push('c1')
    push('site')
    hub.broadcast({ event: 'vault:changed', payload: null as never })
    push('c1')
    hub.broadcast({ event: 'app:uiPrefs', payload: { snow: false } })
    await vi.waitFor(() => expect(got).toHaveLength(3))
    expect(got.map((e) => e.payload.chatId ?? e.event)).toEqual(['c1', 'c1', 'app:uiPrefs'])
    hub.dispose()
  })
})
