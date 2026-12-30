import { GLANCE_V, runningTurns, roundUsd, type GlanceSnapshot } from '@zumibot/shared/glance'
import { askingOf, type TodoItem } from '@zumibot/shared/todos'
import { isDue, type Reminder } from '@zumibot/shared/reminders'
import { dayOf } from '@zumibot/shared/spendCaps'
import type { RpcEvent } from '@zumibot/shared/rpc'
import type { ChatMeta } from '@zumibot/shared/types'

type Read<T> = () => T | Promise<T>
export interface GlanceDeps {
  cards: Read<number>
  approvals: Read<number>
  todos: Read<readonly TodoItem[]>
  coach: Read<number>
  autoskill: Read<number>
  reminders: Read<readonly Reminder[]>
  chats: Read<readonly ChatMeta[]>
  spentSince(from: number, timeZone: string): Promise<number>
  timeZone(): Promise<string>
  now(): number
  changed(snapshot: GlanceSnapshot): void
  log(line: string): void
}
const DEBOUNCE_MS = 300
const MAX_WAIT_MS = 2000
const TICK_MS = 60_000

const EVENTS: ReadonlySet<string> = new Set([
  'todos:changed',
  'workflows:changed',
  'coach:changed',
  'agents:changed', // a coach offer for a deleted agent leaves the Inbox
  'autoskill:changed',
  'reminders:changed',
  'usage:changed'
])
/** Streamed text and items move no number, and come many times a second. */
const moves = (e: RpcEvent): boolean =>
  e.event === 'chats:push' ? e.payload.kind !== 'delta' && e.payload.kind !== 'items' : EVENTS.has(e.event)

const same = (a: GlanceSnapshot, b: GlanceSnapshot): boolean =>
  a.running === b.running && a.waiting === b.waiting && a.spentToday === b.spentToday

/** The only place the Glance numbers are made (docs/architecture/glance.md). */
export class GlanceService {
  private flight: { gen: number; read: Promise<GlanceSnapshot> } | null = null
  private gen = 0 // changes seen: a read that began before one is not shared after it
  private spend: { key: string; version: number; usd: number } | null = null
  private version = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private tick: ReturnType<typeof setInterval> | null = null
  private first = 0
  private last: GlanceSnapshot | null = null
  private ahead = false // a caller was given numbers newer than the last event, so the next one goes out even if they moved back
  private failing = false
  private stopped = false
  constructor(private readonly d: GlanceDeps) {}

  async waiting(): Promise<number> {
    const [cards, approvals, todos, coach, autoskill, reminders] = await Promise.all([
      this.d.cards(),
      this.d.approvals(),
      this.d.todos(),
      this.d.coach(),
      this.d.autoskill(),
      this.d.reminders()
    ])
    return cards + approvals + askingOf(todos).length + coach + autoskill + reminders.filter(isDue).length
  }
  async snapshot(): Promise<GlanceSnapshot> {
    const s = await this.fresh()
    if (this.last && !same(s, this.last)) {
      this.ahead = true
      this.schedule()
    }
    return s
  }

  private fresh(): Promise<GlanceSnapshot> {
    if (this.flight?.gen === this.gen) return this.flight.read
    const flight = {
      gen: this.gen,
      read: this.read().finally(() => {
        if (this.flight === flight) this.flight = null
      })
    }
    this.flight = flight
    return flight.read
  }

  private async read(): Promise<GlanceSnapshot> {
    const at = this.d.now()
    const zone = await this.d.timeZone()
    const { start } = dayOf(at, zone)
    const key = `${zone}:${start}`
    const version = this.version
    const [waiting, chats, usd] = await Promise.all([
      this.waiting(),
      this.d.chats(),
      this.spend?.key === key && this.spend.version === version ? this.spend.usd : this.d.spentSince(start, zone)
    ])
    this.spend = { key, version, usd }
    return { v: GLANCE_V, running: runningTurns(chats), waiting, spentToday: roundUsd(usd), currency: 'USD', at }
  }

  poke(e: RpcEvent): void {
    if (!moves(e)) return
    this.gen++
    if (e.event === 'usage:changed') this.version++
    this.schedule()
  }

  private schedule(): void {
    if (this.stopped) return
    if (!this.timer) this.first = this.d.now()
    else clearTimeout(this.timer)
    this.timer = setTimeout(
      () => {
        this.timer = null
        void this.emit()
      },
      Math.max(0, Math.min(DEBOUNCE_MS, MAX_WAIT_MS - (this.d.now() - this.first)))
    )
    this.timer.unref()
  }

  private async emit(): Promise<void> {
    try {
      const gen = this.gen
      const s = await this.fresh()
      this.failing = false
      // A change during the read has its own emit coming, with newer numbers.
      if (this.stopped || gen !== this.gen) return
      if (this.last && !this.ahead && same(s, this.last)) return
      this.last = s
      this.ahead = false
      this.d.changed(s)
    } catch {
      // Once per outage: the tick tries again every minute. No error text, it can hold a path.
      if (!this.failing) this.d.log('Glance snapshot failed')
      this.failing = true
    }
  }

  start(): void {
    if (this.tick) return
    this.stopped = false
    this.schedule()
    // Midnight and a new time zone change the numbers with no event.
    this.tick = setInterval(() => this.schedule(), TICK_MS)
    this.tick.unref()
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    if (this.tick) clearInterval(this.tick)
    this.timer = this.tick = null
  }
}
