import { declaration } from '../declarations.ts'
import { preferenceRequest } from '../memory.ts'
import { planCreationPattern } from '../planning/planning-chat.ts'

type Step = 'conversation' | 'planning-read' | 'planning-write'
export type AgentTask = { id: number; text: string; specialist: Step; dependsOn?: number }

const nextAction =
  /\s*(?:;|[\n।]+)\s*|\s+(?:and\s+then|then|phir|फिर)\s+|\s+(?:and|also|aur|और)(?=\s+(?:please |could you |can you )?(?:show|find|compare|recommend|remember|track|add|create|preview|view|how much|mere|mera|is hafte|इस हफ्ते|मेरे|मेरा)(?:\b|\s))\s+/iu
const sequence = /\b(?:then|phir)\b|(?:^|\s)फिर(?:\s|$)/iu
const protectedLanguage =
  /\b(?:mat karo|nahi|nahin|pakka karo|radd karo|confirm karo|cancel karo)\b|मत करो|नहीं|एलर्जी|बिना|पुष्टि|कन्फर्म|रद्द|पक्का/iu

export function canonicalClause(clause: string) {
  const input = clause.replace(/^(?:please |(?:could|can) you )+/iu, '').trim()
  const draft = input
    .replace(/[०-९]/gu, (d) => String(d.charCodeAt(0) - 2406))
    .match(
      /^(?:kal|कल) (?:se|से) (daily|weekly|दैनिक|साप्ताहिक) (breakfast|lunch|dinner|नाश्ता|लंच|डिनर) (?:plan|प्लान) ₹?(\d+) (?:ke andar banao|के अंदर बनाओ)$/iu,
    )
  if (draft) {
    const duration = /daily|दैनिक/i.test(draft[1]) ? 'daily' : 'weekly'
    const meal = draft[2]
      .replace('नाश्ता', 'breakfast')
      .replace('लंच', 'lunch')
      .replace('डिनर', 'dinner')
    return (
      'Create a ' + duration + ' meal plan for ' + meal + ' starting tomorrow under ' + draft[3]
    )
  }
  const menu = input.match(
    /^(?:mujhe |मुझे )?(R[0-9]{3}) (?:ka |का )?(?:menu|मेनू|मेन्यू) (?:dikhao|दिखाओ|दिखाइए)[?.!]?$/iu,
  )
  if (menu) return 'Show menu for ' + menu[1].toUpperCase()
  if (/^(?:teesra|tisra|तीसरा) (?:wala |वाला )?(?:add karo|ऐड करो|जोड़ो)[?.!]?$/iu.test(input))
    return 'Add the third one'
  if (/^(?:chautha|चौथा) (?:wala |वाला )?(?:add karo|ऐड करो|जोड़ो)[?.!]?$/iu.test(input))
    return 'Add the fourth one'
  const history =
    /^(?:mere|मेरे) (?:orders|ऑर्डर|order history|ऑर्डर हिस्ट्री) (?:dikhao|दिखाओ|दिखाइए)[?.!]?$/iu
  if (history.test(input)) return 'Show my orders'
  if (/^(?:mera|मेरा) (?:order|ऑर्डर) (?:kahan hai|कहाँ है|kidhar hai)[?.!]?$/iu.test(input))
    return 'Track my latest order'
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
  if (/^(?:mere|मेरे) (?:group orders|ग्रुप ऑर्डर) (?:dikhao|दिखाओ)[?.!]?$/iu.test(input))
    return 'Show my group orders'
  if (/^(?:mere|मेरे) (?:scheduled drafts|ड्राफ्ट) (?:dikhao|दिखाओ)[?.!]?$/iu.test(input))
    return 'Show my scheduled drafts'
  if (/^(?:doosra|dusra|दूसरा) (?:wala |वाला )?(?:add karo|ऐड करो|जोड़ो)[?.!]?$/iu.test(input))
    return 'Add the second one'
  const search = input.match(
    /^(?:mujhe |मुझे |please mujhe )?(.+?) (?:dikhao|dikhaiye|dhundo|khojo|दिखाओ|दिखाइए|खोजो|ढूंढो)[?.!]?$/iu,
  )
  return search ? 'Find ' + search[1] : input
}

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
      : correctedPlanningRead(clause) && !explicit[index].declared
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
    !/^(?:how much (?:have i spent|did i spend)(?: (?:this|last|previous) (?:week|month))?|(?:show|list|open|view) (?:my |saved )*(?:meal plans?|scheduled drafts?|group orders?|spending summary))[?.!]?$/iu.test(
      clause,
    ) ||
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
    /\b(?:add|buy|checkout|delete|remove|reorder|approve|replace|substitute|swap|track|order|lao|mangao|hatao)\b|जोड़ो|ऐड|मंगाओ|हटाओ/iu.test(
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

// Recovery accepts only unambiguous reads. Never infer a write from a saved correction.
export function accountRead(text: string) {
  const clause = canonicalClause(text.trim())
  if (/^(?:view|show|open|check) (?:my )?(?:cart|basket)[?.!]?$/iu.test(clause)) return 'cart'
  if (
    /^(?:(?:show|view|list) (?:my )?(?:orders|order history)|mere orders dikhao|मेरे ऑर्डर दिखाओ)[?.!]?$/iu.test(
      clause,
    )
  )
    return 'history'
  if (
    /^(?:track (?:my )?(?:latest |last )?order|(?:my )?order status|mera order kahan hai|मेरा ऑर्डर कहाँ है)[?.!]?$/iu.test(
      clause,
    )
  )
    return 'latest'
  return null
}

// Recovery deliberately resolves an exact restaurant identity, never a fuzzy match.
export function correctedMenuRead(text: string) {
  return (
    /^(?:show (?:me )?(?:the )?)?menu (?:for|of) (R[0-9]{3})[?.!]?$/i
      .exec(canonicalClause(text.trim()))?.[1]
      .toUpperCase() ?? null
  )
}
export function cartOrdinal(text: string) {
  const match = /^add (?:the )?(first|second|third|fourth) one[?.!]?$/i.exec(
    canonicalClause(text.trim()),
  )
  return match ? ['first', 'second', 'third', 'fourth'].indexOf(match[1].toLowerCase()) : -1
}
