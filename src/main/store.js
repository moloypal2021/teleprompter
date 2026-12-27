// Data layer for the main process. All file storage goes through electron-store.
import { randomUUID } from 'node:crypto'
import Store from 'electron-store'
import { DEFAULT_SETTINGS, normalizeSettings } from '../shared/settings.js'

const TITLE_MAX_LENGTH = 200
const DEFAULT_TITLE = 'Untitled'

const SEED_BODY = [
  'স্বাগতম! Welcome to Teleprompter.',
  '',
  'এই অ্যাপটি আপনার স্ক্রিপ্ট বড় সাদা অক্ষরে দেখায়, যাতে আপনি ক্যামেরার দিকে তাকিয়ে সহজে পড়তে পারেন।',
  'This app shows your script in large white text, so you can read it while you look at the camera.',
  '',
  '• Space — start or pause scrolling',
  '• Up / Down arrows — change the scroll speed',
  '• Mouse wheel — scroll by hand; scrolling resumes after 1.5 seconds',
  '• F11 — focus mode; press Esc to exit',
  '',
  'নতুন স্ক্রিপ্ট লিখতে New Script চাপুন। আপনার লেখা নিজে থেকেই সেভ হবে।',
  'Press New Script to write your own script. Your edits are saved automatically.'
].join('\n')

let store = null

export function initStore() {
  store = new Store({
    name: 'teleprompter-data',
    defaults: {
      scripts: [],
      settings: { ...DEFAULT_SETTINGS },
      window: null
    }
  })

  // The welcome script is added on first launch only. If the user deletes it,
  // it does not come back.
  if (store.get('seeded', false) !== true) {
    const now = new Date().toISOString()
    store.set('scripts', [
      {
        id: randomUUID(),
        title: 'Welcome to Teleprompter',
        body: SEED_BODY,
        createdAt: now,
        updatedAt: now
      }
    ])
    store.set('seeded', true)
  }
}

function db() {
  if (!store) throw new Error('The data store is not ready.')
  return store
}

function normalizeTitle(title) {
  const text = typeof title === 'string' ? title.trim() : ''
  return text ? text.slice(0, TITLE_MAX_LENGTH) : DEFAULT_TITLE
}

function isScript(value) {
  return (
    Boolean(value) &&
    typeof value.id === 'string' &&
    typeof value.title === 'string' &&
    typeof value.body === 'string' &&
    typeof value.createdAt === 'string' &&
    typeof value.updatedAt === 'string'
  )
}

function readScripts() {
  const scripts = db().get('scripts', [])
  return Array.isArray(scripts) ? scripts.filter(isScript) : []
}

function writeScripts(scripts) {
  db().set('scripts', scripts)
}

// ---------------------------------------------------------------- scripts

export function listScripts() {
  return readScripts().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export function createScript(input) {
  const now = new Date().toISOString()
  const script = {
    id: randomUUID(),
    title: normalizeTitle(input?.title),
    body: typeof input?.body === 'string' ? input.body : '',
    createdAt: now,
    updatedAt: now
  }
  writeScripts([...readScripts(), script])
  return script
}

export function updateScript(id, patch) {
  if (typeof id !== 'string') return null
  const scripts = readScripts()
  const index = scripts.findIndex((script) => script.id === id)
  if (index === -1) return null

  const current = scripts[index]
  const updated = {
    ...current,
    title: typeof patch?.title === 'string' ? normalizeTitle(patch.title) : current.title,
    body: typeof patch?.body === 'string' ? patch.body : current.body,
    updatedAt: new Date().toISOString()
  }
  scripts[index] = updated
  writeScripts(scripts)
  return updated
}

export function deleteScript(id) {
  if (typeof id !== 'string') return false
  const scripts = readScripts()
  const remaining = scripts.filter((script) => script.id !== id)
  if (remaining.length === scripts.length) return false
  writeScripts(remaining)
  return true
}

// --------------------------------------------------------------- settings

export function getSettings() {
  return normalizeSettings(db().get('settings', {}))
}

export function saveSettings(patch) {
  const next = normalizeSettings(patch, getSettings())
  db().set('settings', next)
  return next
}

// ---------------------------------------------------------- window state

export function getWindowState() {
  const saved = db().get('window', null)
  return saved && typeof saved === 'object' ? saved : null
}

export function saveWindowState(state) {
  db().set('window', state)
}
