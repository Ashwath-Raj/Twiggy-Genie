import { instruments, modelSettings, budgets, type ProfileKey } from '../control-runtime.ts'
import { z } from 'zod'
const hints = z.strictObject({
  food: z.string().nullable(),
  cuisine: z.string().nullable(),
  max_price: z.number().nullable(),
  max_eta: z.number().nullable(),
  spice: z.enum(['hot', 'mild', 'any']),
})
export async function modelHint(text: string, variant: ProfileKey, signal?: AbortSignal) {
  const { default: OpenAI } = await import('openai')
  const { zodTextFormat } = await import('openai/helpers/zod')
  const settings = modelSettings(variant)
  const client = new OpenAI({
    apiKey: settings.apiKey,
    baseURL: settings.baseURL,
    maxRetries: 0,
    timeout: 4500,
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
    : await client.responses.parse(
        {
          ...request,
          input,
          text: { format: zodTextFormat(hints, 'food_search') },
        },
        { signal },
      )
  if (res.status !== 'completed') throw Error('Incomplete search response')
  const calls = res.output.filter((item) => item.type === 'function_call')
  const hint = functionMode
    ? calls.length === 1 && calls[0].name === 'food_search'
      ? hints.parse(JSON.parse(calls[0].arguments))
      : null
    : 'output_parsed' in res
      ? hints.parse(res.output_parsed)
      : null
  if (!hint) throw Error('Unexpected provider action')
  const usage = res.usage
  const measured =
    usage &&
    [usage.input_tokens, usage.output_tokens, usage.total_tokens].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) &&
    usage.total_tokens === usage.input_tokens + usage.output_tokens

  return {
    hint,
    tokens: measured ? usage.total_tokens : null,
    cost:
      settings.priced && measured
        ? (usage.input_tokens * settings.rateIn + usage.output_tokens * settings.rateOut) / 1e6
        : null,
  }
}
