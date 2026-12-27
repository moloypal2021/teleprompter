// Vault state for the main process: the unlocked data, the derived key and
// the account file. The key and all decrypted data exist only in memory while
// the app is unlocked, and are wiped on lock, sign out and reset.
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { createVault, openVault, sealVault } from './vault.js'
import {
  applySettingsPatch,
  normalizeVaultData,
  replaceWithBackup,
  sanitizeForRenderer
} from './model.js'
import { buildInitialVault } from './migrate.js'
import { listBackups, pruneBackups, writeBackup } from './backup.js'
import { DEFAULT_SETTINGS, normalizeSettings } from '../shared/settings.js'

const AUTH_FILE = 'auth.json'
const VAULT_FILE = 'vault.json'
const WINDOW_FILE = 'window-state.json'
const V1_STORE_FILE = 'teleprompter-data.json'
const V1_BACKUP_FILE = 'v1-backup.json'
const LOCK_TICK_MS = 15000

function writeAtomic(path, content) {
  const temp = `${path}.${randomBytes(4).toString('hex')}.tmp`
  writeFileSync(temp, content, 'utf8')
  renameSync(temp, path)
}

function validEmail(value) {
  return typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
}

export function createVaultStore({ userDataDir, onLocked = () => {} }) {
  const paths = {
    auth: join(userDataDir, AUTH_FILE),
    vault: join(userDataDir, VAULT_FILE),
    window: join(userDataDir, WINDOW_FILE)
  }

  let auth = null
  let key = null
  let salt = null
  let data = null
  let lastActivity = 0
  // Backup passphrase for automatic backups. Memory only, wiped on lock/quit.
  let backupPassphrase = null
  let lockTimer = 0

  function readAuthFile() {
    if (!existsSync(paths.auth)) return null
    try {
      const parsed = JSON.parse(readFileSync(paths.auth, 'utf8'))
      return parsed && typeof parsed.email === 'string' ? parsed : null
    } catch {
      return null
    }
  }

  function exists() {
    return existsSync(paths.vault) && existsSync(paths.auth)
  }

  function status() {
    const account = auth ?? readAuthFile()
    return {
      hasAccount: Boolean(account) && existsSync(paths.vault),
      unlocked: Boolean(key && data),
      email: account?.email ?? '',
      name: account?.name ?? ''
    }
  }

  function touch() {
    lastActivity = Date.now()
  }

  function requireData() {
    if (!key || !data) throw new Error('The vault is locked.')
    return data
  }

  function persist() {
    if (!key || !data) return
    writeAtomic(paths.vault, JSON.stringify(sealVault(data, key, salt)))
  }

  function wipe() {
    if (key) key.fill(0)
    key = null
    salt = null
    data = null
    if (backupPassphrase) backupPassphrase.fill(0)
    backupPassphrase = null
    lastActivity = 0
  }

  // --------------------------------------------------------------- account

  async function createAccount(input = {}) {
    if (exists()) throw new Error('An account already exists.')
    const name = typeof input.name === 'string' ? input.name.trim().slice(0, 80) : ''
    const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : ''
    const password = typeof input.password === 'string' ? input.password : ''
    if (!name) throw new Error('Enter your name.')
    if (!validEmail(email)) throw new Error('Enter a valid email address.')
    if (password.length < 8) throw new Error('The password must be at least 8 characters.')

    const initial = buildInitialVault(userDataDir)
    const created = await createVault(initial, password)
    mkdirSync(userDataDir, { recursive: true })
    auth = { name, email, createdAt: new Date().toISOString() }
    writeAtomic(paths.auth, JSON.stringify(auth))
    writeAtomic(paths.vault, JSON.stringify(created.file))
    key = created.key
    salt = created.salt
    data = initial
    touch()
    return { status: status(), data: sanitizeForRenderer(data) }
  }

  async function unlock(password) {
    if (!exists()) throw new Error('No account found.')
    const file = JSON.parse(readFileSync(paths.vault, 'utf8'))
    const opened = await openVault(file, typeof password === 'string' ? password : '')
    auth = readAuthFile()
    key = opened.key
    salt = opened.salt
    data = normalizeVaultData(opened.data)
    touch()
    return { status: status(), data: sanitizeForRenderer(data) }
  }

  function lock() {
    if (!key && !data) return
    wipe()
    onLocked()
  }

  async function verifyPassword(password) {
    if (!existsSync(paths.vault)) return false
    try {
      const file = JSON.parse(readFileSync(paths.vault, 'utf8'))
      const opened = await openVault(file, typeof password === 'string' ? password : '')
      opened.key.fill(0)
      return true
    } catch {
      return false
    }
  }

  async function changePassword(currentPassword, newPassword) {
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      throw new Error('The new password must be at least 8 characters.')
    }
    if (!(await verifyPassword(currentPassword))) throw new Error('The current password is wrong.')
    const current = requireData()
    const created = await createVault(current, newPassword)
    writeAtomic(paths.vault, JSON.stringify(created.file))
    if (key) key.fill(0)
    key = created.key
    salt = created.salt
    touch()
    return { status: status(), data: sanitizeForRenderer(data) }
  }

  async function resetAppData(password) {
    if (!(await verifyPassword(password))) throw new Error('Wrong password.')
    wipe()
    auth = null
    for (const path of [
      paths.vault,
      paths.auth,
      join(userDataDir, V1_BACKUP_FILE),
      join(userDataDir, V1_STORE_FILE)
    ]) {
      try {
        if (existsSync(path)) unlinkSync(path)
      } catch {
        // Keep going; the vault is already gone from memory.
      }
    }
    return { status: status() }
  }

  /** Create a new account (or replace the current one) from decrypted backup data. */
  async function restoreAccountFromBackup({ data: payload, name, email, password }) {
    const cleanName = typeof name === 'string' ? name.trim().slice(0, 80) : ''
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : ''
    if (!cleanName) throw new Error('Enter your name.')
    if (!validEmail(cleanEmail)) throw new Error('Enter a valid email address.')
    if (typeof password !== 'string' || password.length < 8) {
      throw new Error('The new password must be at least 8 characters.')
    }
    const restored = replaceWithBackup(payload)
    const created = await createVault(restored, password)
    auth = { name: cleanName, email: cleanEmail, createdAt: new Date().toISOString() }
    writeAtomic(paths.auth, JSON.stringify(auth))
    writeAtomic(paths.vault, JSON.stringify(created.file))
    if (key) key.fill(0)
    key = created.key
    salt = created.salt
    data = restored
    touch()
    return { status: status(), data: sanitizeForRenderer(data) }
  }

  // ---------------------------------------------------------- data changes

  function getData() {
    return requireData()
  }

  function getSanitized() {
    return sanitizeForRenderer(requireData())
  }

  function markChanged() {
    requireData().lastDataChangeAt = new Date().toISOString()
  }

  /** Change data, save the vault and return the sanitized copy for the renderer. */
  function mutate(fn) {
    const current = requireData()
    fn(current)
    current.lastDataChangeAt = new Date().toISOString()
    persist()
    touch()
    return sanitizeForRenderer(current)
  }

  function setSanitized(next) {
    data = next
    persist()
    touch()
    return sanitizeForRenderer(data)
  }

  function updateSettings(patch) {
    return mutate((current) => {
      applySettingsPatch(current, patch)
    })
  }

  function getPrompterSettings() {
    if (!key || !data) return { ...DEFAULT_SETTINGS }
    return normalizeSettings(data.settings?.prompter ?? {})
  }

  function savePrompterSettings(patch) {
    if (!key || !data) return { ...DEFAULT_SETTINGS }
    const next = normalizeSettings(patch, normalizeSettings(data.settings.prompter ?? {}))
    data.settings.prompter = next
    data.lastDataChangeAt = new Date().toISOString()
    persist()
    touch()
    return next
  }

  // -------------------------------------------------------------- auto lock

  function armLockTimer() {
    if (lockTimer) return
    lockTimer = setInterval(() => {
      if (!key || !data) return
      const minutes = Number(data.settings.autoLockMinutes)
      if (!Number.isFinite(minutes) || minutes <= 0) return
      if (Date.now() - lastActivity >= minutes * 60000) lock()
    }, LOCK_TICK_MS)
    if (typeof lockTimer.unref === 'function') lockTimer.unref()
  }

  function stopLockTimer() {
    if (lockTimer) clearInterval(lockTimer)
    lockTimer = 0
  }

  // ------------------------------------------------------- backup passphrase

  function setBackupPassphrase(passphrase) {
    if (typeof passphrase !== 'string' || passphrase.length < 8) {
      throw new Error('The backup passphrase must be at least 8 characters.')
    }
    if (backupPassphrase) backupPassphrase.fill(0)
    backupPassphrase = Buffer.from(passphrase, 'utf8')
  }

  function hasBackupPassphrase() {
    return Boolean(backupPassphrase)
  }

  function getBackupPassphrase() {
    return backupPassphrase ? backupPassphrase.toString('utf8') : null
  }

  function clearBackupPassphrase() {
    if (backupPassphrase) backupPassphrase.fill(0)
    backupPassphrase = null
  }

  /** Write a backup now and remember the passphrase for this session. */
  async function backupNow(passphrase) {
    const current = requireData()
    const folder = current.settings.backup.folder
    if (!folder) throw new Error('Choose a backup folder first.')
    setBackupPassphrase(passphrase)
    const result = await writeBackup(folder, current, passphrase)
    pruneBackups(folder)
    current.settings.backup.lastBackupAt = result.createdAt
    persist()
    return { ...result, data: sanitizeForRenderer(current) }
  }

  function backupDue() {
    if (!key || !data) return false
    const backup = data.settings.backup
    if (!backup.autoBackup || !backup.folder || !backupPassphrase) return false
    const changed = data.lastDataChangeAt || ''
    const last = backup.lastBackupAt || ''
    return changed > last
  }

  /** Automatic backup: only when auto backup is on, data changed and a passphrase is in memory. */
  async function runAutoBackup() {
    if (!backupDue()) return null
    const current = requireData()
    const folder = current.settings.backup.folder
    const passphrase = getBackupPassphrase()
    const result = await writeBackup(folder, current, passphrase)
    pruneBackups(folder)
    current.settings.backup.lastBackupAt = result.createdAt
    // lastBackupAt is not a data change: keep lastDataChangeAt as it is.
    persist()
    return result
  }

  function newestBackup() {
    const current = requireData()
    const backups = listBackups(current.settings.backup.folder)
    return backups[0] ?? null
  }

  // ----------------------------------------------- window state (plain file)

  function getWindowState() {
    if (!existsSync(paths.window)) return null
    try {
      const parsed = JSON.parse(readFileSync(paths.window, 'utf8'))
      return parsed && typeof parsed === 'object' ? parsed : null
    } catch {
      return null
    }
  }

  function saveWindowState(state) {
    try {
      writeAtomic(paths.window, JSON.stringify(state))
    } catch {
      // Window state is not critical.
    }
  }

  armLockTimer()

  return {
    status,
    exists,
    createAccount,
    unlock,
    lock,
    verifyPassword,
    changePassword,
    resetAppData,
    restoreAccountFromBackup,
    getData,
    getSanitized,
    mutate,
    markChanged,
    setSanitized,
    updateSettings,
    getPrompterSettings,
    savePrompterSettings,
    touch,
    isUnlocked: () => Boolean(key && data),
    setBackupPassphrase,
    hasBackupPassphrase,
    clearBackupPassphrase,
    backupNow,
    runAutoBackup,
    backupDue,
    newestBackup,
    getWindowState,
    saveWindowState,
    stop: stopLockTimer
  }
}
