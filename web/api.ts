import { browserMutationRoutes } from '../server/browser-mutation-routes.ts'
import type { Profile } from '../server/schema.ts'
export const speechLanguageKey = 'twiggy-speech-language'
export const activeChatRequestKey = 'twiggy-chat-request'
let token = sessionStorage.getItem('twiggy') || ''
export function session(value: string, registered: boolean) {
  sessionStorage.removeItem('favorites')
  if (value !== token) {
    sessionStorage.removeItem(activeChatRequestKey)
    sessionStorage.removeItem(speechLanguageKey)
  }
  token = value
  sessionStorage.setItem('twiggy', value)
  sessionStorage.setItem('member', registered ? 'yes' : 'no')
}
export const registered = () => sessionStorage.getItem('member') === 'yes'
export const defaults: Profile = {
  name: 'Guest',
  diet: 'nonveg',
  allergens: [],
  city: 'Bengaluru',
  budget: 2000,
  addresses: [],
  dislikes: [],
  memory: true,
}
export async function apiRaw(path: string, init: RequestInit) {
  const headers = new Headers(init.headers)
  headers.set('Authorization', 'Bearer ' + token)
  const r = await fetch('/api/' + path, { ...init, headers })
  if (!r.ok) {
    const e = await r.json().catch(() => null)
    throw Error(e?.error?.message || 'Request failed.')
  }
  return r
}
export async function request(
  path: string,
  data?: unknown,
  method = data ? 'POST' : 'GET',
  signal?: AbortSignal,
) {
  const r = await fetch('/api/' + path, {
    method,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal,
  })
  if (!r.ok) {
    const error = await r.json().catch(() => null)
    throw Error(error?.error?.message || 'Connection interrupted. Please try again.')
  }
  return r
}
const retryRoutes = browserMutationRoutes.map(
  (route) => new RegExp('^' + route.replace(/:\w+/g, '[^/]+') + '$'),
)
const receiptLifetime = 24 * 60 * 60 * 1000
type PendingKey = { key: string; started: number }

async function pendingMutation(method: string, path: string, body: string | undefined) {
  const route = method + ' /api/' + path.split('?')[0]
  if (!retryRoutes.some((pattern) => pattern.test(route))) return
  const sessionToken = token
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify([sessionToken, method, path, body])),
  )
  if (token !== sessionToken) throw Error('Your session changed. Try the action again.')
  const slot =
    'twiggy-pending-mutation:' +
    [...new Uint8Array(digest)].map((part) => part.toString(16).padStart(2, '0')).join('')
  const saved = sessionStorage.getItem(slot)
  const pending: PendingKey = saved
    ? JSON.parse(saved)
    : { key: crypto.randomUUID(), started: Date.now() }
  if (Date.now() - pending.started >= receiptLifetime)
    throw Error(
      'The previous request expired. Refresh the affected data before starting a different action.',
    )
  sessionStorage.setItem(slot, JSON.stringify(pending))
  return {
    key: pending.key,
    acknowledge() {
      if (sessionStorage.getItem(slot) === JSON.stringify(pending)) sessionStorage.removeItem(slot)
    },
  }
}
async function keyedJson<T>(path: string, init: RequestInit, fingerprint?: string): Promise<T> {
  const method = init.method ?? 'GET'
  const pending = await pendingMutation(method, path, fingerprint)
  const headers = new Headers(init.headers)
  headers.set('Authorization', 'Bearer ' + token)
  if (pending) headers.set('Idempotency-Key', pending.key)
  const response = await fetch('/api/' + path, { ...init, headers })
  const json = await response.json()
  if (response.ok) {
    pending?.acknowledge()
    return json
  }
  if (
    response.status < 500 &&
    ![408, 425, 429].includes(response.status) &&
    !['BUSY', 'UNCERTAIN_MUTATION'].includes(json.error?.code)
  )
    pending?.acknowledge()
  throw Error(json.error?.message || 'Connection interrupted. Please try again.')
}

export async function api<T>(
  path: string,
  data?: unknown,
  method = data ? 'POST' : 'GET',
): Promise<T> {
  const body = JSON.stringify(data)
  return keyedJson(path, { method, headers: { 'Content-Type': 'application/json' }, body }, body)
}

export async function uploadDiscovery<T>(path: string, body: FormData | File): Promise<T> {
  const init = {
    method: 'POST',
    body,
    headers: body instanceof File ? { 'Content-Type': body.type } : undefined,
  }
  if (new URLSearchParams(path.split('?')[1]).get('save') !== '1')
    return (await apiRaw(path, init)).json()
  const files = body instanceof File ? [body] : (body.getAll('page') as File[])
  const signature = await Promise.all(
    files.map(async (file) => ({
      type: file.type,
      content: [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))],
    })),
  )
  return keyedJson(path, init, JSON.stringify(signature))
}
export async function start(): Promise<Profile> {
  if (token) {
    const r = await fetch('/api/profile', { headers: { Authorization: 'Bearer ' + token } })
    if (r.ok) return r.json()
    if (r.status !== 401) throw Error('Could not load profile.')
  }
  const { diet, city, allergens, budget } = defaults
  session(
    (await api<{ token: string }>('eval/token', { diet, city, allergens, budget })).token,
    false,
  )
  return defaults
}
export async function events<T>(r: Response, handle: (data: T) => void) {
  const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += value
    const parts = buffer.split('\n\n')
    buffer = parts.pop()!
    for (const part of parts) if (part.startsWith('data: ')) handle(JSON.parse(part.slice(6)))
  }
}
