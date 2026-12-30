import type { RequestItem } from '@zumibot/shared/glance'
import { requestLine } from '../state/inbox'

export function InboxRequest({ item }: { item: RequestItem }) {
  return <p>{requestLine(item)}</p>
}
