import { it, expect } from 'vitest'
import { runningTurns, roundUsd, isWaitingRequest } from '../src/glance'
import { dayOf } from '../src/spendCaps'
it('counts room members but not archived or embedded turns', () => {
  expect(
    runningTurns([
      { inFlight: true },
      { inFlight: true, group: { active: ['a', 'b'] } },
      { inFlight: true, archivedAt: 2 },
      { inFlight: true, embed: {} }
    ] as never)
  ).toBe(3)
  expect(roundUsd(1.236)).toBe(1.24)
  for (const type of ['vault-approval', 'screen-request', 'tab-request', 'input-request'])
    expect(isWaitingRequest({ type, request: { status: 'pending' } } as never)).toBe(true)
})
it('uses local midnight including DST days', () => {
  expect(dayOf(Date.parse('2026-12-29T21:01:00Z'), 'Asia/Baghdad').start).toBe(Date.parse('2026-12-29T21:00:00Z'))
  expect(dayOf(Date.parse('2026-03-08T18:00:00Z'), 'America/New_York').start).toBe(Date.parse('2026-03-08T05:00:00Z'))
  expect(dayOf(Date.parse('2026-11-01T18:00:00Z'), 'America/New_York').start).toBe(Date.parse('2026-11-01T04:00:00Z'))
})
