import type { Profile } from '../server/schema.ts'
export const activeChatRequestKey = 'twiggy-chat-request'
let token = sessionStorage.getItem('twiggy') || ''
export function session(value: string, registered: boolean) {
  sessionStorage.removeItem('favorites')
  if (value !== token) sessionStorage.removeItem(activeChatRequestKey)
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
export async function api<T>(path: string, data?: unknown, method?: string): Promise<T> {
  return (await request(path, data, method)).json()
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
