import { localEvaluation } from '../../bench/recheck-local.ts'
// Imported before modules that initialize persistent stores. Never print configuration values.
export function validateStartup(env: NodeJS.ProcessEnv) {
  if (env.NODE_ENV !== 'production') return
  function invalid(field: string): never {
    throw Error('Unsafe production configuration for ' + field)
  }
  if (!env.DB_PATH?.trim() || env.DB_PATH === ':memory:' || env.DB_PATH.startsWith('file:'))
    invalid('DB_PATH')
  if (env.PORT !== undefined && (!/^\d+$/.test(env.PORT) || +env.PORT < 1 || +env.PORT > 65535))
    invalid('PORT')
  if (
    env.STEP_MS !== undefined &&
    (!/^\d+$/.test(env.STEP_MS) ||
      Number(env.STEP_MS) < 1000 ||
      !Number.isSafeInteger(Number(env.STEP_MS)))
  )
    invalid('STEP_MS')
  if (env.TWIGGY_TEST_SIM_EXIT_AFTER_EFFECT !== undefined)
    invalid('TWIGGY_TEST_SIM_EXIT_AFTER_EFFECT')
  // Production assets are the exact model directories bundled in the image.
  for (const field of [
    'DISCOVERY_MODELS',
    'VOICE_MODEL_DIR',
    'VOICE_HINGLISH_MODEL_DIR',
    'ESPEAK_BIN',
  ])
    if (env[field]) invalid(field)
  if (env.FOOD_KNOWLEDGE_SYNTHETIC && env.FOOD_KNOWLEDGE_SYNTHETIC !== '0')
    invalid('FOOD_KNOWLEDGE_SYNTHETIC')
  if (
    env.FOOD_KNOWLEDGE_REQUIRE_REVIEWED !== undefined &&
    !['0', '1'].includes(env.FOOD_KNOWLEDGE_REQUIRE_REVIEWED)
  )
    invalid('FOOD_KNOWLEDGE_REQUIRE_REVIEWED')
  if (
    env.GENIE_HINT_MODE !== undefined &&
    !['structured', 'function'].includes(env.GENIE_HINT_MODE)
  )
    invalid('GENIE_HINT_MODE')
  for (const field of ['OPENAI_BASE_URL', 'GENIE_SECONDARY_BASE_URL', 'PUBLIC_ORIGIN']) {
    const value = env[field]
    if (!value) continue
    if (field === 'OPENAI_BASE_URL' && localEvaluation('assisted', env)) continue
    if (field === 'GENIE_SECONDARY_BASE_URL' && localEvaluation('secondary', env)) continue
    if (!URL.canParse(value)) invalid(field)
    const url = new URL(value)
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      (field === 'PUBLIC_ORIGIN' && url.pathname !== '/')
    )
      invalid(field)
  }
}
validateStartup(process.env)
