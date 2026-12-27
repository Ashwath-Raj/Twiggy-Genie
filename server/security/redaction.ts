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
  'session',
  'passcode',
  'identity_token',
  'password_hash',
  'oauth_token',
  'api_secret',
  'webhook_secret',
  'client_token',
  'session_cookie',
  'set_cookie',
  'auth_token',
  'user_email',
  'phone_number',
  'display_name',
  'full_name',
  'delivery_address',
  'postal_address',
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
const correlationKeys = new Set([
  'workflowId',
  'workflow_id',
  'orderId',
  'order_id',
  'spanId',
  'parentId',
])
const generatedId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i

const patterns: readonly [RegExp, string][] = [
  // Headers can contain several credentials and quoted cookie values. Drop
  // the entire header line rather than just its first space-delimited value.
  [
    /\b(?:set-cookie|cookie|(?:proxy-)?authorization)\s*["']?\s*[:=][^\r\n]*/gi,
    '[REDACTED:HEADER]',
  ],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED:TOKEN]'],
  [/\b(?:https?|postgres(?:ql)?|redis):\/\/[^\s/@]+@[^\s/]+/gi, '[REDACTED:URL]'],
  [
    /\b(?:access|refresh|session|auth|client|oauth|identity|id)[_. -]?token\b["']?\s*[:=][^\r\n]*/gi,
    '[REDACTED:TOKEN]',
  ],
  [
    /\b(?:(?:x[_. -]?)?api[_. -]?(?:key|secret)|(?:client|webhook)[_. -]?secret|private[_. -]?key|session[_. -]?id|pass(?:word|wd|code)|secret|token|(?:renew[_. -]?)?confirmation[_. -]?id|recovery[_. -]?code|action[_. -]?id)\b["']?\s*[:=][^\r\n]*/gi,
    '[REDACTED:SECRET]',
  ],
  [
    /\b(?:password|passcode|recovery code|api key|home address|phone number|access token|client secret)\s+(?:is\s+)?\S+[^\r\n]*/gi,
    '[REDACTED:PRIVATE]',
  ],

  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED:JWT]'],
  [/\bsk-[A-Za-z0-9_-]{12,}\b/g, '[REDACTED:KEY]'],
  [/\b(?:gho|ghp|ghs|ghu|github_pat)_[A-Za-z0-9_]{12,}\b/g, '[REDACTED:KEY]'],
  [/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED:KEY]'],
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED:EMAIL]'],
  [/(?<!\d)(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g, '[REDACTED:PHONE]'],
]

function mask(input: string): string {
  let out = input
  for (const [pattern, replacement] of patterns) {
    out = out.replace(pattern, replacement)
  }
  return out
}

export function redactText(input: string): string {
  // Encoded literal and nested query values must not evade text filters.
  // Decode only for detection. Keep harmless encodings byte-for-byte intact.
  let decoded = input.normalize('NFKC').replace(/[\u200b\u2060\ufeff]/g, '')
  for (let i = 0; i < 3; i++) {
    if (mask(decoded) !== decoded) return decoded === input ? mask(input) : '[REDACTED:ENCODED]'
    if (!/%[0-9a-f]{2}/i.test(decoded)) break
    decoded = decoded.replace(/%([0-9a-f]{2})/gi, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16)),
    )
  }
  return mask(input)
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
      key === '__proto__' ||
      key === 'constructor' ||
      key === 'prototype' ||
      redactText(key) !== key
    ) {
      out['[REDACTED:FIELD]'] = '[REDACTED]'
      continue
    }
    if (
      sensitiveKeys.has(key) ||
      sensitiveKeys.has(key.toLowerCase()) ||
      sensitiveKeys.has(
        key
          .replace(/([a-z])([A-Z])/g, '$1_$2')
          .replace(/[. -]/g, '_')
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

// A valid build, model or dataset digest can end in ten digits. Retain
// server-generated identities only at their defined Bench metadata paths.
// Keep applying the normal rules to all user text, including authored cases.
export function redactBenchMetadata<T extends object>(record: T): T {
  const sanitized = redactSecretsAndPII(record)
  const digest = /^[a-f0-9]{64}$/
  const preserve = (container: string | null, fields: string[], pattern = digest) => {
    const source = container ? Reflect.get(record, container) : record
    const target = container ? Reflect.get(sanitized, container) : sanitized
    if (!source || typeof source !== 'object' || !target || typeof target !== 'object') return
    for (const field of fields) {
      const entry: unknown = Reflect.get(source, field)
      if (typeof entry === 'string' && pattern.test(entry)) Reflect.set(target, field, entry)
    }
  }
  preserve(null, ['dataset', 'authoredDataset'])
  preserve(null, ['build'], /^(?:[a-f0-9]{40}|source-[a-f0-9]{64})$/)
  preserve(null, ['id', 'replayOf', 'comparedTo'], generatedId)
  preserve('catalogue', ['id'])
  preserve('environment', ['runner'])
  preserve('components', [
    'application',
    'dependencies',
    'textEncoder',
    'visionEncoder',
    'promptConfig',
    'retrievalConfig',
    'policyVersion',
  ])
  return sanitized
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
