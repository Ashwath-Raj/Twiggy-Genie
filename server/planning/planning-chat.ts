import { all } from '../db.ts'
import { generatePlan, spending } from '../planning.ts'
import { sharedGroups } from '../groups.ts'

export type PlanningTab = 'Meal plans' | 'Scheduled drafts' | 'Shared groups' | 'Spending'
export const planCreationPattern =
  /^(?:please )?(?:create|generate|make) (?:a |my )?(daily|weekly) meal plan for (breakfast|lunch|dinner) (?:starting|from) (today|tomorrow|\d{4}-\d{2}-\d{2}) (?:under|with (?:a )?budget of) (?:rs\.?\s*|₹\s*)?(\d+)[?.!]?$/i
type PlanningAnswer = { kind: 'results' | 'clarify'; text: string; planningTab: PlanningTab }
const day = 86400000
const dateInIndia = (ms: number) => new Date(ms + 330 * 60000).toISOString().slice(0, 10)
const amount = (n: number) => '₹' + n.toLocaleString('en-IN')

export function planningDraftInput(text: string, reference = Date.now()) {
  const create = text.trim().toLowerCase().match(planCreationPattern)
  if (!create) return null
  const [, duration, meal, start, budget] = create
  const name = meal[0].toUpperCase() + meal.slice(1)
  return {
    name: name + ' plan',
    start:
      start === 'today'
        ? dateInIndia(reference)
        : start === 'tomorrow'
          ? dateInIndia(reference + day)
          : start,
    days: duration === 'daily' ? 1 : 7,
    meals: [name],
    budget: Number(budget),
  }
}

// Action buttons route to the same forms used by the storefront. Never persist invitation or checkout credentials in replies.
export function planningChat(
  uid: number,
  input: string,
  allowWrites = true,
  writeKey?: string,
  before?: (write: boolean) => void,
): PlanningAnswer | null {
  const text = input
    .trim()
    .toLowerCase()
    .replace(/[?.!]$/, '')
  if (
    /\b(?:spending (?:insights|summary|this|last)|(?:weekly|monthly|my) spend(?:ing)?|how much (?:have i spent|did i spend))\b/.test(
      text,
    )
  ) {
    before?.(false)
    const period = /month/.test(text) ? 'month' : 'week'
    const now = Date.now(),
      current = dateInIndia(now)
    const currentDay = new Date(current + 'T12:00:00Z')
    const prior =
      period === 'week'
        ? dateInIndia(now - 7 * day)
        : new Date(Date.UTC(currentDay.getUTCFullYear(), currentDay.getUTCMonth(), 0, 12))
            .toISOString()
            .slice(0, 10)
    const s = spending(uid, period, /\b(?:last|previous)\b/.test(text) ? prior : current)
    return {
      kind: 'results',
      planningTab: 'Spending',
      text:
        'From ' +
        s.start +
        ' to ' +
        s.end +
        ' you spent ' +
        amount(s.total) +
        ' across ' +
        s.orders +
        ' orders, averaging ' +
        amount(s.average) +
        '. Your allocated group share was ' +
        amount(s.contributionTotal) +
        '. Open Spending for restaurant, cuisine and meal comparisons.',
    }
  }
  if (
    /\b(?:scheduled (?:orders?|drafts?)|schedule (?:my|a|an|this) (?:next |recurring )?(?:cart|order|meal)|remind me to (?:order|review)|order reminders?)\b/.test(
      text,
    )
  ) {
    before?.(false)
    const rows = all<{ due: number; label: string }>(
      "SELECT due,label FROM draft_reminders WHERE uid=? AND status='active' ORDER BY due",
      uid,
    )
    const next = rows[0]
    return {
      kind: 'results',
      planningTab: 'Scheduled drafts',
      text:
        (next
          ? 'You have ' +
            rows.length +
            ' active scheduled drafts. Next: ' +
            next.label +
            ' on ' +
            new Date(next.due).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) +
            ' IST. '
          : 'You have no active scheduled drafts. ') +
        'Open Scheduled drafts to repeat a cart or receipt, set quiet hours or prepare a due meal for checkout.',
    }
  }
  if (
    /\b(?:shared (?:groups?|carts?)|my (?:group orders?|groups?)|(?:create|start|join|show|open) (?:a |my |the )?group (?:order|cart|session))\b/.test(
      text,
    )
  ) {
    before?.(false)
    const groups = sharedGroups(uid)
    return {
      kind: 'results',
      planningTab: 'Shared groups',
      text: groups.length
        ? 'Your latest group at ' +
          groups[0].restaurant +
          ' is ' +
          groups[0].state +
          '. Open Shared groups to review contributions and limits.'
        : 'Open Shared groups to choose a restaurant and your contribution limit, or join with an invitation code.',
    }
  }
  if (!/\bmeal plans?\b/.test(text)) return null
  // Parse a complete, unambiguous request. Unrecognized qualifiers are left to the editable form.
  const draft = planningDraftInput(text)
  if (draft) {
    if (!allowWrites) return null
    before?.(true)
    const p = generatePlan(uid, draft, writeKey)
    return {
      kind: 'results',
      planningTab: 'Meal plans',
      text:
        'I saved ' +
        p.name +
        ' for ' +
        p.slots.length +
        ' meals starting ' +
        p.start +
        '. The catalogue estimate is ' +
        amount(p.total) +
        ' of ' +
        amount(p.budget) +
        '. Open Meal plans to substitute a dish, schedule a draft or review a meal in your cart.',
    }
  }
  before?.(false)
  const existing = all<{ body: string }>(
    'SELECT body FROM meal_plans WHERE uid=? ORDER BY created DESC',
    uid,
  )
  if (/^(?:show|list|open|view) (?:my |saved )*(?:meal plans?)$/.test(text)) {
    return {
      kind: 'results',
      planningTab: 'Meal plans',
      text: existing.length
        ? 'You have ' +
          existing.length +
          ' saved plans. The latest is “' +
          JSON.parse(existing[0].body).name +
          '”. Open Meal plans to review its dishes.'
        : 'Your meal planner is empty. Choose a date, meals per day and a budget in Meal plans.',
    }
  }
  return {
    kind: 'clarify',
    planningTab: 'Meal plans',
    text: 'Which meals, start date, duration and total budget should I plan for? For example, “Create a weekly meal plan for lunch starting tomorrow under ₹3500”. You can also enter these in Meal plans.',
  }
}
