import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('answers capabilities and shows every push even when badging rejects', async () => {
  const listeners = new Map<string, (event: any) => void>()
  const setAppBadge = vi.fn().mockRejectedValue(Error('unsupported'))
  const clearAppBadge = vi.fn().mockResolvedValue(undefined)
  const showNotification = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('self', {
    navigator: { setAppBadge, clearAppBadge },
    addEventListener: (type: string, callback: (event: any) => void) => listeners.set(type, callback),
    registration: { showNotification, getNotifications: async () => [] }
  })
  await import('../src/sw/sw')
  const postMessage = vi.fn()
  listeners.get('message')!({ data: { type: 'zumibot-caps' }, ports: [{ postMessage }] })
  expect(postMessage).toHaveBeenCalledWith({ badge: true })
  for (const waiting of [3, 0, undefined]) {
    let done!: Promise<void>
    listeners.get('push')!({
      data: {
        json: () => ({
          v: 1,
          kind: 'test',
          title: 'ZumiBot',
          chatId: null,
          tag: 'test',
          at: 1,
          ...(waiting === undefined ? {} : { waiting })
        })
      },
      waitUntil: (p: Promise<void>) => {
        done = p
      }
    })
    await done
  }
  expect(setAppBadge).toHaveBeenCalledWith(3)
  expect(clearAppBadge).toHaveBeenCalledOnce()
  expect(showNotification).toHaveBeenCalledTimes(3)
})

it('shows the notification even while a badge call hangs', async () => {
  const listeners = new Map<string, (event: any) => void>()
  const showNotification = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('self', {
    navigator: { setAppBadge: () => new Promise(() => {}) },
    addEventListener: (type: string, callback: (event: any) => void) => listeners.set(type, callback),
    registration: { showNotification, getNotifications: async () => [] }
  })
  await import('../src/sw/sw')
  const payload = { v: 1, kind: 'test', title: 'ZumiBot', chatId: null, tag: 'test', at: 1, waiting: 2 }
  listeners.get('push')!({ data: { json: () => payload }, waitUntil: () => {} })
  await vi.waitFor(() => expect(showNotification).toHaveBeenCalledOnce())
})
