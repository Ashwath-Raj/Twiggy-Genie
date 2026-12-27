/**
 * Deterministic secret and personal-data redaction for logs, traces,
 * Bench evidence, and exported diagnostic artifacts.
 */

const sensitiveKeys = new Set([
  'authorization',
  'access_token',
  'refresh_token',
  'id_token',
  'client_secret',
  'private_key',
  'x_api_key',
  'proxy_authorization',
  'session_token',
  'session_id',
  'cookie',
  'set-cookie',
  'password',
  'passwd',
  'secret',
  'token',
  'bearer',
  'apiKey',
  'api_key',
  'apikey',
  'renew_confirmation_id',
  'renewconfirmationid',
  'confirmationid',
  'actionid',
  'recoverycode',
  'addresses',
  'latitude',
  'longitude',
  'confirmation_id',
  'confirmationId',
  'action_id',
  'actionId',
  'recovery_code',
  'recoveryCode',
  'invitation',
  'invite',
  'email',
  'phone',
  'mobile',
  'address',
  'street',
  'lat',
  'lng',
  'coordinates',
])

// Only generated correlation fields get a UUID exception. Free text, malformed
// identifiers and credential fields still use the full redaction policy.
const correlationKeys = new Set(['workflowId', 'workflow_id', 'orderId', 'order_id'])
const generatedId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i

const patterns: readonly [RegExp, string][] = [
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED:TOKEN]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED:JWT]'],
  [/\bsk-[A-Za-z0-9_-]{12,}\b/g, '[REDACTED:KEY]'],
  [/\b(?:gho|ghp|ghs|ghu|github_pat)_[A-Za-z0-9_]{12,}\b/g, '[REDACTED:KEY]'],
  [/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED:KEY]'],
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED:EMAIL]'],
  [/(?<!\d)(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g, '[REDACTED:PHONE]'],
  [
    /(?<!\w)(?:api[_-]?key|password|secret|token)\s*[:=]\s*["']?[^\s"',;]{6,}/gi,
    '[REDACTED:SECRET]',
  ],
]

export function redactText(input: string): string {
  let out = input
  for (const [pattern, replacement] of patterns) {
    out = out.replace(pattern, replacement)
  }
  return out
}

export function redactSecretsAndPII<T>(value: T, depth = 0): T {
  if (depth > 32) return '[REDACTED:DEPTH]' as T
  if (value === null || value === undefined) return value
  if (typeof value === 'string') return redactText(value) as T
  if (typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map((item) => redactSecretsAndPII(item, depth + 1)) as T
  const out: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (key === '__proto__') continue
    if (
      sensitiveKeys.has(key) ||
      sensitiveKeys.has(key.toLowerCase()) ||
      sensitiveKeys.has(
        key
          .replace(/([a-z])([A-Z])/g, '$1_$2')
          .replace(/-/g, '_')
          .toLowerCase(),
      )
    ) {
      out[key] = '[REDACTED:' + key.toUpperCase() + ']'
      continue
    }
    out[key] =
      correlationKeys.has(key) && typeof entry === 'string' && generatedId.test(entry)
        ? entry
        : redactSecretsAndPII(entry, depth + 1)
  }
  return out as T
}

export function findCanaries(payload: unknown, canaries: readonly string[]): string[] {
  const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload)
  if (!serialized) return []
  return canaries.filter((canary) => canary.length > 0 && serialized.includes(canary))
}

// Reject rather than rewrite shopping instructions. Removing terms can change exclusions.
export function safePreferenceText(value: string) {
  return (
    redactText(value) === value &&
    !/\b(?:passcode|password|recovery code|api key|home address|phone number)\s+(?:is\s+)?\S+/i.test(
      value,
    )
  )
}
