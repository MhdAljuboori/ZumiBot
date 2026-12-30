import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { expect, it, vi } from 'vitest'
import { BareCalls, CALL_FAILED } from '../../src/core/workflows/bareCalls'

const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }))
vi.mock('node:child_process', () => ({ spawn }))

it('keeps the last result across chunks, irrelevant events and oversized lines', async () => {
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stdin: new PassThrough(),
    kill: vi.fn()
  })
  spawn.mockReturnValue(child)
  const calls = new BareCalls({ bin: async () => 'fake', env: async () => ({}), cwd: '/tmp' })
  const image = { type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/png', data: '' } }
  const pending = calls.llm({ source: 'open', model: 'haiku', prompt: 'look', images: [image] }, new AbortController().signal)
  await vi.waitFor(() => expect(spawn).toHaveBeenCalled())
  child.stdout.write(JSON.stringify({ type: 'result', result: 'old' }) + '\n')
  child.stdout.write('x'.repeat(9 * 1024 * 1024))
  child.stdout.write('\n{"type":"assistant","text":"ignored"}\n{"ty')
  child.stdout.write('pe":"result","result":"last","is_error":false}\n{"type":"system"}')
  child.emit('close', 0)
  expect(await pending).toMatchObject({ ok: true, text: 'last' })
})

it('does not expose malformed CLI output in errors', async () => {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stdin: new PassThrough(), kill: vi.fn() })
  spawn.mockClear().mockReturnValue(child)
  const calls = new BareCalls({ bin: async () => 'fake', env: async () => ({}), cwd: '/tmp' })
  const pending = calls.condition(
    {
      source: 'open',
      model: 'haiku',
      prompt: 'look',
      images: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: '' } }]
    },
    new AbortController().signal
  )
  await vi.waitFor(() => expect(spawn).toHaveBeenCalled())
  child.stdout.write('secret CLI text\n')
  child.emit('close', 1)
  expect(await pending).toEqual({ ok: false, limit: null, error: CALL_FAILED })
})

it.each(['llm', 'condition'] as const)('%s keeps no-image input unchanged and reads streamed answers and limits', async (method) => {
  const { llmArgs, conditionArgs } = await import('../../src/core/workflows/bareCalls')
  for (const images of [
    undefined,
    [],
    [{ type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/png', data: '' } }]
  ]) {
    spawn.mockClear()
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stdin: new PassThrough(), kill: vi.fn() })
    let input = ''
    child.stdin.on('data', (chunk) => {
      input += chunk.toString()
    })
    spawn.mockReturnValue(child)
    const calls = new BareCalls({ bin: async () => 'fake', env: async () => ({}), cwd: '/tmp' })
    const prompt = 'look\nYES'
    const pending = calls[method]({ source: 'open', model: 'haiku', prompt, images }, new AbortController().signal)
    await vi.waitFor(() => expect(spawn).toHaveBeenCalled())
    const original = method === 'llm' ? llmArgs('haiku', undefined, undefined) : conditionArgs('haiku')
    if (!images?.length) {
      expect(spawn.mock.calls[0]![1]).toEqual(original)
      expect(input).toBe(prompt)
    } else {
      expect(spawn.mock.calls[0]![1]).toContain('--verbose')
      expect(input).toBe(
        JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: prompt }, ...images] } }) + '\n'
      )
    }
    const result = {
      type: 'result',
      result: 'answer',
      structured_output: { answer: 'yes', reason: 'fine' },
      is_error: false,
      total_cost_usd: 0.01,
      modelUsage: { haiku: { inputTokens: 1, outputTokens: 1, costUSD: 0.01 } }
    }
    child.stdout.write(JSON.stringify(result) + (images?.length ? '\n' : ''))
    child.emit('close', 0)
    expect(await pending).toMatchObject({ ok: true, text: 'answer', ...(method === 'condition' ? { answer: 'yes', reason: 'fine' } : {}) })
  }
})
