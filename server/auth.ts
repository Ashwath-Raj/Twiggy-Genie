import { z } from 'zod'
import { scrypt, timingSafeEqual } from 'node:crypto'
import { db, random, run, one, hash, tx, log } from './db.ts'
import { fail, login, profile, registration, evalProfile, type Profile } from './schema.ts'
function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  )
}
db.exec(`
  CREATE TABLE IF NOT EXISTS account_recovery (
    uid INTEGER PRIMARY KEY REFERENCES users ON DELETE CASCADE,
    digest TEXT NOT NULL UNIQUE, created INTEGER NOT NULL
  );
`)
type Account = { id: number; password: string | null }
async function matchesPassword(password: string, account?: Account) {
  const [salt, expected] = account?.password?.split('.') ?? [random(), '']
  const value = await derive(password, salt)
  const digest = Buffer.from(expected, 'hex')
  return value.length === digest.length && timingSafeEqual(value, digest)
}
async function encodePassword(password: string) {
  const salt = random()
  return salt + '.' + (await derive(password, salt)).toString('hex')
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
  const data = registration.parse(input)
  return create(data.profile, data.email, await encodePassword(data.password))
}
export async function signIn(input: unknown) {
  const data = login.parse(input)
  const row = one<Account>('SELECT id,password FROM users WHERE email=?', data.email)
  if (
    !(await matchesPassword(data.password, row)) ||
    !row ||
    !one('SELECT 1 FROM users WHERE id=? AND password=?', row.id, row.password)
  )
    fail('LOGIN', 'Check your email and password.', 401)
  return session(row.id)
}
const recoveryDigest = (value: string) => hash('twiggy-account-recovery:' + value)
export async function issueRecoveryCode(uid: number, sessionHash: string, input: unknown) {
  const { password } = z.strictObject({ password: login.shape.password }).parse(input)
  const account = one<Account>(
    'SELECT id,password FROM users WHERE id=? AND email IS NOT NULL',
    uid,
  )
  if (!(await matchesPassword(password, account)) || !account)
    fail('LOGIN', 'Enter the current password for a registered account.', 401)
  const code = random()
  tx(() => {
    if (
      !one(
        'SELECT 1 FROM users u JOIN sessions s ON s.uid=u.id WHERE u.id=? AND u.password=? AND s.hash=? AND s.expires>?',
        uid,
        account.password,
        sessionHash,
        Date.now(),
      )
    )
      fail('AUTH', 'Sign in again before generating a recovery code.', 401)
    run(
      'INSERT INTO account_recovery VALUES(?,?,?) ON CONFLICT(uid) DO UPDATE SET digest=excluded.digest,created=excluded.created',
      uid,
      recoveryDigest(code),
      Date.now(),
    )
  })
  log('recovery_code_rotated', { uid })
  return { code }
}
const recoveryRequest = z.strictObject({
  ...login.shape,
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{43}$/),
})
export async function recoverAccount(input: unknown) {
  const { email, code, password } = recoveryRequest.parse(input)
  const digest = recoveryDigest(code)
  const encoded = await encodePassword(password)
  const result = tx(() => {
    const account = one<{ id: number }>(
      'SELECT u.id FROM users u JOIN account_recovery r ON r.uid=u.id WHERE u.email=? AND r.digest=?',
      email,
      digest,
    )
    if (!account) fail('RECOVERY', 'The email or recovery code could not be verified.', 401)
    const uid = account.id
    run('UPDATE users SET password=?,version=version+1 WHERE id=?', encoded, uid)
    run('DELETE FROM account_recovery WHERE uid=?', uid)
    run('DELETE FROM sessions WHERE uid=?', uid)
    run('DELETE FROM confirmations WHERE uid=?', uid)
    return uid
  })
  log('account_recovered', { uid: result })
  return { ok: true }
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
