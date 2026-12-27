// End-to-end check for the built app (run `npm run build` first, or use `npm run test:e2e`).
// It starts Electron with a temporary data folder and drives the real renderer
// through the Chrome DevTools Protocol. No extra dependencies.
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'
import net from 'node:net'
import electronPath from 'electron'
import { stepScroll } from '../src/renderer/src/scroller.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const STORE_FILE = 'teleprompter-data.json'

const TITLE = 'Launch Script — লঞ্চ স্ক্রিপ্ট'
const LONG_BODY = Array.from(
  { length: 16 },
  (_, index) => `লাইন ${index + 1}: দ্রুত পড়ুন, স্পষ্ট বলুন। Line ${index + 1} of the test script.`
).join('\n')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const results = []
function check(name, condition, detail = '') {
  results.push({ name, ok: Boolean(condition) })
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail ? `  [${detail}]` : ''}`)
}

function section(title) {
  console.log(`\n== ${title}`)
}

async function waitFor(fn, { timeout = 8000, interval = 80, label = 'condition' } = {}) {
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

function readStore(userDataDir) {
  return JSON.parse(readFileSync(join(userDataDir, STORE_FILE), 'utf8'))
}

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
    this.ws = null
  }

  open() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.url)
      this.ws = ws
      ws.addEventListener('message', (event) => this.dispatch(JSON.parse(event.data)))
      ws.addEventListener('open', () => resolve(), { once: true })
      ws.addEventListener('error', () => reject(new Error('CDP connection failed')), { once: true })
    })
  }

  dispatch(message) {
    if (message.id) {
      const entry = this.pending.get(message.id)
      if (!entry) return
      this.pending.delete(message.id)
      if (message.error) entry.reject(new Error(message.error.message))
      else entry.resolve(message.result)
      return
    }
    for (const handler of this.handlers.get(message.method) ?? []) handler(message.params)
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
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true
    })
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description ?? result.exceptionDetails.text
      )
    }
    return result.result.value
  }

  close() {
    try {
      this.ws?.close()
    } catch {
      // Ignore a socket that is already closed.
    }
  }
}

// ------------------------------------------------------------- app session

async function launchApp(userDataDir) {
  const debugPort = await getFreePort()
  const inspectPort = await getFreePort()
  const child = spawn(
    electronPath,
    [
      ROOT,
      `--user-data-dir=${userDataDir}`,
      `--remote-debugging-port=${debugPort}`,
      `--inspect=${inspectPort}`,
      // Keep animation frames running even if another window covers the test window.
      '--disable-features=CalculateNativeWinOcclusion'
    ],
    { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] }
  )

  const logs = []
  child.stdout.on('data', (chunk) => logs.push(String(chunk)))
  child.stderr.on('data', (chunk) => logs.push(String(chunk)))

  let exitInfo = null
  const exitPromise = new Promise((resolve) => {
    child.once('exit', (code, signal) => {
      exitInfo = { code, signal }
      resolve(exitInfo)
    })
  })

  const targets = await fetchJson(`http://127.0.0.1:${debugPort}/json/list`)
  const page = targets.find((target) => target.type === 'page')
  if (!page) throw new Error(`Renderer page target not found.\n${logs.join('')}`)

  const cdp = new Cdp(page.webSocketDebuggerUrl)
  await cdp.open()
  const socketClosed = new Promise((resolve) => cdp.ws.addEventListener('close', resolve, { once: true }))
  await cdp.send('Runtime.enable')
  await cdp.send('Log.enable')
  await cdp.send('Page.enable')

  const problems = []
  cdp.on('Runtime.exceptionThrown', (params) => {
    const details = params.exceptionDetails
    problems.push(`exception: ${details.exception?.description ?? details.text}`)
  })
  cdp.on('Runtime.consoleAPICalled', (params) => {
    if (params.type !== 'error' && params.type !== 'warning') return
    const text = params.args.map((arg) => arg.value ?? arg.description ?? arg.type).join(' ')
    problems.push(`console.${params.type}: ${text}`)
  })
  cdp.on('Log.entryAdded', (params) => {
    if (params.entry.level !== 'error' && params.entry.level !== 'warning') return
    problems.push(`log.${params.entry.level}: ${params.entry.text}`)
  })

  let main = null
  try {
    const mainTargets = await fetchJson(`http://127.0.0.1:${inspectPort}/json/list`, 50)
    main = new Cdp(mainTargets[0].webSocketDebuggerUrl)
    await main.open()
    await main.send('Runtime.enable')
  } catch (error) {
    console.log(`note: main-process inspector not available (${error.message})`)
    main = null
  }

  return {
    child,
    cdp,
    main,
    logs,
    problems,
    exitPromise,
    socketClosed,
    get exitInfo() {
      return exitInfo
    }
  }
}

function isProcessAlive(pid) {
  try {
    const output = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/NH'], { encoding: 'utf8' })
    return output.includes(String(pid))
  } catch {
    return false
  }
}

async function closeApp(app) {
  try {
    await app.cdp.eval(`(window.api.window.close(), 'closing')`)
  } catch {
    // The socket can close before the reply arrives.
  }

  // The DevTools socket closes as soon as the window is gone.
  const closed = await Promise.race([
    app.socketClosed.then(() => true),
    app.exitPromise.then(() => true),
    sleep(6000).then(() => false)
  ])
  app.cdp.close()
  app.main?.close()
  if (!closed) return null

  // Electron helper processes can keep the stdio pipes open, so the child
  // process is checked by PID instead of waiting for its 'exit' event.
  const deadline = Date.now() + 5000
  while (Date.now() < deadline && isProcessAlive(app.child.pid)) {
    await sleep(150)
  }
  if (isProcessAlive(app.child.pid)) {
    try {
      app.child.kill()
    } catch {
      // Already gone.
    }
    return null
  }
  return app.exitInfo ?? { code: 0, signal: null }
}

// Main-process helpers (through the Node inspector).
function mainCall(app, body, timeoutMs = 5000) {
  if (!app.main) throw new Error('Main inspector is not connected')
  return app.main.send(
    'Runtime.evaluate',
    {
      expression: `(() => { const electron = process.mainModule.require('electron'); const win = electron.BrowserWindow.getAllWindows()[0]; ${body} })()`,
      awaitPromise: true,
      returnByValue: true
    },
    timeoutMs
  ).then((result) => {
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
    }
    return result.result.value
  })
}

// Renderer helpers.
const KEYS = {
  Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38, nativeVirtualKeyCode: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40, nativeVirtualKeyCode: 40 },
  Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 },
  F11: { key: 'F11', code: 'F11', windowsVirtualKeyCode: 122, nativeVirtualKeyCode: 122 }
}

async function pressKey(app, name) {
  const key = KEYS[name]
  await app.cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key })
  await app.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
}

// modifiers: Alt=1, Ctrl=2, Meta=4, Shift=8
async function pressKeySpec(app, { key, code, vk, modifiers = 0 }) {
  const spec = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers }
  await app.cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...spec })
  await app.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...spec })
}

const scrollTop = (app) => app.cdp.eval(`document.getElementById('stage').scrollTop`)
const playLabel = (app) => app.cdp.eval(`document.getElementById('prompter-play').textContent`)
const speedLabel = (app) => app.cdp.eval(`document.getElementById('speed-value').textContent`)
const text = (app, id) => app.cdp.eval(`document.getElementById(${JSON.stringify(id)}).textContent`)
const isHidden = (app, id) =>
  app.cdp.eval(`(() => { const el = document.getElementById(${JSON.stringify(id)}); return el.hidden || getComputedStyle(el).display === 'none' })()`)
const hasClass = (app, selector, name) =>
  app.cdp.eval(`document.querySelector(${JSON.stringify(selector)}).classList.contains(${JSON.stringify(name)})`)
const countItems = (app) => app.cdp.eval(`document.querySelectorAll('#script-list .script-item').length`)
const click = (app, id) => app.cdp.eval(`(document.getElementById(${JSON.stringify(id)}).click(), true)`)

async function setSpeedByClicks(app, target) {
  const current = parseInt(await speedLabel(app), 10)
  const action = target > current ? 'speed-up' : 'speed-down'
  const clicks = Math.abs(target - current) / 10
  for (let index = 0; index < clicks; index++) {
    await app.cdp.eval(`(document.querySelector('[data-action="${action}"]').click(), true)`)
  }
  await waitFor(async () => parseInt(await speedLabel(app), 10) === target, { label: `speed ${target}` })
}

async function measureScrollSpeed(app, durationMs) {
  const startedAt = performance.now()
  const start = await scrollTop(app)
  await sleep(durationMs)
  const end = await scrollTop(app)
  const elapsedMs = performance.now() - startedAt
  return { pxPerSecond: ((end - start) / elapsedMs) * 1000, start, end, elapsedMs }
}

// ------------------------------------------------------------------- checks

function checkFrameRateIndependence() {
  section('Scroll math (pure)')
  const trials = [30, 60, 90, 144, 240]
  const finalPositions = trials.map((fps) => {
    let position = 0
    const frames = fps
    for (let frame = 0; frame < frames; frame++) {
      position = stepScroll(position, 80, 1000 / fps, 1e9).position
    }
    return position
  })
  const spread = Math.max(...finalPositions) - Math.min(...finalPositions)
  check(
    'One second of scrolling moves 80 px at 30, 60, 90, 144 and 240 fps',
    spread < 0.01 && finalPositions.every((value) => Math.abs(value - 80) < 0.01),
    finalPositions.map((value, index) => `${trials[index]}fps=${value.toFixed(2)}`).join(', ')
  )
  const end = stepScroll(90, 80, 500, 100)
  check('stepScroll stops at the end position', end.atEnd === true && end.position === 100)
}

async function firstLaunchChecks(userDataDir) {
  section('First launch and seed script')
  const app = await launchApp(userDataDir)
  await waitFor(async () => (await countItems(app)) === 1, { label: 'seed script in list' })

  check('Security: no Node globals in the renderer', await app.cdp.eval(`typeof require === 'undefined' && typeof process === 'undefined' && typeof module === 'undefined'`))
  check('Preload API is exposed', (await app.cdp.eval(`typeof window.api === 'object' && typeof window.api.scripts.update === 'function'`)) === true)

  const seed = readStore(userDataDir)
  const seedScript = seed.scripts[0]
  check('Seed script is stored with id, title, body, createdAt, updatedAt', seed.scripts.length === 1 && typeof seedScript.id === 'string' && typeof seedScript.title === 'string' && typeof seedScript.body === 'string' && Boolean(seedScript.createdAt) && Boolean(seedScript.updatedAt))
  check('Seed script has Bangla and English text', /[\u0980-\u09FF]/.test(seedScript.body) && /Welcome/.test(seedScript.body))
  check('Default settings are stored', seed.settings.speed === 80 && seed.settings.fontSize === 72 && seed.settings.columnWidth === 80 && seed.settings.alwaysOnTop === false, JSON.stringify(seed.settings))
  check('Seed script opens in the editor', (await app.cdp.eval(`document.getElementById('script-title').value`)) === seedScript.title && (await app.cdp.eval(`document.getElementById('script-body').value`)) === seedScript.body)
  check('Prompter font stack starts with Nirmala UI', /^"?Nirmala UI"?,\s*"?Segoe UI"?/.test(await app.cdp.eval(`getComputedStyle(document.getElementById('prompter-text')).fontFamily`)))

  return { app }
}

async function editorAndPrompterChecks(app, userDataDir) {
  section('New script and autosave')
  await click(app, 'btn-new-script')
  await waitFor(async () => (await countItems(app)) === 2, { label: 'new script in list' })
  const created = await app.cdp.eval(`({ title: document.getElementById('script-title').value, focused: document.activeElement.id, firstItem: document.querySelector('#script-list .script-item__title').textContent })`)
  check('New script is titled "Untitled" and its title field is focused', created.title === 'Untitled' && created.focused === 'script-title' && created.firstItem === 'Untitled', JSON.stringify(created))

  const createdStore = readStore(userDataDir)
  const newScript = createdStore.scripts.find((script) => script.title === 'Untitled')
  check('New script starts empty and is saved', Boolean(newScript) && newScript.body === '' && createdStore.scripts.length === 2)

  // Type the title with real text input, then the body.
  await app.cdp.send('Input.insertText', { text: TITLE })
  await app.cdp.eval(`(() => { const el = document.getElementById('script-body'); el.focus(); return document.activeElement === el })()`)
  await app.cdp.send('Input.insertText', { text: LONG_BODY })

  const typed = await app.cdp.eval(`(() => { const body = document.getElementById('script-body'); return { title: document.getElementById('script-title').value, body: body.value, status: document.getElementById('save-status').textContent, previewRemoved: document.getElementById('preview-text') === null && document.querySelector('.editor__preview') === null && document.querySelector('.preview-text') === null, textareaWidth: body.getBoundingClientRect().width, editorWidth: document.querySelector('.editor__body').getBoundingClientRect().width } })()`)
  check('Typed title and body arrive in the editor', typed.title === TITLE && typed.body === LONG_BODY, `titleLen=${typed.title.length} bodyLen=${typed.body.length}`)
  check('Editor has no preview area and the textarea fills the editor', typed.previewRemoved && Math.abs(typed.textareaWidth - typed.editorWidth) < 2, JSON.stringify({ previewRemoved: typed.previewRemoved, textareaWidth: typed.textareaWidth, editorWidth: typed.editorWidth }))
  const beforeSave = readStore(userDataDir).scripts.find((script) => script.id === newScript.id)
  check('Autosave waits for the 500 ms debounce', typed.status === 'Saving…' && beforeSave.title === 'Untitled' && beforeSave.body === '', `status=${typed.status}`)

  await sleep(800)
  const afterTyped = await app.cdp.eval(`({ status: document.getElementById('save-status').textContent, firstItem: document.querySelector('#script-list .script-item__title').textContent })`)
  const saved = readStore(userDataDir).scripts.find((script) => script.id === newScript.id)
  check('Saved indicator appears after autosave', afterTyped.status === 'Saved', `status=${afterTyped.status}`)
  check('Script title and body are written to disk', saved.title === TITLE && saved.body === LONG_BODY && saved.updatedAt >= newScript.updatedAt, `updatedAt ${newScript.updatedAt} -> ${saved.updatedAt}`)
  check('Sidebar shows the new title and newest-first order', afterTyped.firstItem === TITLE)

  section('Prompter scrolling')
  await click(app, 'btn-start-prompter')
  await waitFor(async () => (await isHidden(app, 'prompter-view')) === false, { label: 'prompter view' })
  await sleep(150)

  const layout = await app.cdp.eval(`(() => {
    const stage = document.getElementById('stage')
    const text = document.getElementById('prompter-text')
    const stageRect = stage.getBoundingClientRect()
    const textRect = text.getBoundingClientRect()
    const topPad = document.getElementById('stage-pad-top').getBoundingClientRect()
    const bottomPad = document.getElementById('stage-pad-bottom').getBoundingClientRect()
    return {
      scrollTop: stage.scrollTop, scrollHeight: stage.scrollHeight, clientHeight: stage.clientHeight,
      topPad: topPad.height, bottomPad: bottomPad.height, textHeight: textRect.height,
      textCenterOffset: Math.abs((textRect.left + textRect.width / 2) - (stageRect.left + stageRect.width / 2)),
      textWidthRatio: textRect.width / stageRect.width
    }
  })()`)
  check('Text starts at the bottom (top padding equals stage height)', layout.scrollTop === 0 && Math.abs(layout.topPad - layout.clientHeight) < 1 && Math.abs(layout.bottomPad - layout.clientHeight) < 1, JSON.stringify(layout))
  check('Last line can reach the top (scroll range = text + stage height)', Math.abs((layout.scrollHeight - layout.clientHeight) - (layout.textHeight + layout.clientHeight)) < 2)
  check('Text column is centered', layout.textCenterOffset < 1.5, `offset=${layout.textCenterOffset.toFixed(2)}`)
  check('Play button starts as "Play"', (await playLabel(app)) === 'Play')

  const uiKeys = await app.cdp.eval(`(() => {
    const allowed = {
      'btn-new-script': 'Ctrl+N',
      'btn-start-prompter': 'F5',
      'prompter-back': 'Esc',
      'prompter-play': 'Space',
      'speed-down': '↓',
      'speed-up': '↑',
      'font-down': '-',
      'font-up': '+',
      'width-down': '[',
      'width-up': ']',
      'prompter-focus': 'F11'
    }
    const buttons = Array.from(document.querySelectorAll('button'))
    const keyed = buttons.filter((b) => b.dataset.key)
    const nameOf = (b) => b.id || b.dataset.action
    const unknown = keyed.filter((b) => allowed[nameOf(b)] !== b.dataset.key).map((b) => nameOf(b) || b.textContent.trim())
    const missing = Object.keys(allowed).filter((name) => {
      const el = document.getElementById(name) || document.querySelector('[data-action="' + name + '"]')
      return !el || el.dataset.key !== allowed[name]
    })
    const switchKey = document.querySelector('.switch')?.dataset.key
    const afterContent = getComputedStyle(document.getElementById('btn-new-script'), '::after').content
    const visibleKey = document.querySelector('.switch__key') !== null
    const dividers = document.querySelectorAll('#prompter-toolbar > .toolbar__divider').length
    const groups = Array.from(document.querySelectorAll('#prompter-toolbar .control')).map((c) => c.querySelector('.control__label').textContent)
    return { keyed: keyed.length, unknown, missing, switchKey, afterContent, visibleKey, dividers, groups }
  })()`)
  check('Shortcut keys are set only on the listed controls', uiKeys.missing.length === 0 && uiKeys.unknown.length === 0 && uiKeys.keyed === 11 && uiKeys.switchKey === 'Ctrl+T', JSON.stringify({ keyed: uiKeys.keyed, unknown: uiKeys.unknown, missing: uiKeys.missing, switchKey: uiKeys.switchKey }))
  check('Shortcut keys are not drawn on the buttons', uiKeys.afterContent === 'none' && uiKeys.visibleKey === false, `after=${uiKeys.afterContent} switchKeyVisible=${uiKeys.visibleKey}`)
  check('Toolbar dividers separate Speed, Font and Width', uiKeys.dividers === 3 && uiKeys.groups.join(',') === 'Speed,Font,Width', JSON.stringify({ dividers: uiKeys.dividers, groups: uiKeys.groups }))

  // Shortcut key tooltip: hidden at first, shown 200 ms after hover, hidden on leave.
  const focusRect = await app.cdp.eval(`(() => { const r = document.getElementById('prompter-focus').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
  const stageRect = await app.cdp.eval(`(() => { const r = document.getElementById('stage').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
  const tipHiddenBefore = await app.cdp.eval(`document.getElementById('shortcut-tooltip').hidden`)
  await app.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: focusRect.x, y: focusRect.y })
  await sleep(80)
  const tipEarlyHidden = await app.cdp.eval(`document.getElementById('shortcut-tooltip').hidden`)
  await waitFor(async () => (await app.cdp.eval(`document.getElementById('shortcut-tooltip').hidden`)) === false, { timeout: 900, interval: 40, label: 'shortcut tooltip shown' })
  const tipShown = await app.cdp.eval(`(() => { const t = document.getElementById('shortcut-tooltip'); return { text: t.textContent, hidden: t.hidden, shown: getComputedStyle(t).display !== 'none' } })()`)
  check('Shortcut tooltip does not show before 200 ms', tipHiddenBefore === true && tipEarlyHidden === true, `before=${tipHiddenBefore} at80ms=${tipEarlyHidden}`)
  check('Shortcut tooltip shows the key after the hover delay', tipShown.hidden === false && tipShown.shown === true && tipShown.text === 'F11', JSON.stringify(tipShown))
  await app.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: stageRect.x, y: stageRect.y })
  await sleep(80)
  check('Shortcut tooltip hides when the mouse leaves the control', (await app.cdp.eval(`document.getElementById('shortcut-tooltip').hidden`)) === true)

  // Drag the window from the stage with the mouse. Two drags in a row make a
  // growing window easy to see.
  if (app.main) {
    const stateBefore = await mainCall(app, `return { bounds: win.getBounds(), content: win.getContentSize() }`)
    const dragStage = (startX, startY, stepX, stepY, steps) =>
      app.cdp.eval(`(() => {
        const stage = document.getElementById('stage')
        const fire = (target, type, x, y, buttons) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'mouse', isPrimary: true, button: 0, buttons, screenX: x, screenY: y, clientX: 300, clientY: 300 }))
        // A click without movement must not move the window.
        fire(stage, 'pointerdown', ${startX}, ${startY}, 1)
        fire(window, 'pointerup', ${startX}, ${startY}, 0)
        // A drag moves the window by the mouse distance.
        fire(stage, 'pointerdown', ${startX}, ${startY}, 1)
        for (let i = 1; i <= ${steps}; i++) fire(window, 'pointermove', ${startX} + i * ${stepX}, ${startY} + i * ${stepY}, 1)
        fire(window, 'pointerup', ${startX + steps * stepX}, ${startY + steps * stepY}, 0)
        return true
      })()`)
    await dragStage(500, 400, 6, 7, 10)
    await sleep(200)
    const stateAfterOne = await mainCall(app, `return { bounds: win.getBounds(), content: win.getContentSize() }`)
    // Three more drags (back, forward, back) return the window to its start.
    await dragStage(520, 420, -6, -7, 10)
    await sleep(150)
    await dragStage(500, 400, 6, 7, 10)
    await sleep(150)
    await dragStage(520, 420, -6, -7, 10)
    await sleep(200)
    const stateAfter = await mainCall(app, `return { bounds: win.getBounds(), content: win.getContentSize() }`)
    check('Prompter stage drags the window with the mouse', Math.abs(stateAfterOne.bounds.x - stateBefore.bounds.x - 60) <= 1 && Math.abs(stateAfterOne.bounds.y - stateBefore.bounds.y - 70) <= 1 && Math.abs(stateAfter.bounds.x - stateBefore.bounds.x) <= 1 && Math.abs(stateAfter.bounds.y - stateBefore.bounds.y) <= 1, `before=${stateBefore.bounds.x},${stateBefore.bounds.y} after=${stateAfter.bounds.x},${stateAfter.bounds.y}`)
    check('Dragging the window does not grow it', Math.abs(stateAfter.bounds.width - stateBefore.bounds.width) <= 1 && Math.abs(stateAfter.bounds.height - stateBefore.bounds.height) <= 1, `bounds ${stateBefore.bounds.width}x${stateBefore.bounds.height} -> ${stateAfter.bounds.width}x${stateAfter.bounds.height} after 4 drags (40 moves)`)
    const playAfterDrag = await playLabel(app)
    check('Dragging the stage does not start the prompter', playAfterDrag === 'Play' && (await scrollTop(app)) === 0, `label=${playAfterDrag}`)
    await mainCall(app, `win.setBounds(${JSON.stringify(stateBefore.bounds)}); return true`)
    await sleep(150)
  }

  // One wheel listener on the stage, registered as passive.
  try {
    const stageObject = await app.cdp.send('Runtime.evaluate', { expression: `document.getElementById('stage')` })
    const listenerInfo = await app.cdp.send('DOMDebugger.getEventListeners', { objectId: stageObject.result.objectId })
    const wheelListeners = listenerInfo.listeners.filter((listener) => listener.type === 'wheel')
    check('Stage has exactly one wheel listener and it is passive', wheelListeners.length === 1 && wheelListeners[0].passive === true, `count=${wheelListeners.length} passive=${wheelListeners[0]?.passive}`)
  } catch (error) {
    console.log(`note: could not list wheel listeners (${error.message})`)
  }

  await click(app, 'prompter-play')
  await sleep(900)
  check('Play switches the button to "Pause"', (await playLabel(app)) === 'Pause')
  const at80 = await measureScrollSpeed(app, 1200)
  check('Default speed is 80 px/s (measured)', Math.abs(at80.pxPerSecond - 80) <= 80 * 0.08, `${at80.pxPerSecond.toFixed(1)} px/s`)

  await pressKey(app, 'ArrowUp')
  await pressKey(app, 'ArrowUp')
  const speedAfterUp = await speedLabel(app)
  const savedSpeed = readStore(userDataDir).settings.speed
  check('Arrow Up raises the speed by 10 px/s per press', speedAfterUp === '100 px/s' && savedSpeed === 100, `label=${speedAfterUp} stored=${savedSpeed}`)
  const at100 = await measureScrollSpeed(app, 1200)
  check('Measured speed follows the new setting (100 px/s)', Math.abs(at100.pxPerSecond - 100) <= 100 * 0.08, `${at100.pxPerSecond.toFixed(1)} px/s`)
  await pressKey(app, 'ArrowDown')
  await pressKey(app, 'ArrowDown')
  check('Arrow Down lowers the speed', (await speedLabel(app)) === '80 px/s')

  // Wheel: pauses at once, native scroll moves the text, resumes from the new position.
  // Start far enough from the top so the wheel can move the text up.
  await click(app, 'prompter-reset')
  await setSpeedByClicks(app, 400)
  await click(app, 'prompter-play')
  await waitFor(async () => (await scrollTop(app)) >= 700, { timeout: 12000, label: 'scroll past 700 px' })
  await setSpeedByClicks(app, 80)
  await sleep(150)

  const point = JSON.parse(await app.cdp.eval(`(() => { const r = document.getElementById('stage').getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }) })()`))
  const wheel = (deltaY) => app.cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: point.x, y: point.y, deltaX: 0, deltaY, pointerType: 'mouse' })
  const beforeWheel = await scrollTop(app)
  const wheelAt = performance.now()
  await wheel(-240)

  await sleep(Math.max(0, wheelAt + 120 - performance.now()))
  const pausedA = await scrollTop(app)
  await sleep(Math.max(0, wheelAt + 280 - performance.now()))
  const pausedB = await scrollTop(app)
  const movedByWheel = beforeWheel - pausedB
  check('Wheel scrolls the text by hand', movedByWheel > 100, `before=${beforeWheel.toFixed(1)} after=${pausedB.toFixed(1)}`)
  check('Auto-scroll pauses right after the wheel', Math.abs(pausedB - pausedA) < 0.6, `t+120ms=${pausedA.toFixed(1)} t+280ms=${pausedB.toFixed(1)}`)
  const labelWhilePaused = await playLabel(app)

  await sleep(Math.max(0, wheelAt + 950 - performance.now()))
  const resumed = await scrollTop(app)
  const resumeMs = 950 - 400
  const resumeDelta = resumed - pausedB
  check('Button still shows "Pause" while the wheel pause is active', labelWhilePaused === 'Pause')
  check('Auto-scroll resumes about 0.4 s after the last wheel input', resumeDelta > 80 * (resumeMs / 1000) * 0.3, `moved ${resumeDelta.toFixed(1)} px in ~${resumeMs} ms`)
  check('Resume continues from the current position (no jump back)', resumeDelta < 80 * (resumeMs / 1000) + 30 && resumed < beforeWheel - 50, `beforeWheel=${beforeWheel.toFixed(1)} resumed=${resumed.toFixed(1)} pausePos=${pausedB.toFixed(1)}`)

  // Wheel all the way to the top: auto-scroll must stop and offer "Replay".
  await wheel(-6000)
  await waitFor(async () => (await scrollTop(app)) <= 0.6, { timeout: 3000, label: 'wheeled to the top' })
  await waitFor(async () => (await playLabel(app)) === 'Replay', { timeout: 4000, label: 'Replay after wheel to top' })
  await sleep(450)
  const topEnd = await app.cdp.eval(`({ top: document.getElementById('stage').scrollTop, label: document.getElementById('prompter-play').textContent })`)
  check('Wheel to the top stops auto-scroll there and shows "Replay"', topEnd.top <= 0.6 && topEnd.label === 'Replay', JSON.stringify(topEnd))

  // Reset and end-of-text behaviour.
  await click(app, 'prompter-reset')
  await setSpeedByClicks(app, 400)
  await sleep(50)
  await click(app, 'prompter-reset')
  await sleep(80)
  const afterReset = await app.cdp.eval(`({ top: document.getElementById('stage').scrollTop, label: document.getElementById('prompter-play').textContent })`)
  check('Reset returns to the start and pauses', afterReset.top === 0 && afterReset.label === 'Play', JSON.stringify(afterReset))

  await click(app, 'prompter-play')
  await waitFor(async () => (await playLabel(app)) === 'Replay', { timeout: 20000, label: 'Replay at the end' })
  const endState = await app.cdp.eval(`(() => { const stage = document.getElementById('stage'); return { top: stage.scrollTop, max: stage.scrollHeight - stage.clientHeight, label: document.getElementById('prompter-play').textContent } })()`)
  check('Auto-scroll stops at the end and shows "Replay"', endState.label === 'Replay' && Math.abs(endState.top - endState.max) < 0.6, JSON.stringify(endState))

  await click(app, 'prompter-play')
  await sleep(150)
  const replayState = await app.cdp.eval(`({ top: document.getElementById('stage').scrollTop, label: document.getElementById('prompter-play').textContent })`)
  check('Replay restarts from the top', replayState.label === 'Pause' && replayState.top > 0 && replayState.top < 150, JSON.stringify(replayState))

  await click(app, 'prompter-reset')
  await setSpeedByClicks(app, 80)
  await click(app, 'prompter-reset')
  await sleep(80)

  section('Font size, column width and keyboard speed in the prompter')
  await app.cdp.eval(`(document.querySelector('[data-action="font-down"]').click(), true)`)
  await app.cdp.eval(`(document.querySelector('[data-action="width-down"]').click(), true)`)
  await sleep(120)
  const styleChange = await app.cdp.eval(`(() => {
    const root = document.documentElement.style
    const stage = document.getElementById('stage').getBoundingClientRect()
    const textRect = document.getElementById('prompter-text').getBoundingClientRect()
    return { font: document.getElementById('font-value').textContent, width: document.getElementById('width-value').textContent, cssFont: root.getPropertyValue('--prompter-font-size').trim(), cssWidth: root.getPropertyValue('--prompter-column-width').trim(), ratio: textRect.width / stage.width, pads: document.getElementById('stage-pad-top').getBoundingClientRect().height, clientHeight: document.getElementById('stage').clientHeight }
  })()`)
  check('Font and width controls change the prompter and are saved', styleChange.font === '68 px' && styleChange.width === '75%' && styleChange.cssFont === '68px' && styleChange.cssWidth === '75%' && Math.abs(styleChange.ratio - 0.75) < 0.01, JSON.stringify(styleChange))
  const changedSettings = readStore(userDataDir).settings
  check('Font and width are stored', changedSettings.fontSize === 68 && changedSettings.columnWidth === 75, JSON.stringify(changedSettings))
  await app.cdp.eval(`(document.querySelector('[data-action="font-up"]').click(), true)`)
  await app.cdp.eval(`(document.querySelector('[data-action="width-up"]').click(), true)`)

  // Keyboard shortcuts shown on the toolbar buttons.
  await pressKeySpec(app, { key: '-', code: 'Minus', vk: 189 })
  const fontAfterMinus = await app.cdp.eval(`document.getElementById('font-value').textContent`)
  await pressKeySpec(app, { key: '[', code: 'BracketLeft', vk: 219 })
  const widthAfterBracket = await app.cdp.eval(`document.getElementById('width-value').textContent`)
  check('"-" makes the font smaller and "[" makes the column narrower', fontAfterMinus === '68 px' && widthAfterBracket === '75%', `font=${fontAfterMinus} width=${widthAfterBracket}`)
  await pressKeySpec(app, { key: '+', code: 'Equal', vk: 187 })
  await pressKeySpec(app, { key: ']', code: 'BracketRight', vk: 221 })
  const fontAfterPlus = await app.cdp.eval(`document.getElementById('font-value').textContent`)
  const widthAfterClose = await app.cdp.eval(`document.getElementById('width-value').textContent`)
  check('"+" makes the font larger and "]" makes the column wider', fontAfterPlus === '72 px' && widthAfterClose === '80%', `font=${fontAfterPlus} width=${widthAfterClose}`)
  await click(app, 'prompter-play')
  await sleep(300)
  await pressKeySpec(app, { key: 'r', code: 'KeyR', vk: 82 })
  await sleep(120)
  const afterR = await app.cdp.eval(`({ top: document.getElementById('stage').scrollTop, label: document.getElementById('prompter-play').textContent })`)
  check('"R" resets the prompter to the start and pauses', afterR.top === 0 && afterR.label === 'Play', JSON.stringify(afterR))

  return { app }
}

async function focusModeChecks(app, userDataDir) {
  section('Focus mode from the prompter (paused at start)')
  const pre = await app.cdp.eval(`({ top: document.getElementById('stage').scrollTop, label: document.getElementById('prompter-play').textContent })`)
  check('Before F11: prompter paused at the start', pre.top === 0 && pre.label === 'Play', JSON.stringify(pre))

  await pressKey(app, 'F11')
  await sleep(250)
  const entered = await app.cdp.eval(`(() => {
    const style = (id) => getComputedStyle(document.getElementById(id)).display
    const hint = document.getElementById('focus-hint')
    const hintRect = hint.getBoundingClientRect()
    const hintStyle = getComputedStyle(hint)
    const stage = document.getElementById('stage').getBoundingClientRect()
    return {
      focus: document.body.classList.contains('focus-mode'),
      titlebar: style('titlebar'), sidebar: style('sidebar'), toolbar: style('prompter-toolbar'),
      editor: style('editor-view'), prompter: style('prompter-view'),
      label: document.getElementById('prompter-play').textContent,
      stageHeight: stage.height, innerHeight: window.innerHeight,
      hintText: hint.textContent
    }
  })()`)
  check('F11 enters focus mode', entered.focus === true)
  check('Focus mode hides title bar, script list, toolbar and editor', entered.titlebar === 'none' && entered.sidebar === 'none' && entered.toolbar === 'none' && entered.editor === 'none' && entered.prompter === 'flex', JSON.stringify({ titlebar: entered.titlebar, sidebar: entered.sidebar, toolbar: entered.toolbar, editor: entered.editor, prompter: entered.prompter }))
  check('Prompter fills the window in focus mode', Math.abs(entered.stageHeight - entered.innerHeight) < 1, `stage=${entered.stageHeight} window=${entered.innerHeight}`)
  check('Focus mode starts auto-scroll when paused at the start', entered.label === 'Pause')
  check('Hint text is "Esc to exit focus mode"', entered.hintText === 'Esc to exit focus mode')

  await waitFor(() => app.cdp.eval(`(() => { const h = document.getElementById('focus-hint'); return h.classList.contains('is-visible') && getComputedStyle(h).opacity === '1' })()`), { timeout: 1500, label: 'focus hint visible' })
  const hintStyle = await app.cdp.eval(`(() => { const h = document.getElementById('focus-hint'); const r = h.getBoundingClientRect(); const s = getComputedStyle(h); return { opacity: s.opacity, fontSize: s.fontSize, color: s.color, centerOffset: Math.abs((r.left + r.width / 2) - window.innerWidth / 2), top: r.top } })()`)
  check('Hint is small, faint and centered at the top', hintStyle.opacity === '1' && parseFloat(hintStyle.fontSize) <= 12 && hintStyle.top < 30 && hintStyle.centerOffset < 2 && /rgba\(255, 255, 255, 0\.\d+\)/.test(hintStyle.color), JSON.stringify(hintStyle))

  const focusScrollA = await scrollTop(app)
  await sleep(400)
  const focusScrollB = await scrollTop(app)
  check('Text scrolls in focus mode', focusScrollB - focusScrollA > 10, `moved ${(focusScrollB - focusScrollA).toFixed(1)} px in 400 ms`)

  // Cursor hiding (about 1.6 s after F11 without mouse movement).
  await waitFor(async () => await hasClass(app, 'body', 'cursor-hidden'), { timeout: 3500, interval: 100, label: 'cursor hidden' })
  const cursorNone = await app.cdp.eval(`getComputedStyle(document.getElementById('stage')).cursor`)
  check('Mouse cursor hides after 1.5 s without movement', cursorNone === 'none', `cursor=${cursorNone}`)
  await app.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 300, y: 300 })
  await sleep(80)
  check('Mouse movement shows the cursor again', (await hasClass(app, 'body', 'cursor-hidden')) === false)

  // Hint fades out.
  let hintAfter = null
  try {
    await waitFor(async () => {
      hintAfter = await app.cdp.eval(`(() => { const h = document.getElementById('focus-hint'); return { visible: h.classList.contains('is-visible'), opacity: getComputedStyle(h).opacity } })()`)
      return hintAfter.visible === false && parseFloat(hintAfter.opacity) <= 0.02
    }, { timeout: 4000, label: 'hint fade' })
  } catch {
    // Reported by the check below.
  }
  check('Hint fades out', Boolean(hintAfter) && hintAfter.visible === false && parseFloat(hintAfter.opacity) <= 0.02, JSON.stringify(hintAfter))

  // Shortcuts in focus mode.
  await pressKey(app, 'Space')
  await sleep(120)
  const pausedLabel = await playLabel(app)
  const stopA = await scrollTop(app)
  await sleep(350)
  const stopB = await scrollTop(app)
  check('Space pauses in focus mode', pausedLabel === 'Play' && Math.abs(stopB - stopA) < 0.6, `label=${pausedLabel} delta=${(stopB - stopA).toFixed(2)}`)

  await pressKey(app, 'ArrowDown')
  await pressKey(app, 'ArrowUp')
  await pressKey(app, 'ArrowUp')
  check('Arrow keys change speed in focus mode', (await speedLabel(app)) === '90 px/s', await speedLabel(app))
  await pressKey(app, 'ArrowDown')
  check('Speed returns to 80 px/s', (await speedLabel(app)) === '80 px/s')

  await pressKey(app, 'Space')
  await sleep(250)
  check('Space resumes in focus mode', (await playLabel(app)) === 'Pause')

  await pressKey(app, 'Escape')
  await sleep(150)
  const exited = await app.cdp.eval(`(() => {
    const style = (id) => getComputedStyle(document.getElementById(id)).display
    return {
      focus: document.body.classList.contains('focus-mode'), cursorHidden: document.body.classList.contains('cursor-hidden'),
      titlebar: style('titlebar'), toolbar: style('prompter-toolbar'), sidebar: style('sidebar'),
      prompter: style('prompter-view'), editorHidden: document.getElementById('editor-view').hidden,
      top: document.getElementById('stage').scrollTop, label: document.getElementById('prompter-play').textContent,
      hintVisible: document.getElementById('focus-hint').classList.contains('is-visible')
    }
  })()`)
  check('Esc leaves focus mode and restores the chrome', exited.focus === false && exited.cursorHidden === false && exited.titlebar !== 'none' && exited.toolbar !== 'none' && exited.sidebar !== 'none' && exited.hintVisible === false, JSON.stringify(exited))
  check('Esc restores the pre-focus view and scroll state', exited.prompter === 'flex' && exited.editorHidden === true && exited.top <= 0.6 && exited.label === 'Play', JSON.stringify({ top: exited.top, label: exited.label }))

  section('Focus mode from the prompter while playing mid-text')
  await click(app, 'prompter-play')
  await waitFor(async () => (await scrollTop(app)) >= 250, { label: 'scroll past 250 px' })
  const beforeFocus = await scrollTop(app)
  await pressKey(app, 'F11')
  await sleep(350)
  const midFocus = await app.cdp.eval(`({ focus: document.body.classList.contains('focus-mode'), label: document.getElementById('prompter-play').textContent })`)
  check('Focus mode keeps playing when entered while playing', midFocus.focus && midFocus.label === 'Pause', JSON.stringify(midFocus))
  await pressKey(app, 'Escape')
  await sleep(150)
  const restored = await app.cdp.eval(`({ focus: document.body.classList.contains('focus-mode'), label: document.getElementById('prompter-play').textContent, top: document.getElementById('stage').scrollTop, prompter: getComputedStyle(document.getElementById('prompter-view')).display })`)
  check('Exiting focus mode restores the prompter scroll position instead of resetting', restored.focus === false && restored.label === 'Pause' && restored.top >= beforeFocus - 2 && restored.top <= beforeFocus + 120, `before=${beforeFocus.toFixed(1)} after=${restored.top.toFixed(1)}`)
  await pressKey(app, 'Space')
  await sleep(100)
  check('Space pauses again after leaving focus mode', (await playLabel(app)) === 'Play')
  await click(app, 'prompter-reset')

  section('Focus mode from the editor')
  await pressKey(app, 'Escape')
  await sleep(150)
  check('Esc in the prompter returns to the editor', (await isHidden(app, 'editor-view')) === false && (await isHidden(app, 'prompter-view')) === true)
  const editorBody = await app.cdp.eval(`document.getElementById('script-body').value`)
  await pressKey(app, 'F11')
  await sleep(350)
  const fromEditor = await app.cdp.eval(`({ focus: document.body.classList.contains('focus-mode'), prompterHidden: document.getElementById('prompter-view').hidden, editorHidden: document.getElementById('editor-view').hidden, text: document.getElementById('prompter-text').textContent, label: document.getElementById('prompter-play').textContent, titlebar: getComputedStyle(document.getElementById('titlebar')).display })`)
  check('F11 in the editor opens focus mode with the selected script', fromEditor.focus && fromEditor.prompterHidden === false && fromEditor.editorHidden === true && fromEditor.text === editorBody && fromEditor.label === 'Pause' && fromEditor.titlebar === 'none', JSON.stringify({ focus: fromEditor.focus, label: fromEditor.label, titlebar: fromEditor.titlebar }))
  await pressKey(app, 'Escape')
  await sleep(150)
  const backToEditor = await app.cdp.eval(`({ focus: document.body.classList.contains('focus-mode'), prompterHidden: document.getElementById('prompter-view').hidden, editorHidden: document.getElementById('editor-view').hidden, titlebar: getComputedStyle(document.getElementById('titlebar')).display, value: document.getElementById('script-body').value })`)
  check('Esc returns to the editor with its content intact', backToEditor.focus === false && backToEditor.prompterHidden === true && backToEditor.editorHidden === false && backToEditor.titlebar !== 'none' && backToEditor.value === editorBody, JSON.stringify({ focus: backToEditor.focus, prompterHidden: backToEditor.prompterHidden, editorHidden: backToEditor.editorHidden }))
}

async function alwaysOnTopChecks(app, userDataDir) {
  section('Always on top')
  if (!app.main) {
    console.log('SKIP  main-process inspector is not available; only the renderer side is checked')
  }

  const enabledByApi = await app.cdp.eval(`window.api.alwaysOnTop.set(true)`)
  await sleep(120)
  const uiAfterEnable = await app.cdp.eval(`({ checked: document.getElementById('aot-toggle').checked, get: null })`)
  uiAfterEnable.get = await app.cdp.eval(`window.api.alwaysOnTop.get()`)
  check('API turns always-on-top on and reports it', enabledByApi === true && uiAfterEnable.get === true, JSON.stringify({ enabledByApi, get: uiAfterEnable.get }))
  check('Title bar switch reflects the on state', uiAfterEnable.checked === true)
  check('Always-on-top is saved', readStore(userDataDir).settings.alwaysOnTop === true)

  if (app.main) {
    const mainOn = await mainCall(app, `return { flag: win.isAlwaysOnTop(), menuChecked: electron.Menu.getApplicationMenu().items.find((item) => item.label === '&View').submenu.items.find((item) => item.label === 'Always on Top').checked }`)
    check('Window is always on top and the View menu is checked', mainOn.flag === true && mainOn.menuChecked === true, JSON.stringify(mainOn))

    const reapplied = await mainCall(app, `win.setAlwaysOnTop(false); win.emit('blur'); const afterBlur = win.isAlwaysOnTop(); win.setAlwaysOnTop(false); win.emit('focus'); const afterFocus = win.isAlwaysOnTop(); win.setAlwaysOnTop(false); win.emit('show'); const afterShow = win.isAlwaysOnTop(); win.setAlwaysOnTop(false); win.emit('restore'); const afterRestore = win.isAlwaysOnTop(); win.setAlwaysOnTop(true, 'screen-saver'); return { afterBlur, afterFocus, afterShow, afterRestore }`)
    check('Always-on-top is applied again on blur, focus, show and restore', reapplied.afterBlur && reapplied.afterFocus && reapplied.afterShow && reapplied.afterRestore, JSON.stringify(reapplied))

    // Toggle through the View menu checkbox.
    await mainCall(app, `const item = electron.Menu.getApplicationMenu().items.find((entry) => entry.label === '&View').submenu.items.find((entry) => entry.label === 'Always on Top'); item.click(); return true`)
    await sleep(150)
    const afterMenuOff = await app.cdp.eval(`({ checked: document.getElementById('aot-toggle').checked, get: null })`)
    afterMenuOff.get = await app.cdp.eval(`window.api.alwaysOnTop.get()`)
    const storeOff = readStore(userDataDir).settings.alwaysOnTop
    check('View > Always on Top turns it off for window, menu, switch and store', afterMenuOff.checked === false && afterMenuOff.get === false && storeOff === false, JSON.stringify({ checked: afterMenuOff.checked, get: afterMenuOff.get, stored: storeOff }))

    await mainCall(app, `const item = electron.Menu.getApplicationMenu().items.find((entry) => entry.label === '&View').submenu.items.find((entry) => entry.label === 'Always on Top'); item.click(); return true`)
    await sleep(150)
    const afterMenuOn = await app.cdp.eval(`({ checked: document.getElementById('aot-toggle').checked })`)
    afterMenuOn.get = await app.cdp.eval(`window.api.alwaysOnTop.get()`)
    const menuState = await mainCall(app, `return { flag: win.isAlwaysOnTop(), checked: electron.Menu.getApplicationMenu().items.find((entry) => entry.label === '&View').submenu.items.find((entry) => entry.label === 'Always on Top').checked }`)
    check('View > Always on Top turns it on for window, menu and switch', afterMenuOn.checked === true && afterMenuOn.get === true && menuState.flag === true && menuState.checked === true && readStore(userDataDir).settings.alwaysOnTop === true, JSON.stringify({ ...afterMenuOn, ...menuState }))
  }

  // Title bar switch, real click on the checkbox.
  await app.cdp.eval(`(document.getElementById('aot-toggle').click(), true)`)
  await sleep(150)
  const afterSwitchOff = await app.cdp.eval(`window.api.alwaysOnTop.get()`)
  check('Title bar switch turns always-on-top off', afterSwitchOff === false && readStore(userDataDir).settings.alwaysOnTop === false, `get=${afterSwitchOff}`)
  await app.cdp.eval(`(document.getElementById('aot-toggle').click(), true)`)
  await sleep(150)
  const afterSwitchOn = await app.cdp.eval(`window.api.alwaysOnTop.get()`)
  check('Title bar switch turns always-on-top on', afterSwitchOn === true && readStore(userDataDir).settings.alwaysOnTop === true, `get=${afterSwitchOn}`)
  await app.cdp.eval(`(document.getElementById('aot-toggle').click(), true)`)
  await sleep(150)
  check('Always-on-top is off again for the remaining checks', (await app.cdp.eval(`window.api.alwaysOnTop.get()`)) === false)

  // Ctrl+T shortcut toggles always-on-top.
  await pressKeySpec(app, { key: 't', code: 'KeyT', vk: 84, modifiers: 2 })
  await sleep(150)
  const afterCtrlTOn = await app.cdp.eval(`({ checked: document.getElementById('aot-toggle').checked, get: null })`)
  afterCtrlTOn.get = await app.cdp.eval(`window.api.alwaysOnTop.get()`)
  await pressKeySpec(app, { key: 't', code: 'KeyT', vk: 84, modifiers: 2 })
  await sleep(150)
  const afterCtrlTOff = await app.cdp.eval(`window.api.alwaysOnTop.get()`)
  check('Ctrl+T toggles always-on-top', afterCtrlTOn.checked === true && afterCtrlTOn.get === true && afterCtrlTOff === false, JSON.stringify({ on: afterCtrlTOn, off: afterCtrlTOff }))
}

async function deleteAndWindowChecks(app, userDataDir) {
  section('Delete with confirmation')
  const dialogState = () => app.cdp.eval(`(() => { const dialog = document.getElementById('confirm-dialog'); return { open: !dialog.hidden && getComputedStyle(dialog).display !== 'none', title: document.getElementById('confirm-title').textContent, message: document.getElementById('confirm-message').textContent, focused: document.activeElement.id } })()`)

  await click(app, 'btn-new-script')
  await waitFor(async () => (await countItems(app)) === 3, { label: 'third script' })
  await app.cdp.send('Input.insertText', { text: 'Delete me' })
  await sleep(750)
  check('Temporary script is saved before delete', readStore(userDataDir).scripts.some((script) => script.title === 'Delete me') && (await text(app, 'save-status')) === 'Saved')

  await click(app, 'btn-delete-script')
  await waitFor(async () => (await dialogState()).open, { label: 'confirmation dialog' })
  const dialog = await dialogState()
  check('Delete asks for confirmation first', dialog.title === 'Delete script?' && /Delete me/.test(dialog.message) && dialog.focused === 'confirm-cancel', JSON.stringify(dialog))
  await click(app, 'confirm-cancel')
  await sleep(150)
  check('Cancel closes the dialog and keeps the script', (await dialogState()).open === false && (await countItems(app)) === 3 && readStore(userDataDir).scripts.length === 3)

  await click(app, 'btn-delete-script')
  await waitFor(async () => (await dialogState()).open, { label: 'second confirmation dialog' })
  await click(app, 'confirm-delete')
  await waitFor(async () => (await countItems(app)) === 2, { label: 'script removed from list' })
  check('Confirmation dialog closes after deleting', (await dialogState()).open === false)
  const afterDelete = readStore(userDataDir)
  check('Confirming the delete removes the script from list and store', afterDelete.scripts.length === 2 && !afterDelete.scripts.some((script) => script.title === 'Delete me'), afterDelete.scripts.map((script) => script.title).join(' | '))
  check('Another script is opened after the delete', (await app.cdp.eval(`document.getElementById('script-title').value`)) === TITLE && (await isHidden(app, 'editor-view')) === false)

  section('Window controls and saved bounds')
  await click(app, 'btn-maximize')
  const maximizeStart = performance.now()
  let maximizedByMain = false
  if (app.main) {
    try {
      await waitFor(async () => (await mainCall(app, `return win.isMaximized()`)) === true, { timeout: 3000, interval: 100, label: 'window maximized' })
      maximizedByMain = true
    } catch {
      // Reported by the checks below.
    }
  }
  await sleep(250)
  const maximizeMs = Math.round(performance.now() - maximizeStart)
  const maximized = await app.cdp.eval(`document.body.classList.contains('is-maximized')`)
  check('Maximize button maximizes the window and switches the icon to Restore', maximized === true && (!app.main || maximizedByMain), `icon=${maximized} main=${maximizedByMain} after ${maximizeMs} ms`)

  await click(app, 'btn-maximize')
  let restoredByMain = false
  if (app.main) {
    try {
      await waitFor(async () => (await mainCall(app, `return win.isMaximized()`)) === false, { timeout: 3000, interval: 100, label: 'window restored' })
      restoredByMain = true
    } catch {
      // Reported by the checks below.
    }
  }
  await sleep(250)
  const restoredIcon = await app.cdp.eval(`document.body.classList.contains('is-maximized')`)
  check('Second click restores the window', restoredIcon === false && (!app.main || restoredByMain), `icon=${restoredIcon} main=${restoredByMain}`)
  if (app.main) {
    await mainCall(app, `win.setBounds({ x: 170, y: 140, width: 980, height: 640 }); return true`)
    await sleep(300)
  }
}

async function restartChecks(userDataDir, allProblems) {
  section('Restart: scripts, bounds and settings survive')
  const app = await launchApp(userDataDir)
  allProblems.push(app.problems)
  await waitFor(async () => (await countItems(app)) === 2, { label: 'two scripts after restart' })
  await sleep(200)

  const stored = readStore(userDataDir)
  const titles = await app.cdp.eval(`Array.from(document.querySelectorAll('#script-list .script-item__title')).map((el) => el.textContent)`)
  check('Seed script is not added a second time', stored.scripts.filter((script) => script.title === 'Welcome to Teleprompter').length === 1 && titles.length === 2, titles.join(' | '))
  check('Scripts are sorted newest first', titles[0] === TITLE && titles[1] === 'Welcome to Teleprompter', titles.join(' | '))

  const editorState = await app.cdp.eval(`({ title: document.getElementById('script-title').value, body: document.getElementById('script-body').value, selected: document.querySelector('#script-list .script-item.is-selected .script-item__title')?.textContent })`)
  check('Saved script reloads into the editor with title and body', editorState.title === TITLE && editorState.body === LONG_BODY && editorState.selected === TITLE)
  const savedScript = stored.scripts.find((script) => script.title === TITLE)
  check('Reloaded script keeps id, createdAt and updatedAt', Boolean(savedScript) && savedScript.updatedAt >= savedScript.createdAt)

  const labels = await app.cdp.eval(`({ speed: document.getElementById('speed-value').textContent, font: document.getElementById('font-value').textContent, width: document.getElementById('width-value').textContent, aot: document.getElementById('aot-toggle').checked })`)
  check('Settings reload (speed 80, font 72, width 80%, always-on-top off)', labels.speed === '80 px/s' && labels.font === '72 px' && labels.width === '80%' && labels.aot === false, JSON.stringify(labels))
  check('Saved window bounds are restored', stored.window && Math.abs(stored.window.width - 980) <= 2 && Math.abs(stored.window.height - 640) <= 2 && stored.window.maximized === false, JSON.stringify(stored.window))

  if (app.main) {
    // The window is shown on ready-to-show, which can come a little after the DOM is ready.
    await waitFor(async () => await mainCall(app, `return win.isVisible()`), { timeout: 4000, label: 'window shown' }).catch(() => {})
    const bounds = await mainCall(app, `return { bounds: win.getBounds(), maximized: win.isMaximized(), alwaysOnTop: win.isAlwaysOnTop(), visible: win.isVisible() }`)
    const savedWindow = stored.window
    check('Window opens at the saved position and size', bounds.visible === true && bounds.maximized === false && bounds.alwaysOnTop === false && Math.abs(bounds.bounds.x - 170) <= 1 && Math.abs(bounds.bounds.y - 140) <= 1 && Math.abs(bounds.bounds.width - savedWindow.width) <= 3 && Math.abs(bounds.bounds.height - savedWindow.height) <= 3, JSON.stringify({ visible: bounds.visible, maximized: bounds.maximized, alwaysOnTop: bounds.alwaysOnTop, bounds: bounds.bounds, saved: savedWindow }))
  }

  const exit = await closeApp(app)
  check('Close button closes the window and quits the app', exit !== null, JSON.stringify(exit))
}

async function offscreenChecks(userDataDir, allProblems) {
  section('Saved position off all displays')
  const data = readStore(userDataDir)
  data.window = { x: -9000, y: -9000, width: 900, height: 600, maximized: false }
  writeFileSync(join(userDataDir, STORE_FILE), JSON.stringify(data, null, 2))

  const app = await launchApp(userDataDir)
  allProblems.push(app.problems)
  await waitFor(async () => (await countItems(app)) === 2, { label: 'scripts after off-screen launch' })
  await sleep(300)

  if (app.main) {
    const placed = await mainCall(app, `const bounds = win.getBounds(); const area = electron.screen.getPrimaryDisplay().workArea; return { bounds, area, onScreen: bounds.x >= area.x && bounds.y >= area.y && bounds.x + bounds.width <= area.x + area.width && bounds.y + bounds.height <= area.y + area.height, centered: Math.abs((bounds.x + bounds.width / 2) - (area.x + area.width / 2)) <= 2 && Math.abs((bounds.y + bounds.height / 2) - (area.y + area.height / 2)) <= 2 }`)
    check('Off-screen position is ignored: window is centered on the primary display', placed.onScreen && placed.centered && Math.abs(placed.bounds.width - 900) <= 4 && Math.abs(placed.bounds.height - 600) <= 4, JSON.stringify(placed.bounds))
  } else {
    console.log('SKIP  window placement check needs the main-process inspector')
  }

  const exit = await closeApp(app)
  check('Off-screen launch closes cleanly', exit !== null)
}

async function main() {
  const userDataDir = mkdtempSync(join(tmpdir(), 'teleprompter-e2e-'))
  const allProblems = []
  let app = null
  let failed = false

  try {
    checkFrameRateIndependence()

    const first = await firstLaunchChecks(userDataDir)
    app = first.app
    allProblems.push(app.problems)

    await editorAndPrompterChecks(app, userDataDir)
    await focusModeChecks(app, userDataDir)
    await alwaysOnTopChecks(app, userDataDir)
    await deleteAndWindowChecks(app, userDataDir)

    const exit = await closeApp(app)
    check('Close button closes the window and the app quits', exit !== null, JSON.stringify(exit))
    app = null

    const savedOnClose = readStore(userDataDir)
    check('Window bounds are saved on close', savedOnClose.window && Math.abs(savedOnClose.window.width - 980) <= 2 && Math.abs(savedOnClose.window.height - 640) <= 2 && savedOnClose.window.maximized === false, JSON.stringify(savedOnClose.window))

    // These two launch and close their own sessions and add their console problems to the list.
    await restartChecks(userDataDir, allProblems)
    await offscreenChecks(userDataDir, allProblems)

    section('Renderer console')
    check('Renderer console has no errors or warnings', allProblems.flat().length === 0, allProblems.flat().join(' || '))
  } catch (error) {
    failed = true
    console.error(`\nE2E run stopped: ${error.stack ?? error}`)
    if (app) {
      console.error('--- app logs ---\n' + app.logs.join(''))
      app.cdp.close()
      app.main?.close()
      app.exitPromise.catch(() => {})
    }
  } finally {
    try {
      rmSync(userDataDir, { recursive: true, force: true })
    } catch {
      // Electron may still hold a file for a moment on Windows.
    }
  }

  const passed = results.filter((result) => result.ok).length
  const failedCount = results.length - passed
  console.log(`\n${passed} passed, ${failedCount} failed, ${results.length} total`)
  if (failed || failedCount > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
