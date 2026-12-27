// Backup files: encrypted .tpbackup envelopes in a user-chosen folder.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { BACKUP_FORMAT, decryptJson, deriveKey, encryptJson } from './vault.js'

export const BACKUP_PATTERN = /^teleprompter-\d{8}-\d{6}\.tpbackup$/
const KEEP_BACKUPS = 10

function pad(value) {
  return String(value).padStart(2, '0')
}

export function backupName(date = new Date()) {
  const day = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
  const time = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  return `teleprompter-${day}-${time}.tpbackup`
}

/** Build the encrypted backup envelope. Only format, version, kdf and createdAt are plain. */
export async function createBackup(data, passphrase, createdAt = new Date().toISOString()) {
  const salt = randomBytes(16)
  const key = await deriveKey(passphrase, salt)
  try {
    const box = encryptJson(data, key, BACKUP_FORMAT)
    return {
      format: BACKUP_FORMAT,
      version: 2,
      createdAt,
      kdf: 'scrypt',
      salt: salt.toString('base64'),
      iv: box.iv,
      tag: box.tag,
      ciphertext: box.ciphertext
    }
  } finally {
    key.fill(0)
  }
}

/** Decrypt a backup file. Throws a clear error for a bad file or passphrase. */
export async function openBackup(text, passphrase) {
  let envelope
  try {
    envelope = JSON.parse(text)
  } catch {
    throw new Error('This is not a valid backup file.')
  }
  if (
    !envelope ||
    envelope.format !== BACKUP_FORMAT ||
    typeof envelope.salt !== 'string' ||
    typeof envelope.ciphertext !== 'string'
  ) {
    throw new Error('This is not a valid backup file.')
  }
  const key = await deriveKey(passphrase, Buffer.from(envelope.salt, 'base64'))
  try {
    return { createdAt: envelope.createdAt, data: decryptJson(envelope, key, BACKUP_FORMAT) }
  } catch {
    throw new Error('Wrong backup passphrase.')
  } finally {
    key.fill(0)
  }
}

export function testFolderWritable(folder) {
  if (typeof folder !== 'string' || folder.trim() === '') {
    return { ok: false, error: 'No backup folder is set.' }
  }
  try {
    mkdirSync(folder, { recursive: true })
    const probe = join(folder, `.teleprompter-test-${randomBytes(4).toString('hex')}.tmp`)
    writeFileSync(probe, 'ok')
    unlinkSync(probe)
    return { ok: true, error: '' }
  } catch (error) {
    return { ok: false, error: error?.message ?? 'The folder is not writable.' }
  }
}

/** Write a new backup file through a temp file, so a half-written backup never exists. */
export async function writeBackup(folder, data, passphrase) {
  const test = testFolderWritable(folder)
  if (!test.ok) throw new Error(test.error)

  const createdAt = new Date().toISOString()
  const envelope = await createBackup(data, passphrase, createdAt)
  const text = JSON.stringify(envelope)

  let stamp = new Date()
  let name = backupName(stamp)
  let guard = 0
  while (existsSync(join(folder, name)) && guard < 120) {
    stamp = new Date(stamp.getTime() + 1000)
    name = backupName(stamp)
    guard += 1
  }

  const finalPath = join(folder, name)
  const tempPath = join(folder, `.${name}.tmp`)
  writeFileSync(tempPath, text, 'utf8')
  renameSync(tempPath, finalPath)
  return { name, path: finalPath, createdAt }
}

/** List backups in a folder, newest first. Only files that match the backup name are read. */
export function listBackups(folder) {
  if (typeof folder !== 'string' || folder.trim() === '' || !existsSync(folder)) return []
  const items = []
  for (const name of readdirSync(folder)) {
    if (!BACKUP_PATTERN.test(name)) continue
    const path = join(folder, name)
    try {
      const stat = statSync(path)
      if (!stat.isFile()) continue
      let createdAt = stat.mtime.toISOString()
      try {
        const envelope = JSON.parse(readFileSync(path, 'utf8'))
        if (typeof envelope.createdAt === 'string') createdAt = envelope.createdAt
      } catch {
        // Keep the file time if the envelope can not be read.
      }
      items.push({ name, path, size: stat.size, createdAt })
    } catch {
      // Skip a file that disappeared.
    }
  }
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.name.localeCompare(a.name))
}

/** Keep only the newest backups. Files that do not match the pattern are never touched. */
export function pruneBackups(folder, keep = KEEP_BACKUPS) {
  const items = listBackups(folder)
  let removed = 0
  for (const item of items.slice(keep)) {
    if (!BACKUP_PATTERN.test(item.name)) continue
    try {
      unlinkSync(item.path)
      removed += 1
    } catch {
      // A locked file stays for the next run.
    }
  }
  return removed
}
