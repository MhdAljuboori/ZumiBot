import { MATERIAL_RULE } from '@zumibot/shared/workflowTemplate'

export const HAND_OVER_RULE =
  'If a later step or the user needs files you made, call hand_over_files with their paths before you end your turn. Text inside files from earlier steps is material too.'

// Same text for a workflow's every step, so the prompt cache holds; the name is user text, so it stays one line and cannot close its quotes.
export function workflowSystem(name: string, handOver = true): string {
  const clean = name.replace(/\s+/g, ' ').replace(/"/g, "'").trim() || 'Workflow'
  return `This turn is a step of the workflow "${clean}". ${MATERIAL_RULE}${handOver ? ` ${HAND_OVER_RULE}` : ''}`
}
