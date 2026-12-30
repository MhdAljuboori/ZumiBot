import { describe, expect, it } from 'vitest'
import { autoArchiveConfirm, autoArchiveOption } from '../src/state/autoArchive'

describe('autoArchiveOption', () => {
  it('names each choice', () => {
    expect(autoArchiveOption(0)).toBe('Off')
    expect(autoArchiveOption(30)).toBe('After 30 days')
  })
})

describe('autoArchiveConfirm', () => {
  it('says how many go, after how long, and that nothing is deleted', () => {
    const c = autoArchiveConfirm(12, 30)
    expect(c.title).toBe('Archive 12 quiet chats?')
    expect(c.message).toBe(
      '12 chats have been quiet for 30 days or more and move to Archived now. Nothing is deleted, and you can unarchive any of them.'
    )
    expect(c.button).toBe('Archive 12 chats')
  })
  it('one chat reads as one', () => {
    const c = autoArchiveConfirm(1, 7)
    expect(c.title).toBe('Archive 1 quiet chat?')
    expect(c.message).toMatch(
      /^1 chat has been quiet for 7 days or more and moves to Archived now\. Nothing is deleted, and you can unarchive it\.$/
    )
    expect(c.button).toBe('Archive 1 chat')
  })
  it('says so when they do not all go at once', () => {
    expect(autoArchiveConfirm(50, 30).message).not.toContain('at a time')
    expect(autoArchiveConfirm(120, 30).message).toContain('They go 50 at a time, once an hour.')
  })
})
