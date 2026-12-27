# Teleprompter 2

A Windows 11 desktop teleprompter with channels, AI script drafts, YouTube upload and
encrypted backups. Built with Electron, electron-vite and electron-builder. No server,
no online account, no extra runtime dependencies.

## Install and develop

Requirements: Windows 11 x64 and Node.js 22.12 or newer.

```sh
npm install
npm run dev
```

`npm install` also runs `scripts/ensure-electron.mjs`, which restores the Electron binary
if it is missing. `npm run dev` runs the same check first.

## Build

```sh
npm run build      # compile main, preload and renderer into out/
npm run dist:win   # build and package the Windows x64 portable app and MSI installer
npm run dist:msi   # build and package only the MSI installer
npm run test:e2e   # build, then run scripts/v2-check.mjs (vault, backup, merge and UI smoke check)
```

`npm run dist:win` writes to `release/`:

- `release/Teleprompter 2.0.0.exe` — portable app
- `release/Teleprompter 2.0.0.msi` — per-user installer (no admin needed)

Use the MSI on a PC with Smart App Control on. The unsigned portable exe is blocked there;
the MSI installs and the app starts (see Troubleshooting).

## What is in v2

### Local account

- First launch: **Create account** (name, email, password of 8+ characters).
- Later launches: lock screen with the email and a password field. A wrong password shows
  an inline error. **Sign out** is in the File menu.
- All app data lives in one encrypted vault file: `%APPDATA%\teleprompter\vault.json`.
  AES-256-GCM with a key derived from the login password by scrypt and a random salt.
  Nothing inside is readable: no scripts, no keys, no tokens.
- Account file `auth.json` holds only name, email and creation time (needed for the lock
  screen). The derived key and the decrypted data are kept in memory only and wiped on
  lock, sign out and reset.
- Settings → Account: change password (re-encrypts the vault), auto-lock after N minutes
  of inactivity (default 15, 0 = off), reset app data (asks for the password).

### Channels, videos and the prompter

- Left sidebar lists channels. Add, rename, set default language / category / privacy /
  accent color / AI style prompt, and delete (with a warning that its videos are removed).
- Dashboard lists the channel's videos with title, status badge, updated time and a small
  thumbnail preview. Buttons: New Video, Open, Delete.
- Video editor has three tabs:
  - **Reading Script** — autosave after 500 ms, word count and reading time at 150 words/min.
  - **Details** — YouTube title (100), description (5000), tags (500 total), hashtags,
    category, privacy, schedule time, made-for-kids, language, playlist id, live counters,
    thumbnail (JPG/PNG, 16:9 preview, warns if not 1280×720 or over 2 MB, remove button),
    recorded video file, status dropdown, Upload now / Schedule.
  - **AI Draft** — idea, extra instructions, provider, Generate / Cancel, editable result,
    Regenerate, Use as Reading Script (after confirm), Save as Draft, Favorite.
- **Open Prompter** shows `readingScript` only in the existing prompter: black stage,
  rAF auto-scroll 10–400 px/s, font 24–160 px, column width 40–100 %, wheel pause with
  0.4 s resume, Replay at the end, focus mode (F11 / Esc), always on top (Ctrl+T), drag to
  move, saved window size. Prompter settings are saved in the vault.

### AI providers

Settings → AI Providers: add, edit, delete, test, and mark one as default.

- **Gemini API** — model name + API key (`generativelanguage.googleapis.com`, REST).
- **OpenAI-compatible** — base URL + model + API key (OpenAI, OpenRouter, Groq, local Ollama).
- **CLI agent** — command template with `{prompt}` (for example `gemini -p {prompt}`,
  `opencode run {prompt}`, `claude -p {prompt}`). Runs in the background with `spawn`,
  timeout 180 s, captures stdout, shows stderr on failure, can be cancelled.

The hidden system prompt includes the channel's AI style prompt, language, tone, target
length, hook and call-to-action rules, and asks for a spoken-style reading script.
API keys and OAuth tokens never go to the renderer in plain text and are never logged.

**Liked Scripts** lists favorites with search, "Use in current video", "New video from
script" and delete.

### YouTube connect and upload

Settings → YouTube: Google OAuth Client ID and Client Secret, plus setup steps:

1. Create a project in Google Cloud Console.
2. Enable **YouTube Data API v3**.
3. Configure the OAuth consent screen and add the scope
   `https://www.googleapis.com/auth/youtube`.
4. Publish the app (Production), so refresh tokens do not expire in 7 days.
5. Create an OAuth client ID of type **Desktop app** and copy both values.

Per channel: **Connect Channel** opens the system browser with OAuth 2.0 authorization
code flow + PKCE and a loopback redirect on `http://127.0.0.1:<random port>`. The refresh
token is stored inside the vault; the channel name and id are shown. **Disconnect** removes
the tokens. An `invalid_grant` reply shows "Reconnect YouTube".

Upload from the editor validates the required fields, then uses a chunked resumable upload
(`videos.insert`), `thumbnails.set` when a thumbnail is set, and `playlistItems.insert` when
a playlist id is set. Progress shows as a percentage. Success stores the YouTube video id
and URL and sets the status to Published or Scheduled; failure stores the error, sets the
status to Failed and allows Retry. The same video is never uploaded twice without a
confirmation. Uploads run one at a time in a queue. **Publish Log** shows time, channel,
video, result and message.

### Backup, restore, sync

Settings → Backup:

- **Backup folder** — native folder picker (external drive, USB, a synced Google Drive or
  OneDrive folder). The folder is tested for write access.
- **Backup passphrase** — never stored. Typed when backing up; kept in memory only for
  automatic backups during the unlocked session.
- **Backup now** writes `teleprompter-YYYYMMDD-HHmmss.tpbackup` through a temp file and a
  rename. Format:
  `{format:"tpbackup", version:2, createdAt, kdf:"scrypt", salt, iv, tag, ciphertext}`.
  Only those header fields are plain; the full vault payload is AES-256-GCM encrypted.
- **Auto backup** — toggle + interval (default 30 minutes), runs when data changed and on
  app quit. Keeps the newest 10 backups; other files are never deleted.
- **Restore / Sync from folder** — lists backups newest first with date and size. Opening
  one asks for its passphrase, shows a preview (channels, videos, liked scripts, created
  date), then offers **Replace local data** or **Merge** (adds missing records, keeps the
  record with the newer `updatedAt`, ignores deletions, safe to repeat).
- **Sync now** opens the newest backup when it is newer than the last local change.
- The lock screen and create screen have **Restore from backup**: pick a `.tpbackup` file,
  type its passphrase, set a new login password, and the app opens with the restored data.

### Migration from v1

On the first v2 account, before the vault is created, the old electron-store file is read
and kept as `v1-backup.json` next to the vault. Every old script becomes a video in the
channel **My Channel** (title, reading script, `details.title`, status "Script ready").
Old prompter speed, font and width are kept.

## Data files (in `%APPDATA%\teleprompter\`)

| File | Content |
| --- | --- |
| `vault.json` | encrypted vault (all app data) |
| `auth.json` | account name, email, creation time |
| `window-state.json` | window bounds, maximized, always on top |
| `v1-backup.json` | raw copy of the old v1 data (if v1 data existed) |

## Keyboard shortcuts

A shortcut key shows in a tooltip after you hover a control for 200 ms: New Video, Open
Prompter, Back, Play/Replay, Speed, Font, Width, Focus, Always on top.

| Key | Action |
| --- | --- |
| `Space` | Play / Pause (prompter view and focus mode) |
| `Arrow Up` / `Arrow Down` | Speed +10 / −10 px/s |
| `-` / `+` | Smaller / larger font |
| `[` / `]` | Narrower / wider column |
| `R` | Reset to the start |
| `F11` | Enter or leave focus mode |
| `Esc` | Leave focus mode, leave the prompter, close a dialog |
| `F5` | Start the prompter for the open video |
| `Ctrl+N` | New video |
| `Ctrl+Shift+D` | Delete the open video |
| `Ctrl+T` | Always on top on / off |
| `Ctrl+M` / `Ctrl+Shift+M` | Minimize / maximize |
| `Alt+F4` | Close the window |

## Security notes

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. The preload exposes
  a fixed API; the main process accepts IPC only on an allowlist. Navigation and new
  windows are blocked; the page has a Content Security Policy.
- All storage and network calls run in the main process. Secrets (login password, API
  keys, OAuth tokens, backup passphrase, decrypted data) are never written to logs and
  never sent to the renderer in plain text.
- YouTube uploads are tested against the real API only with your own Google OAuth client.

## Troubleshooting

- **`Error: Electron uninstall` on `npm run dev`** — run `npm install` again or
  `node scripts/ensure-electron.mjs`.
- **`npm install` fails in the Electron postinstall step** — install the Microsoft Visual
  C++ Redistributable (x64), or run `node scripts/ensure-electron.mjs` after `npm install`.
- **Smart App Control blocks the portable exe** — use the MSI (`npm run dist:msi`). Smart
  App Control has no per-app allow option, and a self-made certificate does not help.
- **"Reconnect YouTube"** — the refresh token expired or was revoked (for example because
  the Google OAuth app is still in Testing, or the password was changed). Disconnect and
  connect the channel again.
- **"Wrong backup passphrase"** — the passphrase is not stored anywhere. Use the one typed
  when the backup was written.

## Project layout

```
src/main/       window, menu, always-on-top, IPC, vault crypto, data model, backup,
                AI providers, YouTube OAuth/upload, migration
src/preload/    contextBridge API (auth, data, files, ai, youtube, backup, window)
src/renderer/   index.html, styles.css and modules (auth, editor, settings, prompter, ...)
src/shared/     IPC channel names and prompter settings defaults/limits
scripts/        Electron repair, icon generator and v2 smoke check
build/icon.ico  app icon (placeholder, generated by `npm run icon`)
```
