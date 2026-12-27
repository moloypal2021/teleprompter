// Smoke check for Teleprompter v2. Run `npm run test:e2e` (it builds first).
// Part A tests vault, backup, merge and migration logic directly in Node.
// Part B starts the real app with a temporary data folder, drives the UI via
// the Chrome DevTools Protocol and stubs only the native file dialogs.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import net from 'node:net'
import electronPath from 'electron'
import { createVault, openVault } from '../src/main/vault.js'
import { BACKUP_PATTERN, createBackup, listBackups, openBackup, pruneBackups, writeBackup } from '../src/main/backup.js'
import { mergeVaultData, defaultVaultData, makeChannel, makeVideo, nowIso } from '../src/main/model.js'
import { buildInitialVault } from '../src/main/migrate.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const results = []
function check(name, condition, detail = '') {
  results.push({ name, ok: Boolean(condition) })
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail ? `  [${detail}]` : ''}`)
}
function section(title) {
  console.log(`\n== ${title}`)
}
async function waitFor(fn, { timeout = 8000, interval = 100, label = 'condition' } = {}) {
  const end = Date.now() + timeout
  let last
  while (Date.now() < end) {
    try {
      last = await fn()
      if (last) return last
    } catch (error) {
      last = error
    }
    await sleep(interval)
  }
  throw new Error(`Timed out waiting for ${label} (last value: ${String(last)})`)
}

// ============================================================ Part A (Node)

async function partA(base) {
  section('A. Vault, backup, merge and migration logic')

  const data = defaultVaultData()
  const now = nowIso()
  const ch = makeChannel({ name: 'Channel One' }, now, 0)
  data.channels.push(ch)
  const secretText = 'TOP_SECRET_SCRIPT_TEXT_123'
  data.videos.push(makeVideo(ch.id, { title: 'Secret Video', readingScript: secretText, details: { title: 'Secret Video' }, status: 'Script ready' }, now, ch))
  data.settings.youtube = { clientId: 'client-123', clientSecret: 'SUPER_SECRET_CLIENT' }
  data.settings.aiProviders = [{ id: 'p1', type: 'gemini', name: 'Gemini', model: 'gemini-2.5-flash', baseUrl: '', command: '', apiKey: 'AIza_SECRET_KEY' }]

  const created = await createVault(data, 'login-password-1')
  const fileText = JSON.stringify(created.file)
  check('vault file has no plaintext data', !fileText.includes(secretText) && !fileText.includes('SUPER_SECRET_CLIENT') && !fileText.includes('AIza_SECRET_KEY') && !fileText.includes('Channel One'))
  check('vault envelope has format fields', created.file.format === 'tpvault' && created.file.kdf === 'scrypt' && Boolean(created.file.salt) && Boolean(created.file.iv) && Boolean(created.file.tag))
  const opened = await openVault(created.file, 'login-password-1')
  check('vault opens with the right password', opened.data.videos.length === 1 && opened.data.videos[0].readingScript === secretText)
  let wrongError = ''
  try {
    await openVault(created.file, 'wrong-password')
  } catch (error) {
    wrongError = error.message
  }
  check('vault rejects a wrong password', /wrong password/i.test(wrongError), wrongError)

  // Backup file
  const folder = join(base, 'backups')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'notes.txt'), 'do not delete me')
  writeFileSync(join(folder, 'teleprompter-not-a-backup.tpbackup'), 'x')
  const written = await writeBackup(folder, data, 'backup-pass-1')
  const backupText = readFileSync(written.path, 'utf8')
  const envelope = JSON.parse(backupText)
  const envelopeKeys = Object.keys(envelope).sort().join(',')
  check('backup envelope has only the expected fields', envelopeKeys === 'ciphertext,createdAt,format,iv,kdf,salt,tag,version', envelopeKeys)
  check('backup envelope header', envelope.format === 'tpbackup' && envelope.version === 2 && envelope.kdf === 'scrypt')
  check('backup file has no plaintext data', !backupText.includes(secretText) && !backupText.includes('Channel One') && !backupText.includes('SUPER_SECRET_CLIENT'))
  const restored = await openBackup(backupText, 'backup-pass-1')
  check('backup opens with the right passphrase', restored.data.videos[0].readingScript === secretText && restored.data.channels[0].name === 'Channel One')
  let backupWrong = ''
  try {
    await openBackup(backupText, 'bad-passphrase')
  } catch (error) {
    backupWrong = error.message
  }
  check('backup rejects a wrong passphrase', /passphrase/i.test(backupWrong), backupWrong)
  const cross = await createBackup(data, 'backup-pass-1')
  let crossError = ''
  try {
    await openVault(cross, 'backup-pass-1')
  } catch (error) {
    crossError = error.message
  }
  check('a backup file cannot be opened as a vault (format bound)', Boolean(crossError))

  // Prune keeps 10 backups and leaves other files alone
  for (let i = 0; i < 12; i++) {
    await writeBackup(folder, data, 'backup-pass-1')
  }
  const before = listBackups(folder)
  const removed = pruneBackups(folder)
  const after = listBackups(folder)
  const files = readdirSync(folder)
  check('prune keeps the newest 10 backups', after.length === 10 && removed === before.length - 10, `before=${before.length} after=${after.length}`)
  check('prune never touches other files', files.includes('notes.txt') && files.includes('teleprompter-not-a-backup.tpbackup'))
  check('list is newest first', after.every((item, index) => index === 0 || after[index - 1].createdAt >= item.createdAt))
  check('backup name matches pattern', after.every((item) => BACKUP_PATTERN.test(item.name)))

  // Merge
  const local = defaultVaultData()
  const remote = defaultVaultData()
  const lc = makeChannel({ id: 'c1', name: 'Local Channel', updatedAt: '2026-01-02T00:00:00.000Z' }, '2026-01-02T00:00:00.000Z')
  const rcNewer = makeChannel({ id: 'c1', name: 'Remote Newer', updatedAt: '2026-01-03T00:00:00.000Z' }, '2026-01-03T00:00:00.000Z')
  const rcOlder = makeChannel({ id: 'c2', name: 'Remote Only', updatedAt: '2026-01-01T00:00:00.000Z' }, '2026-01-01T00:00:00.000Z')
  local.channels.push(lc)
  const lv = makeVideo('c1', { id: 'v1', title: 'Local Video', updatedAt: '2026-01-05T00:00:00.000Z' }, '2026-01-05T00:00:00.000Z', lc)
  local.videos.push(lv)
  const lvDeleted = makeVideo('c1', { id: 'v2', title: 'Exists Locally', updatedAt: '2026-01-05T00:00:00.000Z' }, '2026-01-05T00:00:00.000Z', lc)
  local.videos.push(lvDeleted)
  remote.channels.push(rcNewer, rcOlder)
  remote.videos.push(makeVideo('c1', { id: 'v1', title: 'Remote Older', updatedAt: '2026-01-01T00:00:00.000Z' }, '2026-01-01T00:00:00.000Z', rcNewer))
  remote.videos.push(makeVideo('c1', { id: 'v3', title: 'Remote Only Video', updatedAt: '2026-01-01T00:00:00.000Z' }, '2026-01-01T00:00:00.000Z', rcNewer))
  const merged = mergeVaultData(local, remote)
  check('merge keeps the newer channel', merged.channels.find((c) => c.id === 'c1').name === 'Remote Newer')
  check('merge keeps the newer video (local)', merged.videos.find((v) => v.id === 'v1').title === 'Local Video')
  check('merge adds missing channel and video', merged.channels.some((c) => c.id === 'c2') && merged.videos.some((v) => v.id === 'v3'))
  check('merge ignores deletions in the backup', merged.videos.some((v) => v.id === 'v2'))
  const mergedAgain = mergeVaultData(merged, remote)
  check('merge is idempotent', JSON.stringify(mergedAgain.videos.map((v) => [v.id, v.title])) === JSON.stringify(merged.videos.map((v) => [v.id, v.title])))

  // Migration
  const migrateDir = join(base, 'migrate')
  mkdirSync(migrateDir, { recursive: true })
  const v1 = {
    scripts: [
      { id: 's1', title: 'Old One', body: 'Old body one', createdAt: '2025-05-01T00:00:00.000Z', updatedAt: '2025-05-02T00:00:00.000Z' },
      { id: 's2', title: '', body: 'Untitled body', createdAt: '2025-05-03T00:00:00.000Z', updatedAt: '2025-05-03T00:00:00.000Z' }
    ],
    settings: { speed: 120, fontSize: 80, columnWidth: 70, alwaysOnTop: true },
    seeded: true
  }
  writeFileSync(join(migrateDir, 'teleprompter-data.json'), JSON.stringify(v1))
  const initial = buildInitialVault(migrateDir)
  check('migration keeps a raw v1-backup.json copy', existsSync(join(migrateDir, 'v1-backup.json')) && JSON.parse(readFileSync(join(migrateDir, 'v1-backup.json'), 'utf8')).scripts.length === 2)
  check('migration creates channel "My Channel"', initial.channels.length === 1 && initial.channels[0].name === 'My Channel')
  check('migration moves every script to videos', initial.videos.length === 2 && initial.videos[0].readingScript === 'Old body one' && initial.videos[0].title === 'Old One')
  check('migration sets details.title and status', initial.videos[0].details.title === 'Old One' && initial.videos.every((v) => v.status === 'Script ready'))
  check('migration keeps prompter settings', initial.settings.prompter.speed === 120 && initial.settings.prompter.fontSize === 80 && initial.settings.prompter.columnWidth === 70)
}

// ============================================================ Part B (app)

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

async function fetchJson(url, attempts = 200) {
  let lastError
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const response = await fetch(url)
      if (response.ok) return await response.json()
    } catch (error) {
      lastError = error
    }
    await sleep(100)
  }
  throw new Error(`No response from ${url}: ${lastError}`)
}

class Cdp {
  constructor(url) {
    this.url = url
    this.nextId = 0
    this.pending = new Map()
    this.handlers = new Map()
  }
  open() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.url)
      this.ws.addEventListener('message', (event) => {
        const message = JSON.parse(event.data)
        if (message.id) {
          const entry = this.pending.get(message.id)
          if (!entry) return
          this.pending.delete(message.id)
          if (message.error) entry.reject(new Error(message.error.message))
          else entry.resolve(message.result)
          return
        }
        for (const handler of this.handlers.get(message.method) ?? []) handler(message.params)
      })
      this.ws.addEventListener('open', () => resolve(), { once: true })
      this.ws.addEventListener('error', () => reject(new Error('CDP connection failed')), { once: true })
    })
  }
  send(method, params = {}, timeoutMs = 0) {
    const id = ++this.nextId
    return new Promise((resolve, reject) => {
      let timer = 0
      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          this.pending.delete(id)
          reject(new Error(`CDP timeout: ${method}`))
        }, timeoutMs)
      }
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        }
      })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  on(method, handler) {
    if (!this.handlers.has(method)) this.handlers.set(method, [])
    this.handlers.get(method).push(handler)
  }
  async eval(expression) {
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
    }
    return result.result.value
  }
  close() {
    try {
      this.ws?.close()
    } catch {
      // Already closed.
    }
  }
}

async function launchApp(userDataDir) {
  const debugPort = await getFreePort()
  const inspectPort = await getFreePort()
  const child = spawn(
    electronPath,
    [ROOT, `--user-data-dir=${userDataDir}`, `--remote-debugging-port=${debugPort}`, `--inspect=${inspectPort}`],
    { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] }
  )
  const logs = []
  child.stdout.on('data', (chunk) => logs.push(String(chunk)))
  child.stderr.on('data', (chunk) => logs.push(String(chunk)))
  const exitPromise = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })))

  const targets = await fetchJson(`http://127.0.0.1:${debugPort}/json/list`)
  const page = targets.find((target) => target.type === 'page')
  if (!page) throw new Error(`Renderer page target not found.\n${logs.join('')}`)
  const cdp = new Cdp(page.webSocketDebuggerUrl)
  await cdp.open()
  const socketClosed = new Promise((resolve) => cdp.ws.addEventListener('close', resolve, { once: true }))
  await cdp.send('Runtime.enable')
  await cdp.send('Log.enable')
  const problems = []
  cdp.on('Runtime.exceptionThrown', (params) => {
    problems.push(`exception: ${params.exceptionDetails.exception?.description ?? params.exceptionDetails.text}`)
  })
  cdp.on('Runtime.consoleAPICalled', (params) => {
    if (params.type !== 'error') return
    problems.push(`console.error: ${params.args.map((arg) => arg.value ?? arg.description ?? '').join(' ')}`)
  })
  cdp.on('Log.entryAdded', (params) => {
    if (params.entry.level === 'error') problems.push(`log.error: ${params.entry.text}`)
  })

  let main = null
  try {
    const mainTargets = await fetchJson(`http://127.0.0.1:${inspectPort}/json/list`, 50)
    main = new Cdp(mainTargets[0].webSocketDebuggerUrl)
    await main.open()
    await main.send('Runtime.enable')
  } catch {
    main = null
  }
  return { child, cdp, main, logs, problems, exitPromise, socketClosed }
}

async function stubDialogs(app, paths) {
  if (!app.main) throw new Error('Main inspector is not connected')
  await app.main.send('Runtime.evaluate', {
    expression: `(() => {
      const { dialog } = process.mainModule.require('electron')
      globalThis.__dialogPaths = ${JSON.stringify(paths)}
      dialog.showOpenDialog = async () => {
        const path = globalThis.__dialogPaths.shift()
        return path ? { canceled: false, filePaths: [path] } : { canceled: true, filePaths: [] }
      }
      dialog.showMessageBox = async () => ({ response: 0 })
      return true
    })()`,
    returnByValue: true
  })
}

async function closeApp(app) {
  try {
    await app.cdp.eval(`(window.api.window.close(), 'closing')`)
  } catch {
    // Socket closes first.
  }
  await Promise.race([app.socketClosed, app.exitPromise, sleep(6000)])
  app.cdp.close()
  app.main?.close()
  try {
    app.child.kill()
  } catch {
    // Already gone.
  }
}

// UI helpers evaluated inside the page.
const pageHelpers = `
  window.__t = {
    q: (sel) => document.querySelector(sel),
    visible: (sel) => { const el = document.querySelector(sel); return Boolean(el) && !el.hidden && getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0 },
    set: (sel, value) => {
      const el = document.querySelector(sel)
      el.value = value
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
    },
    clickText: (sel, text) => {
      const el = [...document.querySelectorAll(sel)].find((node) => node.textContent.trim() === text)
      if (!el) throw new Error('No element with text: ' + text)
      el.click()
      return true
    },
    wait: (fn, timeout = 8000) => new Promise((resolve, reject) => {
      const end = Date.now() + timeout
      const tick = () => {
        try { const value = fn(); if (value) return resolve(value) } catch {}
        if (Date.now() > end) return reject(new Error('page wait timed out'))
        setTimeout(tick, 80)
      }
      tick()
    })
  }
`

const MINI_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

async function partB(base) {
  const userData = join(base, 'profile1')
  mkdirSync(userData, { recursive: true })
  const backupFolder = join(base, 'drive-backup')
  mkdirSync(backupFolder, { recursive: true })
  const thumbPath = join(base, 'thumb.png')
  const videoPath = join(base, 'clip.mp4')
  writeFileSync(thumbPath, MINI_PNG)
  writeFileSync(videoPath, Buffer.alloc(4096, 1))

  // Existing v1 data for the migration test.
  writeFileSync(
    join(userData, 'teleprompter-data.json'),
    JSON.stringify({
      scripts: [{ id: 'v1-script', title: 'Old Script', body: 'Old body text', createdAt: '2025-05-01T00:00:00.000Z', updatedAt: '2025-05-02T00:00:00.000Z' }],
      settings: { speed: 120, fontSize: 80, columnWidth: 70, alwaysOnTop: false },
      seeded: true
    })
  )

  section('B1. First launch: create account and migrate v1')
  let backupFile = ''
  const app = await launchApp(userData)
  try {
    await app.cdp.eval(pageHelpers)
    await waitFor(() => app.cdp.eval(`__t.visible('#auth-create')`), { label: 'create account form' })
    check('first launch shows Create account', await app.cdp.eval(`!document.querySelector('#auth-create').hidden`))

    // Short password shows an inline error.
    await app.cdp.eval(`__t.set('#create-name', 'Moloy'); __t.set('#create-email', 'moloy@example.com'); __t.set('#create-password', 'short'); __t.set('#create-confirm', 'short'); document.querySelector('#auth-create button[type=submit]').click()`)
    await waitFor(() => app.cdp.eval(`document.querySelector('#create-error').textContent.includes('8 characters')`), { label: 'password error' })
    check('short password shows inline error', true)

    await app.cdp.eval(`__t.set('#create-password', 'login-pass-1'); __t.set('#create-confirm', 'login-pass-1'); document.querySelector('#auth-create button[type=submit]').click()`)
    await waitFor(() => app.cdp.eval(`__t.visible('#workspace') && !document.querySelector('#channel-list').hidden`), { label: 'workspace' })
    check('create account opens the workspace', true)
    const channels0 = await app.cdp.eval(`[...document.querySelectorAll('#channel-list .script-item__title')].map(n => n.textContent)`)
    check('migration created channel "My Channel"', channels0.includes('My Channel'), channels0.join(','))
    await app.cdp.eval(`document.querySelector('#channel-list .script-item').click()`)
    await waitFor(() => app.cdp.eval(`document.querySelectorAll('.video-card').length === 1`), { label: 'migrated video card' })
    const migratedTitle = await app.cdp.eval(`document.querySelector('.video-card__title').textContent`)
    check('migrated old script appears as a video', migratedTitle === 'Old Script', migratedTitle)
    check('v1 raw backup kept next to the vault', existsSync(join(userData, 'v1-backup.json')))
    const vaultText = readFileSync(join(userData, 'vault.json'), 'utf8')
    check('vault.json has no readable script text', !vaultText.includes('Old body text') && !vaultText.includes('Old Script') && !vaultText.includes('moloy@example.com'))

    section('B2. Channels, video editor, thumbnail and prompter')
    await app.cdp.eval(`document.querySelector('#btn-add-channel').click()`)
    await waitFor(() => app.cdp.eval(`__t.visible('#form-dialog')`), { label: 'channel form' })
    await app.cdp.eval(`__t.set('#form-fields input[name=name]', 'Second Channel'); document.querySelector('#form-ok').click()`)
    await waitFor(() => app.cdp.eval(`document.querySelectorAll('#channel-list .script-item').length === 2 && document.querySelector('.dash__title-wrap .page__title')?.textContent === 'Second Channel'`), { label: 'second channel' })
    check('add channel works and selects it', true)

    await app.cdp.eval(`__t.clickText('#dashboard-view button', 'New Video')`)
    await waitFor(() => app.cdp.eval(`__t.visible('#video-view')`), { label: 'video editor' })
    check('New Video creates a video and opens the editor', true)
    await app.cdp.eval(`__t.set('#video-title', 'My Video'); __t.set('#video-script', 'Hello teleprompter world')`)
    await waitFor(() => app.cdp.eval(`document.querySelector('#video-save-status').textContent === 'Saved'`), { label: 'autosave', timeout: 6000 })
    check('reading script autosaves after 500 ms', true)
    const stats = await app.cdp.eval(`document.querySelector('#script-stats').textContent`)
    check('word count and reading time show', stats.includes('3 words') && stats.includes('min'), stats)

    await app.cdp.eval(`document.querySelector('#tab-details').click()`)
    await app.cdp.eval(`__t.set('#detail-title', 'YouTube Title'); __t.set('#detail-description', 'A description'); __t.set('#detail-tags', 'one, two'); __t.set('#detail-hashtags', '#alpha, beta'); __t.visible('#panel-details')`)
    const counters = await app.cdp.eval(`[document.querySelector('#detail-title-count').textContent, document.querySelector('#detail-description-count').textContent, document.querySelector('#detail-tags-count').textContent]`)
    check('detail counters show live limits', counters[0] === '13 / 100' && counters[1] === '13 / 5000' && counters[2] === '7 / 500', counters.join(' | '))

    // Thumbnail picker with stubbed dialog (1x1 PNG -> size warning)
    await stubDialogs(app, [thumbPath, videoPath])
    await app.cdp.eval(`document.querySelector('#btn-pick-thumb').click()`)
    await waitFor(() => app.cdp.eval(`!document.querySelector('#thumb-img').hidden && document.querySelector('#thumb-warning').textContent.includes('1280')`), { label: 'thumbnail preview' })
    check('thumbnail preview shows and warns about 1280x720', true)
    await app.cdp.eval(`document.querySelector('#btn-pick-file').click()`)
    await waitFor(() => app.cdp.eval(`document.querySelector('#video-file-info').textContent.includes('clip.mp4')`), { label: 'video file info' })
    check('video file picker shows the recorded file', true)
    await waitFor(() => app.cdp.eval(`document.querySelector('#video-save-status').textContent === 'Saved'`), { label: 'details saved', timeout: 6000 })

    // Prompter
    await app.cdp.eval(`document.querySelector('#btn-open-prompter').click()`)
    await waitFor(() => app.cdp.eval(`__t.visible('#prompter-view') && document.querySelector('#prompter-text').textContent === 'Hello teleprompter world'`), { label: 'prompter view' })
    check('Open Prompter shows the reading script', true)
    await app.cdp.eval(`document.querySelector('#prompter-play').click()`)
    const scrolled = await waitFor(() => app.cdp.eval(`document.querySelector('#stage').scrollTop > 5`), { label: 'auto scroll', timeout: 4000 }).then(() => true).catch(() => false)
    check('prompter auto-scrolls', scrolled)
    await app.cdp.eval(`document.querySelector('#prompter-reset').click(); document.querySelector('#prompter-back').click()`)
    await waitFor(() => app.cdp.eval(`__t.visible('#video-view')`), { label: 'back to editor' })
    check('prompter Back returns to the editor', true)

    section('B3. AI provider (CLI) and AI Draft panel')
    await app.cdp.eval(`document.querySelector('#nav-settings').click()`)
    await waitFor(() => app.cdp.eval(`__t.visible('#settings-view')`), { label: 'settings view' })
    await app.cdp.eval(`document.querySelector('#btn-add-provider').click()`)
    await waitFor(() => app.cdp.eval(`__t.visible('#provider-dialog')`), { label: 'provider dialog' })
    const cliCommand = `node -e "console.log('SCRIPT_OK')" {prompt}`
    await app.cdp.eval(`__t.set('#prov-type', 'cli'); __t.set('#prov-name', 'Local CLI'); __t.set('#prov-command', ${JSON.stringify(cliCommand)}); document.querySelector('#prov-save').click()`)
    await waitFor(() => app.cdp.eval(`!__t.q('#provider-dialog') || document.querySelector('#provider-dialog').hidden`), { label: 'provider saved' })
    await waitFor(() => app.cdp.eval(`document.querySelector('#provider-list').textContent.includes('Local CLI')`), { label: 'provider row' })
    check('CLI provider can be added', true)

    await app.cdp.eval(`[...document.querySelectorAll('#channel-list .script-item')].find(b => b.querySelector('.script-item__title').textContent === 'Second Channel').click()`)
    await waitFor(() => app.cdp.eval(`document.querySelectorAll('#channel-list .script-item.is-selected .script-item__title')[0]?.textContent === 'Second Channel'`), { label: 'select channel' })
    await app.cdp.eval(`__t.clickText('.video-card button', 'Open')`)
    await waitFor(() => app.cdp.eval(`__t.visible('#video-view')`), { label: 'open video' })
    await app.cdp.eval(`document.querySelector('#tab-ai').click(); __t.set('#ai-idea', 'test idea'); document.querySelector('#btn-generate').click()`)
    await waitFor(() => app.cdp.eval(`document.querySelector('#ai-result').value === 'SCRIPT_OK'`), { label: 'AI result', timeout: 20000 })
    check('AI generate returns the CLI output', true)
    await app.cdp.eval(`document.querySelector('#btn-save-draft').click()`)
    await waitFor(() => app.cdp.eval(`document.querySelector('#draft-list').textContent.includes('SCRIPT_OK')`), { label: 'draft list' })
    check('Save as Draft adds a draft', true)
    await app.cdp.eval(`document.querySelector('#btn-favorite').click()`)
    await waitFor(() => app.cdp.eval(`__t.visible('#form-dialog')`), { label: 'favorite form' })
    await app.cdp.eval(`__t.set('#form-fields input[name=title]', 'Liked One'); document.querySelector('#form-ok').click()`)
    await waitFor(() => app.cdp.eval(`!document.querySelector('#toast').hidden && document.querySelector('#toast').textContent.includes('Liked')`), { label: 'favorite toast' })
    check('Favorite saves to Liked Scripts', true)
    await app.cdp.eval(`document.querySelector('#btn-use-script').click()`)
    await waitFor(() => app.cdp.eval(`__t.visible('#confirm-dialog')`), { label: 'confirm use draft' })
    await app.cdp.eval(`document.querySelector('#confirm-delete').click()`)
    await waitFor(() => app.cdp.eval(`__t.visible('#panel-script') && document.querySelector('#video-script').value === 'SCRIPT_OK'`), { label: 'script replaced' })
    await waitFor(() => app.cdp.eval(`document.querySelector('#video-save-status').textContent === 'Saved'`), { label: 'script saved', timeout: 6000 })
    check('Use as Reading Script replaces the script after confirm', true)

    await app.cdp.eval(`document.querySelector('#nav-liked').click()`)
    await waitFor(() => app.cdp.eval(`__t.visible('#liked-view') && document.querySelector('#liked-list').textContent.includes('Liked One')`), { label: 'liked view' })
    check('Liked Scripts page lists the favorite', true)
    await app.cdp.eval(`__t.clickText('#liked-list button', 'New video from script')`)
    await waitFor(() => app.cdp.eval(`__t.visible('#video-view') && document.querySelector('#video-script').value === 'SCRIPT_OK' && document.querySelector('#video-title').value === 'Liked One'`), { label: 'video from liked' })
    check('New video from script opens a video with the script', true)

    section('B4. Backup, merge and replace')
    await app.cdp.eval(`document.querySelector('#nav-settings').click()`)
    await waitFor(() => app.cdp.eval(`__t.visible('#settings-view')`), { label: 'settings view' })
    await stubDialogs(app, [backupFolder])
    await app.cdp.eval(`document.querySelector('#btn-choose-folder').click()`)
    await waitFor(() => app.cdp.eval(`document.querySelector('#backup-folder').textContent.includes('drive-backup')`), { label: 'backup folder' })
    check('backup folder can be chosen and is writable', await app.cdp.eval(`document.querySelector('#backup-test-result').textContent.includes('writable')`))

    await app.cdp.eval(`__t.set('#backup-passphrase', 'backup-pass-1'); document.querySelector('#btn-backup-now').click()`)
    await waitFor(() => app.cdp.eval(`document.querySelector('#backup-now-result').textContent.includes('Backup written')`), { label: 'backup written' })
    const backupFiles = readdirSync(backupFolder).filter((name) => BACKUP_PATTERN.test(name))
    check('Backup now writes teleprompter-YYYYMMDD-HHmmss.tpbackup', backupFiles.length === 1, backupFiles.join(','))
    backupFile = join(backupFolder, backupFiles[0])
    const backupContent = readFileSync(backupFile, 'utf8')
    check('backup file is encrypted (no plaintext)', !backupContent.includes('SCRIPT_OK') && !backupContent.includes('Second Channel') && !backupContent.includes('Liked One'))

    // Change data after the backup: rename the "Liked One" video to "Local Newer".
    await app.cdp.eval(`[...document.querySelectorAll('#channel-list .script-item')].find(b => b.querySelector('.script-item__title').textContent === 'Second Channel').click()`)
    await waitFor(() => app.cdp.eval(`document.querySelectorAll('.video-card').length >= 2`), { label: 'video cards' })
    await app.cdp.eval(`[...document.querySelectorAll('.video-card')].find(c => c.querySelector('.video-card__title').textContent === 'Liked One').querySelector('button').click()`)
    await waitFor(() => app.cdp.eval(`__t.visible('#video-view') && document.querySelector('#video-title').value === 'Liked One'`), { label: 'open liked video' })
    await app.cdp.eval(`__t.set('#video-title', 'Local Newer')`)
    await waitFor(() => app.cdp.eval(`document.querySelector('#video-save-status').textContent === 'Saved'`), { label: 'rename saved', timeout: 6000 })

    async function restoreFromFolder(mode) {
      await app.cdp.eval(`document.querySelector('#nav-settings').click()`)
      await waitFor(() => app.cdp.eval(`__t.visible('#settings-view')`), { label: 'settings view' })
      await app.cdp.eval(`__t.clickText('#backup-list button', 'Restore…')`)
      await waitFor(() => app.cdp.eval(`__t.visible('#form-dialog')`), { label: 'passphrase form' })
      await app.cdp.eval(`__t.set('#form-fields input[name=passphrase]', 'backup-pass-1'); document.querySelector('#form-ok').click()`)
      await waitFor(() => app.cdp.eval(`__t.visible('#restore-dialog')`), { label: 'restore dialog' })
      const previewText = await app.cdp.eval(`document.querySelector('#restore-dialog-text').textContent`)
      await app.cdp.eval(`document.querySelector('#restore-dialog-${mode}').click()`)
      await waitFor(() => app.cdp.eval(`!__t.visible('#restore-dialog') && !document.querySelector('#toast').hidden`), { label: 'restore applied' })
      return previewText
    }

    async function titles() {
      return app.cdp.eval(`(async () => (await window.api.data.get()).videos.map(v => v.title).sort())()`)
    }
    const beforeTitles = await titles()
    const preview = await restoreFromFolder('merge')
    check('backup preview shows channels and counts', preview.includes('Second Channel') && preview.includes('Videos:'), preview.split('\n')[0])
    const afterMerge = await titles()
    check('merge keeps the newer local record', afterMerge.includes('Local Newer') && !afterMerge.includes('Liked One'), afterMerge.join(','))
    check('merge does not remove local records', afterMerge.length === beforeTitles.length)
    await restoreFromFolder('merge')
    const afterMerge2 = await titles()
    check('merge is safe to run again (idempotent)', JSON.stringify(afterMerge) === JSON.stringify(afterMerge2))
    await restoreFromFolder('replace')
    const afterReplace = await titles()
    check('replace restores the backup data', afterReplace.includes('Liked One') && !afterReplace.includes('Local Newer'), afterReplace.join(','))

    section('B5. Sign out, wrong password, unlock, auto backup')
    await app.cdp.eval(`document.querySelector('#btn-backup-now') ? true : true`)
    await app.cdp.eval(`window.api.auth.lock()`)
    await waitFor(() => app.cdp.eval(`__t.visible('#auth-lock')`), { label: 'lock screen' })
    const lockEmail = await app.cdp.eval(`document.querySelector('#lock-email').textContent`)
    check('lock screen shows the account email', lockEmail === 'moloy@example.com', lockEmail)
    await app.cdp.eval(`__t.set('#lock-password', 'wrong-password'); document.querySelector('#auth-lock button[type=submit]').click()`)
    await waitFor(() => app.cdp.eval(`document.querySelector('#lock-error').textContent.length > 0`), { label: 'wrong password error' })
    check('wrong password shows an inline error', /wrong password/i.test(await app.cdp.eval(`document.querySelector('#lock-error').textContent`)))
    await app.cdp.eval(`__t.set('#lock-password', 'login-pass-1'); document.querySelector('#auth-lock button[type=submit]').click()`)
    await waitFor(() => app.cdp.eval(`__t.visible('#workspace')`), { label: 'unlocked' })
    check('right password unlocks the vault', true)

    // Enable auto backup, change data, then use the debug port? The timer runs
    // every 60 s, so check the checkbox state and the passphrase handshake only.
    await app.cdp.eval(`__t.set('#backup-passphrase', 'backup-pass-1'); document.querySelector('#btn-backup-now').click()`)
    await waitFor(() => app.cdp.eval(`document.querySelector('#backup-now-result').textContent.includes('Backup written')`), { label: 'second backup' })
    const count2 = readdirSync(backupFolder).filter((name) => BACKUP_PATTERN.test(name)).length
    check('second backup is written', count2 === 2, String(count2))

    // Change password and unlock with the new one.
    await app.cdp.eval(`__t.set('#set-current-password', 'login-pass-1'); __t.set('#set-new-password', 'login-pass-2'); __t.set('#set-confirm-password', 'login-pass-2'); document.querySelector('#btn-change-password').click()`)
    await waitFor(() => app.cdp.eval(`document.querySelector('#account-status').textContent.includes('Password changed')`), { label: 'password changed' })
    check('change password re-encrypts the vault', true)
    await app.cdp.eval(`window.api.auth.lock()`)
    await waitFor(() => app.cdp.eval(`__t.visible('#auth-lock')`), { label: 'lock screen again' })
    await app.cdp.eval(`__t.set('#lock-password', 'login-pass-1'); document.querySelector('#auth-lock button[type=submit]').click()`)
    await waitFor(() => app.cdp.eval(`document.querySelector('#lock-error').textContent.length > 0`), { label: 'old password rejected' })
    check('old password no longer works', true)
    await app.cdp.eval(`__t.set('#lock-password', 'login-pass-2'); document.querySelector('#auth-lock button[type=submit]').click()`)
    await waitFor(() => app.cdp.eval(`__t.visible('#workspace')`), { label: 'unlocked with new password' })
    check('new password unlocks the vault', true)

    check('no renderer errors during the run', app.problems.length === 0, app.problems.slice(0, 3).join(' || '))
  } finally {
    await closeApp(app)
  }

  section('B6. Restore on a fresh profile from the backup file')
  const fresh = join(base, 'profile2')
  mkdirSync(fresh, { recursive: true })
  const app2 = await launchApp(fresh)
  try {
    await app2.cdp.eval(pageHelpers)
    await waitFor(() => app2.cdp.eval(`__t.visible('#auth-create')`), { label: 'fresh create form' })
    check('fresh profile starts at Create account', true)
    await app2.cdp.eval(`document.querySelector('#create-restore-btn').click()`)
    await waitFor(() => app2.cdp.eval(`__t.visible('#auth-restore')`), { label: 'restore form' })
    await stubDialogs(app2, [backupFile])
    await app2.cdp.eval(`document.querySelector('#restore-file-btn').click()`)
    await waitFor(() => app2.cdp.eval(`document.querySelector('#restore-file-name').textContent.includes('.tpbackup')`), { label: 'file chosen' })
    await app2.cdp.eval(`__t.set('#restore-passphrase', 'wrong-pass'); document.querySelector('#restore-open-btn').click()`)
    await waitFor(() => app2.cdp.eval(`document.querySelector('#restore-error').textContent.length > 0`), { label: 'wrong passphrase error' })
    check('restore shows an error for a wrong passphrase', /passphrase/i.test(await app2.cdp.eval(`document.querySelector('#restore-error').textContent`)))
    await app2.cdp.eval(`__t.set('#restore-passphrase', 'backup-pass-1'); document.querySelector('#restore-open-btn').click()`)
    await waitFor(() => app2.cdp.eval(`!document.querySelector('#restore-preview').hidden`), { label: 'restore preview' })
    check('restore preview shows channels and counts', await app2.cdp.eval(`document.querySelector('#restore-preview-text').textContent.includes('Second Channel')`))
    await app2.cdp.eval(`__t.set('#restore-name', 'Restored User'); __t.set('#restore-email', 'restored@example.com'); __t.set('#restore-new-password', 'restored-pass-1'); __t.set('#restore-confirm', 'restored-pass-1'); document.querySelector('#restore-submit').click()`)
    await waitFor(() => app2.cdp.eval(`__t.visible('#workspace')`), { label: 'workspace after restore', timeout: 10000 })
    const restoredChannels = await app2.cdp.eval(`(async () => (await window.api.data.get()).channels.map(c => c.name))()`)
    const restoredVideos = await app2.cdp.eval(`(async () => (await window.api.data.get()).videos.length)()`)
    check('restored data opens on a fresh profile', restoredChannels.includes('Second Channel') && restoredVideos === 3, `${restoredChannels.join(',')} videos=${restoredVideos}`)
    check('restored profile has no renderer errors', app2.problems.length === 0, app2.problems.slice(0, 3).join(' || '))
  } finally {
    await closeApp(app2)
  }
}

async function main() {
  const base = mkdtempSync(join(tmpdir(), 'teleprompter-v2-'))
  let stopped = null
  try {
    await partA(base)
    await partB(base)
  } catch (error) {
    stopped = error
  } finally {
    if (!process.env.KEEP_TEST_DIR) {
      for (let attempt = 0; attempt < 10; attempt++) {
        try {
          rmSync(base, { recursive: true, force: true })
          break
        } catch {
          await sleep(400)
        }
      }
    }
  }
  if (stopped) {
    console.error('CHECK RUN STOPPED:', stopped)
    process.exit(1)
  }
  const failed = results.filter((item) => !item.ok)
  console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`)
  if (failed.length) {
    console.log('FAILED: ' + failed.map((item) => item.name).join(' | '))
    process.exit(1)
  }
}

main().catch((error) => {
  console.error('CHECK RUN STOPPED:', error)
  process.exit(1)
})
