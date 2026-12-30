import { expect, it } from 'vitest'
import vm from 'node:vm'
import { scriptableScript } from '../src/state/glanceScript'

for (const size of ['small', 'medium'])
  for (const failure of ['', '401', 'network', 'no-token']) {
    it(`${size}: ${failure || 'live'}`, async () => {
      const text: string[] = []
      const saved = new Map<string, string>()
      if (failure !== 'no-token') saved.set('zumibot-glance:https://example.com', 'PRIVATE-TOKEN')
      class Widget {
        url = ''
        refreshAfterDate?: Date
        addText(s: string) {
          text.push(s)
          return { textColor: null, font: null }
        }
        addDate(d: Date) {
          text.push(d.toISOString())
          return { applyRelativeStyle() {} }
        }
        addSpacer() {}
        setPadding() {}
      }
      const context = {
        config: { runsInApp: false, widgetFamily: size },
        Keychain: {
          contains: (k: string) => saved.has(k),
          get: (k: string) => saved.get(k),
          set: (k: string, v: string) => saved.set(k, v)
        },
        Request: class {
          response = { statusCode: failure === '401' ? 401 : 200 }
          async loadJSON() {
            if (failure === 'network') throw Error()
            return { v: 1, currency: 'USD', running: 2, waiting: 3, spentToday: 1.23, at: Date.now() }
          }
        },
        ListWidget: Widget,
        Color: class {
          static dynamic() {
            return null
          }
        },
        Font: { systemFont: () => null, boldSystemFont: () => null },
        Script: { setWidget() {}, complete() {} },
        Date
      }
      await vm.runInNewContext(`(async () => {${scriptableScript('https://example.com')} })()`, context)
      expect(text.join(' ')).not.toContain('PRIVATE-TOKEN')
      if (failure) {
        expect(text).toContain('Offline')
        expect(text.join(' ')).not.toContain('1.23')
      } else expect(text.join(' ')).toContain('1.23')
    })
  }

it('asks once in-app through a secure field and keeps the token in Keychain only', async () => {
  const saved = new Map<string, string>()
  const text: string[] = []
  let secure = 0
  let header: unknown
  class Widget {
    addText(s: string) {
      text.push(s)
      return {}
    }
    addDate() {
      return { applyRelativeStyle() {} }
    }
    addSpacer() {}
    setPadding() {}
    async presentSmall() {}
  }
  const context = {
    config: { runsInApp: true, widgetFamily: 'small' },
    Keychain: { contains: (k: string) => saved.has(k), get: (k: string) => saved.get(k), set: (k: string, v: string) => saved.set(k, v) },
    Alert: class {
      addSecureTextField() {
        secure++
      }
      addAction() {}
      addCancelAction() {}
      async presentAlert() {
        return 0
      }
      textFieldValue() {
        return 'PRIVATE-TOKEN'
      }
    },
    Request: class {
      response = { statusCode: 200 }
      set headers(h: unknown) {
        header = h
      }
      async loadJSON() {
        return { v: 1, currency: 'USD', running: 1, waiting: 2, spentToday: 3, at: 100 }
      }
    },
    ListWidget: Widget,
    Color: class {
      static dynamic() {
        return null
      }
    },
    Font: { systemFont: () => null },
    Script: { setWidget() {}, complete() {} },
    Date
  }
  for (let n = 0; n < 2; n++) await vm.runInNewContext(`(async () => {${scriptableScript('https://example.com')} })()`, context)
  expect(secure).toBe(1)
  expect(header).toEqual({ Authorization: 'Bearer PRIVATE-TOKEN' })
  expect(text.join(' ')).not.toContain('PRIVATE-TOKEN')
  expect([...saved.keys()]).toEqual(['zumibot-glance:https://example.com', 'zumibot-glance:https://example.com:at'])
})

it('asks again in the app when the saved token was revoked, and only there', async () => {
  const run = async (runsInApp: boolean) => {
    const saved = new Map([['zumibot-glance:https://example.com', 'OLD']])
    const text: string[] = []
    let used = ''
    const context = {
      config: { runsInApp, widgetFamily: 'small' },
      Keychain: {
        contains: (k: string) => saved.has(k),
        get: (k: string) => saved.get(k),
        set: (k: string, v: string) => saved.set(k, v),
        remove: (k: string) => saved.delete(k)
      },
      Alert: class {
        addSecureTextField() {}
        addAction() {}
        addCancelAction() {}
        async presentAlert() {
          return 0
        }
        textFieldValue() {
          return 'NEW'
        }
      },
      Request: class {
        get response() {
          return { statusCode: used === 'Bearer NEW' ? 200 : 401 }
        }
        set headers(h: { Authorization: string }) {
          used = h.Authorization
        }
        async loadJSON() {
          return used === 'Bearer NEW'
            ? { v: 1, currency: 'USD', running: 1, waiting: 2, spentToday: 3, at: 100 }
            : { error: 'Unauthorized' }
        }
      },
      ListWidget: class {
        addText(s: string) {
          text.push(s)
          return {}
        }
        addDate() {
          return { applyRelativeStyle() {} }
        }
        addSpacer() {}
        setPadding() {}
        async presentSmall() {}
      },
      Color: class {
        static dynamic() {
          return null
        }
      },
      Font: { systemFont: () => null },
      Script: { setWidget() {}, complete() {} },
      Date
    }
    await vm.runInNewContext(`(async () => {${scriptableScript('https://example.com')} })()`, context)
    return { token: saved.get('zumibot-glance:https://example.com'), offline: text.includes('Offline') }
  }
  expect(await run(true)).toEqual({ token: 'NEW', offline: false })
  expect(await run(false)).toEqual({ token: 'OLD', offline: true })
})
