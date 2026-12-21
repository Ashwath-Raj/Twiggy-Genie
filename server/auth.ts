import { scrypt, timingSafeEqual } from 'node:crypto'
import { random, run, one, hash, tx } from './db.ts'
import { fail, login, profile, registration, evalProfile, type Profile } from './schema.ts'
function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  )
}
function session(uid: number, ttl = 7 * 86400000) {
  const token = random()
  run('INSERT INTO sessions VALUES(?,?,?)', hash(token), uid, Date.now() + ttl)
  return { token }
}
function create(p: Profile, email: string | null = null, password: string | null = null) {
  return tx(() => {
    if (email && one('SELECT 1 FROM users WHERE email=?', email))
      fail('DUPLICATE', 'That email already has an account. Sign in instead.')
    const id = run(
      'INSERT INTO users(email,password,profile,created) VALUES(?,?,?,?)',
      email,
      password,
      JSON.stringify(p),
      Date.now(),
    ).lastInsertRowid
    return session(Number(id), email ? undefined : 86400000)
  })
}
export const evaluation = (input: unknown) => create(profile.parse(evalProfile.parse(input)))
export async function register(input: unknown) {
  const data = registration.parse(input),
    salt = random()
  return create(
    data.profile,
    data.email,
    salt + '.' + (await derive(data.password, salt)).toString('hex'),
  )
}
export async function signIn(input: unknown) {
  const data = login.parse(input)
  const row = one<{ id: number; password: string }>(
    'SELECT id,password FROM users WHERE email=?',
    data.email,
  )
  const [salt, expected] = row?.password.split('.') ?? [random(), '']
  const value = await derive(data.password, salt)
  if (!row || !timingSafeEqual(value, Buffer.from(expected, 'hex')))
    fail('LOGIN', 'Check your email and password.', 401)
  return session(row.id)
}
export function authenticate(header?: string) {
  const token = header?.match(/^Bearer ([\w-]{43})$/i)?.[1]
  const row =
    token &&
    one<{ uid: number }>(
      'SELECT uid FROM sessions WHERE hash=? AND expires>?',
      hash(token),
      Date.now(),
    )
  if (!row) fail('AUTH', 'Sign in or start a fresh session.', 401)
  return { uid: row.uid, token, session: hash(token) }
}
