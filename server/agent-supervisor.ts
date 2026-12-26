import { declaration } from './declarations.ts'
import { preferenceRequest } from './memory.ts'
import { planCreationPattern } from './planning-chat.ts'

type Step = 'conversation' | 'planning-read' | 'planning-write'
export type AgentTask = { id: number; text: string; specialist: Step; dependsOn?: number }

const nextAction =
  /\s*(?:;|[\n।]+)\s*|\s+(?:and\s+then|then|phir|फिर)\s+|\s+(?:and|also|aur|और)(?=\s+(?:please |could you |can you )?(?:show|find|compare|recommend|remember|track|add|create|preview|view|how much|mere|mera|is hafte|इस हफ्ते|मेरे|मेरा)(?:\b|\s))\s+/iu
const sequence = /\b(?:then|phir)\b|(?:^|\s)फिर(?:\s|$)/iu
const protectedLanguage =
  /\b(?:mat karo|nahi|nahin|pakka karo|radd karo|confirm karo|cancel karo)\b|मत करो|नहीं|एलर्जी|बिना|पुष्टि|कन्फर्म|रद्द|पक्का/u

function canonicalClause(clause: string) {
  const input = clause.replace(/^(?:please |(?:could|can) you )+/iu, '').trim()
  const weekly =
    /^(?:is (?:hafte|saptah) (?:mein )?(?:maine )?kitna kharch (?:hua|kiya)|इस (?:हफ्ते|सप्ताह) (?:मैंने )?कितना खर्च (?:हुआ|किया))[?.!]?$/iu
  const monthly =
    /^(?:is mahine (?:mein )?(?:maine )?kitna kharch (?:hua|kiya)|इस महीने (?:मैंने )?कितना खर्च (?:हुआ|किया))[?.!]?$/iu
  if (weekly.test(input)) return 'How much did I spend this week?'
  if (monthly.test(input)) return 'How much did I spend this month?'
  if (/^(?:mere|मेरे) (?:saved )?meal plans? (?:dikhao|dikhaiye|दिखाओ|दिखाइए)[?.!]?$/iu.test(input))
    return 'Show my meal plans'
  if (/^(?:mera|मेरा) (?:cart|कार्ट) (?:dikhao|दिखाओ|दिखाइए)[?.!]?$/iu.test(input)) return 'View cart'
  if (/^(?:pehla|pehli|पहला|पहली) (?:wala |वाला )?(?:add karo|ऐड करो|जोड़ो)[?.!]?$/iu.test(input))
    return 'Add the first one'
  const search = input.match(
    /^(?:mujhe |मुझे |please mujhe )?(.+?) (?:dikhao|dikhaiye|dhundo|khojo|दिखाओ|दिखाइए|खोजो|ढूंढो)[?.!]?$/iu,
  )
  return search ? 'Find ' + search[1] : input
}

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
  if (clauses.some((clause) => risky.test(clause) || protectedLanguage.test(clause)))
    return {
      issue:
        'Confirming or cancelling an order needs its own turn. Please review the current order first.',
    } as const
  const canonical = clauses.map(canonicalClause)
  const explicit = canonical.map((clause) =>
    declaration(planCreationPattern.test(clause) || !!preferenceRequest(clause) ? '' : clause),
  )
  if (explicit.some((limits) => limits.relax))
    return {
      issue:
        'I kept your current order restrictions. Review your limits in the cart before changing them.',
    } as const
  // Independent receipt reads can run alongside dialogue. A “then” expresses an order,
  // including for read tasks. Other tasks use the live conversation state in sequence.
  const sequential = sequence.test(input)
  const tasks: AgentTask[] = []
  let predecessor: number | undefined
  for (const [index, clause] of canonical.entries()) {
    const specialist: Step = planCreationPattern.test(clause)
      ? 'planning-write'
      : planningRead.test(clause) && !explicit[index].declared
        ? 'planning-read'
        : 'conversation'
    const task = {
      id: index + 1,
      text: clause,
      specialist,
      dependsOn: specialist !== 'planning-read' || sequential ? predecessor : undefined,
    }
    if (specialist !== 'planning-read' || sequential) predecessor = task.id
    tasks.push(task)
  }
  return { tasks, explicit }
}

export function correctedPlanningRead(text: string) {
  const clause = canonicalClause(text.trim())
  if (
    nextAction.test(clause) ||
    risky.test(clause) ||
    protectedLanguage.test(clause) ||
    !planningRead.test(clause) ||
    declaration(clause).declared
  )
    return null
  return clause
}

// Recognize only single discovery reads that need no policy change or dialogue state.
export function correctedDiscoveryRead(text: string) {
  const clause = canonicalClause(text.trim())
  if (
    nextAction.test(clause) ||
    risky.test(clause) ||
    protectedLanguage.test(clause) ||
    declaration(clause).declared ||
    /\b(?:under|below|without|except|avoid|bina|sirf|se kam|budget|allergy|allergic|nahi|mat|confirm|hata|karo|aur|and|then|phir)\b|[०-९]|बजट|हटा|जोड़|मंगा|खरीद|ऑर्डर|मत |सिर्फ|से कम|और |फिर /iu.test(
      clause,
    ) ||
    preferenceRequest(clause) ||
    /\b(?:add|buy|checkout|delete|remove|reorder|approve|replace|substitute|swap|track|order|lao|mangao|hatao)\b|जोड़ो|ऐड|मंगाओ|हटाओ/u.test(
      clause,
    )
  )
    return null
  return (
    /^(?:find|search for|show me) ([\p{L}\p{N}][\p{L}\p{M}\p{N} -]{1,99})[?.!]?$/iu.exec(
      clause,
    )?.[1] ?? null
  )
}
