import { initializeErasures, publishReconciled } from './persistence/erasures.ts'
import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import {
  closeSync,
  existsSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { backup, DatabaseSync } from 'node:sqlite'

const magic = Buffer.from('twiggy-genie-sqlite-backup:1\n')
const nonceBytes = 12
const tagBytes = 16
const maxBytes = 256 * 1024 * 1024

function readKey(path: string) {
  const info = lstatSync(path)
  if (!info.isFile() || info.size !== 32 || info.mode & 0o077)
    throw Error('Use a private 32-byte key file created with the keygen command.')
  return readFileSync(path)
}

function readBounded(path: string, max = maxBytes) {
  const info = lstatSync(path)
  if (!info.isFile() || info.size > max)
    throw Error('Expected a regular file within the backup size limit.')
  return readFileSync(path)
}

function privateFile(path: string, contents: Buffer) {
  writeFileSync(path, contents, { mode: 0o600, flag: 'wx' })
}

function syncFile(path: string) {
  const descriptor = openSync(path, 'r')
  try {
    fsyncSync(descriptor)
  } finally {
    closeSync(descriptor)
  }
}

async function publish(
  target: string,
  create: (scratch: string) => Promise<string>,
  restore = false,
) {
  const parent = dirname(target)
  const scratch = mkdtempSync(join(parent, '.twiggy-backup-'))
  try {
    const file = await create(scratch)
    const install = () => {
      if (restore) validateDatabase(file)
      syncFile(file)
      linkSync(file, target)
      syncFile(parent)
    }
    if (restore) {
      const db = new DatabaseSync(file)
      try {
        publishReconciled(db, parent, install)
      } finally {
        db.close()
      }
    } else install()
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

function validateDatabase(path: string) {
  const source = new DatabaseSync(path, { readOnly: true })
  try {
    if (
      source.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok' ||
      source.prepare('PRAGMA foreign_key_check').get()
    )
      throw Error('The database failed SQLite integrity validation.')
    source.prepare('SELECT email,password,profile,created FROM users LIMIT 1').get()
    source.prepare('SELECT receipt,status FROM orders LIMIT 1').get()
    source.prepare('SELECT body FROM restaurants LIMIT 1').get()
  } finally {
    source.close()
  }
}

export async function writeBackup(sourcePath: string, target: string, keyPath: string) {
  const key = readKey(keyPath)
  if (!existsSync(sourcePath)) throw Error('Source database missing')
  const source = new DatabaseSync(sourcePath)
  try {
    initializeErasures(source)
    await publish(target, async (scratch) => {
      const snapshot = join(scratch, 'snapshot.sqlite')
      await backup(source, snapshot)
      validateDatabase(snapshot)
      const plaintext = readBounded(snapshot)
      try {
        const nonce = randomBytes(nonceBytes)
        const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: tagBytes })
        cipher.setAAD(magic)
        const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()])
        const file = join(scratch, 'encrypted')
        privateFile(file, Buffer.concat([magic, nonce, cipher.getAuthTag(), encrypted]))
        return file
      } finally {
        plaintext.fill(0)
      }
    })
  } finally {
    source.close()
    key.fill(0)
  }
}

function migrateRestoredDatabase(path: string) {
  const dbUrl = JSON.stringify(new URL('./db.ts', import.meta.url).href)
  const appUrl = JSON.stringify(new URL('./app.ts', import.meta.url).href)
  const result = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    await import(${appUrl})
    const { db, tx } = await import(${dbUrl})
    tx(() => db.exec("DELETE FROM confirmations; DELETE FROM sessions; DELETE FROM account_recovery;"))
    db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE")
    db.close()
  `,
    ],
    {
      env: { DB_PATH: path, QUIET: '1' },
      timeout: 60_000,
      stdio: 'ignore',
    },
  )
  if (result.status !== 0) throw Error('The restored copy could not be migrated by this build.')
}

export async function restoreBackup(archivePath: string, target: string, keyPath: string) {
  if (
    ['', '-wal', '-shm', '-journal', '.bench-postgres', '.catalogue-v1-postgres'].some((suffix) =>
      existsSync(target + suffix),
    )
  )
    throw Error('Choose a new database path with no existing SQLite or index files.')
  const headerBytes = magic.length + nonceBytes + tagBytes
  const archive = readBounded(archivePath, maxBytes + headerBytes)
  if (archive.length <= headerBytes || !archive.subarray(0, magic.length).equals(magic))
    throw Error('Unsupported or incomplete backup format.')
  const key = readKey(keyPath)
  let plaintext: Buffer | undefined
  try {
    const nonce = archive.subarray(magic.length, magic.length + nonceBytes)
    const tag = archive.subarray(magic.length + nonceBytes, headerBytes)
    const decipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: tagBytes })
    decipher.setAAD(magic)
    decipher.setAuthTag(tag)
    try {
      const bytes = decipher.update(archive.subarray(headerBytes))
      try {
        plaintext = Buffer.concat([bytes, decipher.final()])
      } finally {
        bytes.fill(0)
      }
    } catch {
      throw Error('The backup could not be authenticated with this key.')
    }
    await publish(
      target,
      async (scratch) => {
        const restored = join(scratch, 'restored.sqlite')
        privateFile(restored, plaintext!)
        validateDatabase(restored)
        migrateRestoredDatabase(restored)
        return restored
      },
      true,
    )
  } finally {
    key.fill(0)
    plaintext?.fill(0)
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const [command, ...args] = process.argv.slice(2)
    if (command === 'keygen' && args.length === 1) {
      const key = randomBytes(32)
      try {
        privateFile(args[0], key)
        syncFile(args[0])
        syncFile(dirname(args[0]))
      } finally {
        key.fill(0)
      }
    } else if (command === 'create' && args.length === 3) {
      await writeBackup(resolve(args[0]), resolve(args[1]), resolve(args[2]))
    } else if (command === 'restore' && args.length === 3) {
      await restoreBackup(resolve(args[0]), resolve(args[1]), resolve(args[2]))
    } else {
      throw Error(
        'Usage: backup.ts keygen KEY | backup.ts create DATABASE ARCHIVE KEY | backup.ts restore ARCHIVE NEW_DATABASE KEY',
      )
    }
    console.log('Backup operation completed.')
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Backup operation failed.')
    process.exitCode = 1
  }
}
