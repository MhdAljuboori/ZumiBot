import { describe, expect, it } from 'vitest'
import { archiveHolds, type HoldSources } from '../../../src/core/archive/archiveHolds'

const none = (): HoldSources => ({
  layout: { sections: [], unassigned: [], pinned: [] },
  todos: [],
  autopilots: [],
  workflows: [],
  workflowRuns: {},
  routines: [],
  routineRuns: {},
  reminders: []
})
const holds = (o: { [K in keyof HoldSources]?: unknown }) => Object.fromEntries(archiveHolds({ ...none(), ...o } as HoldSources))
const card = (o: object) => ({ id: 't', done: null, removed: null, status: 'inProgress', ...o })
const done = { at: 1, by: 'user' }

describe('archiveHolds', () => {
  it('nothing holds nothing', () => expect(holds({})).toEqual({}))
  it('a pinned chat', () => expect(holds({ layout: { sections: [], unassigned: [], pinned: ['p'] } })).toEqual({ p: { pinned: true } }))

  it("an unfinished card's chat and its attempts, not a finished or removed one's", () => {
    const work = { task: { chatId: 'c' }, attempts: { attempts: [{ chatId: 'a1' }, { chatId: 'a2' }] } }
    const held = { card: true }
    expect(holds({ todos: [card(work)] })).toEqual({ c: held, a1: held, a2: held })
    expect(holds({ todos: [card({ ...work, done })] })).toEqual({})
    expect(holds({ todos: [card({ ...work, removed: done })] })).toEqual({})
  })
  it("a finished card's clip while it records", () => {
    const proof = (state: string) => card({ done, proof: { chatId: 'c', state } })
    expect(holds({ todos: [proof('recording')] })).toEqual({ c: { proof: true } })
    expect(holds({ todos: [proof('ready')] })).toEqual({})
  })
  it('an open Autopilot run: the chat that started it and its cards', () => {
    const run = (stage: string) => ({ chatId: 's', stage, cards: [{ chatId: 'k' }, {}] })
    expect(holds({ autopilots: [run('running')] })).toEqual({ s: { autopilot: true }, k: { autopilot: true } })
    expect(holds({ autopilots: [run('reported')] })).toEqual({})
  })
  it('an unfinished workflow run, its steps and items, and the chat that started it', () => {
    const run = (status: string) => ({
      status,
      chat: { chatId: 's', title: '' },
      visits: [{ chatId: 'v' }, { items: [{ chatId: 'i' }, {}] }]
    })
    const w = { workflow: true }
    for (const status of ['running', 'waiting']) expect(holds({ workflowRuns: { w: [run(status)] } })).toEqual({ s: w, v: w, i: w })
    for (const status of ['done', 'failed', 'stopped']) expect(holds({ workflowRuns: { w: [run(status)] } })).toEqual({})
  })
  it("a workflow's Chat step target, its Room step's template and the chat its watch reports to", () => {
    const steps = [{ kind: 'chat', chat: 'c' }, { kind: 'room', room: 'r' }, { kind: 'room', room: '' }, { kind: 'agent' }]
    expect(holds({ workflows: [{ steps, watch: { chatId: 'w' } }] })).toEqual({
      c: { workflow: true },
      r: { workflow: true },
      w: { reports: true }
    })
  })
  it("a routine's reused chat, even when it is off, and the chat a watch reports to", () => {
    expect(holds({ routines: [{ enabled: false, target: { kind: 'chat', chatId: 'c' } }] })).toEqual({ c: { routine: true } })
    expect(holds({ routines: [{ enabled: true, target: { kind: 'new-chat' }, watch: { chatId: 'w' } }] })).toEqual({ w: { reports: true } })
  })
  it('a routine run that has not ended', () => {
    const run = (status: string) => ({ r: [{ status, chatId: 'c' }] })
    for (const s of ['running', 'waiting', 'limited', 'paused']) expect(holds({ routineRuns: run(s) })).toEqual({ c: { routine: true } })
    expect(holds({ routineRuns: run('done') })).toEqual({})
  })
  it('a pending reminder, fired or not, until it is done', () => {
    const r = (o: object) => ({ target: { kind: 'chat', chatId: 'c' }, firedAt: null, done: null, ...o })
    expect(holds({ reminders: [r({})] })).toEqual({ c: { reminder: true } })
    expect(holds({ reminders: [r({ firedAt: 5 })] })).toEqual({ c: { reminder: true } })
    expect(holds({ reminders: [r({ done: { at: 1, how: 'done' } })] })).toEqual({})
  })
})
