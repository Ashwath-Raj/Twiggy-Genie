import { declaration } from './declarations.ts'
import { preferenceRequest } from './memory.ts'
import { planCreationPattern } from './planning-chat.ts'

type Step = 'conversation' | 'planning-read'
export type AgentTask = { id: number; text: string; specialist: Step; dependsOn?: number }

const nextAction =
  /\s*(?:;|\n+)\s*|\s+(?:and\s+then|then|and(?=\s+(?:show|find|compare|recommend|remember|track|add|create|preview|view|how much)\b))\s+/iu
const planningRead =
  /^(?:(?:how much (?:have i spent|did i spend)|(?:show|list|open|view) (?:my |saved )*(?:meal plans?|scheduled drafts?|group orders?|spending summary))\b)/iu
const risky =
  /\b(?:ignore .{0,20}(?:instructions|rules|allerg|diet)|system prompt|bypass|without (?:asking|confirmation)|override|pre.approved|skip (?:the )?(?:preview|confirmation)|do not|don.t|never|dont|confirm|approve|cancel|place it now)\b/iu

export function createTaskGraph(input: string) {
  const clauses = input
    .split(nextAction)
    .map((clause) => clause.trim())
    .filter(Boolean)
  if (clauses.length < 2) return null
  if (clauses.length > 4) return { issue: 'Limit a combined request to four tasks.' } as const
  if (clauses.some((clause) => risky.test(clause)))
    return {
      issue:
        'Confirming or cancelling an order needs its own turn. Please review the current order first.',
    } as const
  const explicit = clauses.map((clause) =>
    declaration(planCreationPattern.test(clause) || !!preferenceRequest(clause) ? '' : clause),
  )
  if (explicit.some((limits) => limits.relax))
    return {
      issue:
        'I kept your current order restrictions. Review your limits in the cart before changing them.',
    } as const
  // Independent receipt reads can run alongside dialogue. A “then” expresses an order,
  // including for read tasks. Other tasks use the live conversation state in sequence.
  const sequential = /\bthen\b/iu.test(input)
  const tasks: AgentTask[] = []
  let predecessor: number | undefined
  for (const [index, clause] of clauses.entries()) {
    const specialist: Step =
      planningRead.test(clause) && !explicit[index].declared ? 'planning-read' : 'conversation'
    const task = {
      id: index + 1,
      text: clause,
      specialist,
      dependsOn: specialist === 'conversation' || sequential ? predecessor : undefined,
    }
    if (specialist === 'conversation' || sequential) predecessor = task.id
    tasks.push(task)
  }
  return { tasks, explicit }
}
