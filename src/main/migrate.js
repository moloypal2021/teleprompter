// v1 migration: read the old electron-store file, keep a raw copy as
// v1-backup.json and turn every old script into a video in "My Channel".
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { normalizeSettings } from '../shared/settings.js'
import { defaultVaultData, makeChannel, makeVideo, nowIso } from './model.js'

const V1_STORE_FILE = 'teleprompter-data.json'
const V1_BACKUP_FILE = 'v1-backup.json'

function readV1(userDataDir) {
  const backupPath = join(userDataDir, V1_BACKUP_FILE)
  if (existsSync(backupPath)) {
    try {
      return JSON.parse(readFileSync(backupPath, 'utf8'))
    } catch {
      return null
    }
  }
  const storePath = join(userDataDir, V1_STORE_FILE)
  if (!existsSync(storePath)) return null
  try {
    const raw = readFileSync(storePath, 'utf8')
    // Keep the raw copy before anything else happens.
    writeFileSync(backupPath, raw, 'utf8')
    return JSON.parse(raw)
  } catch {
    return null
  }
}

/**
 * Build the first vault for a new account. Old v1 scripts go into
 * "My Channel" as videos with status "Script ready". Old prompter settings
 * are kept.
 */
export function buildInitialVault(userDataDir) {
  const now = nowIso()
  const data = defaultVaultData(now)
  const v1 = readV1(userDataDir)
  const v1Settings = normalizeSettings(v1?.settings ?? {})
  data.settings.prompter = v1Settings

  const scripts = Array.isArray(v1?.scripts)
    ? v1.scripts.filter(
        (script) =>
          script &&
          typeof script.id === 'string' &&
          typeof script.body === 'string' &&
          typeof script.title === 'string'
      )
    : []

  const channel = makeChannel(
    {
      name: 'My Channel',
      language: 'en',
      aiStylePrompt: '',
      createdAt: scripts[0]?.createdAt || now,
      updatedAt: now
    },
    now,
    0
  )
  data.channels.push(channel)
  for (const script of scripts) {
    const title = script.title.trim() || 'Untitled'
    data.videos.push(
      makeVideo(
        channel.id,
        {
          title,
          readingScript: script.body,
          details: { title: title.slice(0, 100) },
          status: 'Script ready',
          createdAt: script.createdAt || now,
          updatedAt: script.updatedAt || now
        },
        now,
        channel
      )
    )
  }
  data.lastDataChangeAt = now
  return data
}
