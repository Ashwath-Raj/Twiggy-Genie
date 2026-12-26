import { flowSteps, policyEventsForWorkflows } from './control-runtime.ts'
import { redactSecretsAndPII } from './security/redaction.ts'
import type { interpret } from './intent.ts'
import type { Policy, Restrictions } from './policy.ts'

/** This opt-in payload contains only allowlisted fields from the caller's own turn. */
export function evaluationEvidence(
  workflowId: string,
  plan: Awaited<ReturnType<typeof interpret>>,
  explicit: Restrictions,
  applied: Policy,
) {
  const f = plan.f
  return {
    workflowId,
    plan: {
      intent: plan.intent,
      ordinal: plan.ordinal,
      quantity: plan.count,
      filters: {
        city: f.city,
        diet: f.diet,
        allergens: f.exclude_allergens,
        minPrice: f.min_price,
        maxPrice: f.max_price,
        minRating: f.min_rating,
        maxEta: f.max_eta,
        prep: f.max_prep,
        openOnly: f.open_only,
        sort: f.sort,
        restaurant: f.restaurant_id,
      },
    },
    explicit: {
      diet: explicit.diet,
      allergens: explicit.allergens,
      budget: explicit.budget,
      unresolved: Boolean(explicit.unresolved),
    },
    applied: {
      city: applied.city,
      diet: applied.diet,
      allergens: applied.allergens,
      budget: applied.budget,
      unresolved: Boolean(applied.unresolved),
    },
    usage: { model: plan.model, tokens: plan.tokens, estimatedCostUsd: plan.cost },
    operations: redactSecretsAndPII(flowSteps(workflowId)),
    policyDecisions: redactSecretsAndPII(policyEventsForWorkflows([workflowId], 'policy_decision')),
    toolOutcomes: redactSecretsAndPII(policyEventsForWorkflows([workflowId], 'tool_outcome')),
  }
}

export type TurnEvidence = ReturnType<typeof evaluationEvidence>
