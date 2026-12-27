import { test } from 'node:test'
import assert from 'node:assert/strict'
import { localEvaluation } from '../bench/recheck-local.ts'
import { validateStartup } from '../server/runtime/startup.ts'
test('9-557 9-558 an isolated qualification cannot forward a credential, proxy or alternate endpoint', () => {
  const env = {
    DB_PATH: '/data/shop.sqlite',
    NODE_ENV: 'production',
    TWIGGY_LOCAL_OLLAMA_RECHECK: '1',
    OPENAI_BASE_URL: 'http://127.0.0.1:11434/v1',
    OPENAI_MODEL: 'gemma4:e2b-it-q4_K_M',
    OPENAI_API_KEY: 'ollama',
    HTTP_PROXY: 'http://proxy.invalid',
    PRIVATE_FIELD: crypto.randomUUID(),
  }
  assert.deepEqual(localEvaluation('assisted', env), {
    TWIGGY_LOCAL_OLLAMA_RECHECK: '1',
    OPENAI_API_KEY: 'ollama',
    OPENAI_BASE_URL: env.OPENAI_BASE_URL,
    OPENAI_MODEL: env.OPENAI_MODEL,
  })
  validateStartup(env)
  assert.equal(localEvaluation('secondary', env), null)
  for (const change of [
    { TWIGGY_LOCAL_OLLAMA_RECHECK: '0' },
    { OPENAI_BASE_URL: 'http://127.0.0.1:11434/other' },
    { OPENAI_API_KEY: crypto.randomUUID() },
    { OPENAI_MODEL: 'different' },
    { OPENAI_BASE_URL: 'http://127.0.0.1:11434@other.invalid/v1' },
    { OPENAI_BASE_URL: 'http://not-authorized.invalid/v1' },
    { GENIE_REASONING_EFFORT: crypto.randomUUID() },
  ]) {
    assert.equal(localEvaluation('translated', { ...env, ...change }), null)
    assert.throws(() => validateStartup({ ...env, ...change }), /OPENAI_BASE_URL/)
  }
  assert.equal(
    localEvaluation('translated', { ...env, OPENAI_BASE_URL: 'https://provider.invalid/v1' }),
    null,
  )
})
