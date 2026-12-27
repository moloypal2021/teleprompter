// Vault cryptography: AES-256-GCM with a key derived from the login password
// by scrypt with a random salt. Used for the vault file and backup files.
import { createCipheriv, createDecipheriv, randomBytes, scrypt as scryptCb } from 'node:crypto'
import { promisify } from 'node:util'

const scrypt = promisify(scryptCb)

export const VAULT_FORMAT = 'tpvault'
export const BACKUP_FORMAT = 'tpbackup'
export const VAULT_VERSION = 2

const KEY_LENGTH = 32
const SALT_LENGTH = 16
const IV_LENGTH = 12
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }

export async function deriveKey(passphrase, salt) {
  return scrypt(String(passphrase).normalize('NFKC'), salt, KEY_LENGTH, SCRYPT_OPTIONS)
}

// The format name is bound as additional authenticated data, so a vault file
// cannot be passed off as a backup file or the other way around.
export function encryptJson(data, key, format) {
  const iv = randomBytes(IV_LENGTH)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(format))
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: ciphertext.toString('base64')
  }
}

export function decryptJson(envelope, key, format) {
  const iv = Buffer.from(envelope.iv, 'base64')
  const tag = Buffer.from(envelope.tag, 'base64')
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64')
  const decipher = createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAAD(Buffer.from(format))
  decipher.setAuthTag(tag)
  const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
  return JSON.parse(plain)
}

/** Encrypt vault data with an existing key. Salt stays as it is. */
export function sealVault(data, key, salt) {
  const box = encryptJson(data, key, VAULT_FORMAT)
  return {
    format: VAULT_FORMAT,
    version: VAULT_VERSION,
    kdf: 'scrypt',
    salt: Buffer.from(salt).toString('base64'),
    iv: box.iv,
    tag: box.tag,
    ciphertext: box.ciphertext
  }
}

/** Make a new key and vault file for a password. */
export async function createVault(data, password) {
  const salt = randomBytes(SALT_LENGTH)
  const key = await deriveKey(password, salt)
  return { file: sealVault(data, key, salt), key, salt }
}

/** Decrypt a vault file. Throws when the password is wrong. */
export async function openVault(file, password) {
  if (!file || file.format !== VAULT_FORMAT || typeof file.ciphertext !== 'string') {
    throw new Error('The vault file is damaged.')
  }
  const salt = Buffer.from(file.salt, 'base64')
  const key = await deriveKey(password, salt)
  try {
    const data = decryptJson(file, key, VAULT_FORMAT)
    return { data, key, salt }
  } catch {
    key.fill(0)
    throw new Error('Wrong password.')
  }
}
