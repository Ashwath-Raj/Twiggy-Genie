import type { ProfileKey } from '../server/control-runtime.ts'

// Explicit, opt-in diagnostics for the already installed loopback runtime.
// Never copy a caller's credentials, arbitrary URL, model or proxy settings
// into the isolated evaluation process. A remote profile is never dispatched.
export function localEvaluation(variant: ProfileKey, env: NodeJS.ProcessEnv = process.env) {
  if (
    env.TWIGGY_LOCAL_OLLAMA_RECHECK !== '1' ||
    !['assisted', 'translated', 'secondary'].includes(variant)
  )
    return null
  const secondary = variant === 'secondary'
  const endpoint = secondary ? 'GENIE_SECONDARY_BASE_URL' : 'OPENAI_BASE_URL'
  const key = secondary ? 'GENIE_SECONDARY_API_KEY' : 'OPENAI_API_KEY'
  const model = secondary ? 'GENIE_SECONDARY_MODEL' : 'OPENAI_MODEL'
  const prefix = secondary ? 'GENIE_SECONDARY_' : 'GENIE_'
  const url = 'http://127.0.0.1:11434/v1'
  const name = 'gemma4:e2b-it-q4_K_M'
  if (env[endpoint] !== url || env[model] !== name || env[key] !== 'ollama') return null
  const safe: NodeJS.ProcessEnv = {
    TWIGGY_LOCAL_OLLAMA_RECHECK: '1',
    [endpoint]: url,
    [model]: name,
    [key]: 'ollama',
  }
  for (const setting of [
    'GENIE_HINT_MODE',
    'GENIE_MAX_HINT_USD',
    prefix + 'REASONING_EFFORT',
    prefix + 'INPUT_USD_PER_MILLION',
    prefix + 'OUTPUT_USD_PER_MILLION',
  ]) {
    const value = env[setting]
    if (value !== undefined) {
      if (!/^(?:structured|function|default|none|\d+(?:\.\d+)?)$/.test(value)) return null
      safe[setting] = value
    }
  }
  return safe
}
