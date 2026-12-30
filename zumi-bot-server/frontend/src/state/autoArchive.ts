import { AUTO_ARCHIVE_PER_SWEEP, type AutoArchiveDays } from '@zumibot/shared/autoArchive'

export const autoArchiveOption = (days: AutoArchiveDays): string => (days === 0 ? 'Off' : `After ${days} days`)

/** What the user agrees to before a choice that archives chats at once. */
export function autoArchiveConfirm(count: number, days: AutoArchiveDays): { title: string; message: string; button: string } {
  const one = count === 1
  const chats = one ? '1 chat' : `${count} chats`
  const slow = count > AUTO_ARCHIVE_PER_SWEEP ? ` They go ${AUTO_ARCHIVE_PER_SWEEP} at a time, once an hour.` : ''
  return {
    title: `Archive ${count} quiet ${one ? 'chat' : 'chats'}?`,
    message: `${chats} ${one ? 'has' : 'have'} been quiet for ${days} days or more and ${one ? 'moves' : 'move'} to Archived now.${slow} Nothing is deleted, and you can unarchive ${one ? 'it' : 'any of them'}.`,
    button: `Archive ${chats}`
  }
}
