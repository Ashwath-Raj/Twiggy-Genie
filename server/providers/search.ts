import { chat } from './cloud.ts'
import { observedModel } from '../runtime/model-records.ts'
import { boundedFetch } from './bounded-fetch.ts'
import { instruments, modelSettings, budgets, type ProfileKey } from '../control-runtime.ts'
import { z } from 'zod'
import { safePreferenceText } from '../security/redaction.ts'
import { detectPromptInjection } from '../security/trust-boundary.ts'
const hints = z.strictObject({
  food: z.string().nullable(),
  cuisine: z.string().nullable(),
  max_price: z.number().nullable(),
  max_eta: z.number().nullable(),
  spice: z.enum(['hot', 'mild', 'any']),
})
// Keep a portable wire schema. Apply more restrictive domain bounds locally.
const term = (max: number) =>
  z
    .string()
    .max(max)
    .refine(
      (value) =>
        safePreferenceText(value) &&
        !detectPromptInjection('hosted_model', value).detected &&
        !/[\u0000-\u001F]/u.test(value),
    )
    .nullable()
const decision = hints.extend({
  food: term(60),
  cuisine: term(40),
  max_price: z.number().int().min(0).max(1000000).nullable(),
  max_eta: z.number().int().min(0).max(1440).nullable(),
})
export type Metering = {
  reportedModel: string | null
  tokens: number | null
  cost: number | null
  inputTokens: number | null
  outputTokens: number | null
}
export async function modelHint(
  text: string,
  variant: ProfileKey,
  signal?: AbortSignal,
  meter?: (value: Metering) => void,
) {
  const { default: OpenAI } = await import('openai')
  const { zodTextFormat } = await import('openai/helpers/zod')
  const settings = modelSettings(variant)
  if (settings.hosted) {
    const { raw, model, usage } = await chat(
      settings.hosted,
      instruments[variant].prompt,
      text,
      budgets.modelOutputTokens,
      signal,
    )
    const bill = {
      reportedModel: observedModel(model, settings.model),
      tokens: usage.total_tokens,
      inputTokens: usage.prompt_tokens,
      outputTokens: usage.completion_tokens,
      cost: 0,
    }
    meter?.(bill)
    signal?.throwIfAborted()
    return { hint: decision.parse(JSON.parse(raw)), ...bill }
  }
  const client = new OpenAI({
    apiKey: settings.apiKey,
    baseURL: settings.baseURL,
    maxRetries: 0,
    timeout: 4500,
    fetch: (url, init) => boundedFetch(url, init, 256 * 1024),
  })
  const request = {
    model: settings.model!,
    store: false,
    reasoning: settings.reasoning,
    max_output_tokens: budgets.modelOutputTokens,
    input: [
      {
        role: 'system',
        content: instruments[variant].prompt,
      },
      { role: 'user', content: text },
    ],
  } as const
  const input = [...request.input]
  signal?.throwIfAborted()
  const functionMode = process.env.GENIE_HINT_MODE === 'function'
  const res = functionMode
    ? await client.responses.create(
        {
          ...request,
          input,
          parallel_tool_calls: false,
          tools: [
            {
              type: 'function',
              name: 'food_search',
              description: 'Propose catalogue filters only',
              parameters: z.toJSONSchema(hints),
              strict: true,
            },
          ],
          tool_choice: { type: 'function', name: 'food_search' },
        },
        { signal },
      )
    : await client.responses.create(
        {
          ...request,
          input,
          text: { format: zodTextFormat(hints, 'food_search') },
        },
        { signal },
      )
  const usage = res.usage
  const measured =
    usage &&
    [usage.input_tokens, usage.output_tokens, usage.total_tokens].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) &&
    usage.total_tokens === usage.input_tokens + usage.output_tokens

  const billing = {
    reportedModel: observedModel(res.model, settings.model),
    inputTokens: measured ? usage.input_tokens : null,
    outputTokens: measured ? usage.output_tokens : null,
    tokens: measured ? usage.total_tokens : null,
    // Rates belong to this exact configured identity. Missing identities or
    // provider aliases can still yield measured tokens but no grounded price.
    cost:
      typeof res.model === 'string' &&
      res.model.length > 0 &&
      res.model === settings.model &&
      settings.priced &&
      measured &&
      Number.isFinite(usage.input_tokens * settings.rateIn + usage.output_tokens * settings.rateOut)
        ? (usage.input_tokens * settings.rateIn + usage.output_tokens * settings.rateOut) / 1e6
        : null,
  }

  meter?.(billing)
  signal?.throwIfAborted()
  if (res.status !== 'completed') throw Error('Incomplete search response')
  if (!Array.isArray(res.output)) throw Error('Unexpected provider action')
  const actions = res.output.filter((item) => item?.type !== 'reasoning')
  if (actions.length !== 1) throw Error('Unexpected provider action')
  const action = actions[0]
  let raw: unknown
  if (functionMode && action?.type === 'function_call' && action.name === 'food_search') {
    raw = action.arguments
  } else if (
    !functionMode &&
    action?.type === 'message' &&
    action.role === 'assistant' &&
    action.status === 'completed' &&
    Array.isArray(action.content) &&
    action.content.length === 1 &&
    action.content[0]?.type === 'output_text'
  ) {
    raw = action.content[0].text
  }
  if (typeof raw !== 'string' || raw.length > 4096) throw Error('Unexpected provider action')
  const hint = decision.parse(JSON.parse(raw))
  return { hint, ...billing }
}
