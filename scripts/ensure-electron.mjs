// Repairs a half-finished Electron install.
// On some PCs the official Electron installer fails while it unpacks the zip
// (the extractor needs the MSVC runtime). Then electron-vite stops with
// "Error: Electron uninstall". This script restores the same files from the
// cached zip without the native extractor.
// Usage: node scripts/ensure-electron.mjs [path to node_modules/electron]
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, rmSync, renameSync, cpSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { homedir, tmpdir } from 'node:os'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const electronDir = process.argv[2] || join(ROOT, 'node_modules', 'electron')
const exeName = 'electron.exe'

if (!existsSync(join(electronDir, 'package.json'))) {
  // Nothing to repair (for example, a production-only install).
  process.exit(0)
}

const version = JSON.parse(readFileSync(join(electronDir, 'package.json'), 'utf8')).version
const distDir = join(electronDir, 'dist')
const zipName = `electron-v${version}-win32-x64.zip`

function isReady() {
  try {
    return (
      readFileSync(join(electronDir, 'path.txt'), 'utf8') === exeName &&
      existsSync(join(distDir, exeName)) &&
      readFileSync(join(distDir, 'version'), 'utf8').replace(/^v/, '') === version
    )
  } catch {
    return false
  }
}

if (isReady()) {
  process.exit(0)
}

console.log(`Electron ${version} binary is missing. Restoring it...`)

function findCachedZip() {
  const roots = [
    process.env.ELECTRON_CACHE,
    join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'electron', 'Cache')
  ].filter(Boolean)
  for (const cacheRoot of roots) {
    if (!existsSync(cacheRoot)) continue
    for (const entry of readdirSync(cacheRoot)) {
      const candidate = join(cacheRoot, entry, zipName)
      if (existsSync(candidate)) return candidate
    }
  }
  return null
}

async function downloadZip(target) {
  const url = `https://github.com/electron/electron/releases/download/v${version}/${zipName}`
  console.log(`Downloading ${url}`)
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Download failed: HTTP ${response.status}`)
  writeFileSync(target, Buffer.from(await response.arrayBuffer()))
}

function extractZip(zipPath, targetDir) {
  // PowerShell's Expand-Archive is built into Windows 11, so no extra tool is needed.
  const script = `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${targetDir.replace(/'/g, "''")}' -Force`
  return spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: 'inherit' }).status === 0
}

const workDir = join(tmpdir(), `electron-restore-${process.pid}`)
const extractDir = join(workDir, 'dist')
mkdirSync(extractDir, { recursive: true })

let zipPath = findCachedZip()
let downloaded = false
if (!zipPath) {
  zipPath = join(workDir, zipName)
  await downloadZip(zipPath)
  downloaded = true
}

if (!extractZip(zipPath, extractDir) || !existsSync(join(extractDir, exeName))) {
  rmSync(workDir, { recursive: true, force: true })
  console.error('Could not unpack the Electron zip. Install the Microsoft Visual C++ Redistributable (x64) and run "npm install" again.')
  process.exit(1)
}

// Same layout as Electron's own installer: dist/ plus path.txt.
const typeDefs = join(extractDir, 'electron.d.ts')
if (existsSync(typeDefs)) {
  renameSync(typeDefs, join(electronDir, 'electron.d.ts'))
}
rmSync(distDir, { recursive: true, force: true })
try {
  renameSync(extractDir, distDir)
} catch {
  cpSync(extractDir, distDir, { recursive: true })
}
writeFileSync(join(electronDir, 'path.txt'), exeName)
rmSync(workDir, { recursive: true, force: true })

console.log(`Restored Electron ${version} (${downloaded ? 'downloaded' : 'from cache'}).`)
