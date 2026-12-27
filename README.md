# Teleprompter

A minimal Windows 11 desktop teleprompter built with Electron, electron-vite and electron-store.
Black interface, Bangla and English text support, no network access.

## Install

Requirements: Windows 11 x64 and Node.js 22.12 or newer.

```sh
npm install
```

`npm install` also runs `scripts/ensure-electron.mjs`. It checks the Electron binary and restores it from the local cache (or downloads it) if it is missing. `npm run dev` runs the same check first.

## Develop

```sh
npm run dev
```

## Build

```sh
npm run build      # compile main, preload and renderer into out/
npm run dist:win   # build and package the Windows x64 installer and portable app
npm run dist:msi   # build and package the Windows x64 MSI installer
```

`npm run dist:win` writes the installers to the `release/` folder:

- `release/Teleprompter Setup <version>.exe` — NSIS installer (lets you choose the install folder)
- `release/Teleprompter <version>.exe` — portable app

`npm run dist:msi` writes `release/Teleprompter <version>.msi` (per-user install, no admin
needed). Use the MSI on a PC with Smart App Control on: the unsigned portable and NSIS
installers are blocked there, but the MSI installs and the app starts.

`npm run start` runs the compiled app without packaging.
`npm run test:e2e` builds the app, opens it, and checks autosave, scrolling, the wheel
pause/resume, focus mode and always-on-top. It uses a temporary data folder and does not
touch your scripts.

## Keyboard shortcuts

A shortcut key shows in a tooltip after you hover a control for 200 ms. Shortcut tooltips are on New Script, Start Prompter, Back, Play/Replay, Speed, Font, Width, Focus and Always on top.

| Key | Action |
| --- | --- |
| `Space` | Play / Pause (prompter view and focus mode) |
| `Arrow Up` | Speed +10 px/s |
| `Arrow Down` | Speed −10 px/s |
| `-` | Smaller font |
| `+` | Larger font |
| `[` | Narrower column |
| `]` | Wider column |
| `R` | Reset to the start |
| `F11` | Enter or leave focus mode |
| `Esc` | Leave focus mode; in the prompter view it returns to the editor; closes a dialog |
| `Enter` | Confirm the delete dialog |
| `F5` | Start the prompter for the selected script |
| `Ctrl+N` | New script |
| `Ctrl+Shift+D` | Delete the selected script |
| `Ctrl+T` | Turn always-on-top on or off |
| `Ctrl+M` | Minimize the window |
| `Ctrl+Shift+M` | Maximize or restore the window |
| `Alt+F4` | Close the window |

## How it works

- **Scripts** are stored as JSON in `%APPDATA%\teleprompter\teleprompter-data.json` through the
  main process (electron-store). The welcome script is added on first launch only.
- **Autosave** writes 500 ms after the last edit and shows "Saved" next to the editor.
- **Prompter**: the text starts at the bottom of the stage and moves up at the chosen speed
  (10–400 px/s). Scrolling uses `requestAnimationFrame` with delta time, so the speed does not
  depend on the screen refresh rate. Font size: 24–160 px. Column width: 40–100%.
- **Mouse wheel or trackpad**: auto-scroll pauses at once and the native scroll moves the text.
  Auto-scroll resumes from the current position 0.4 s after the last wheel input. At the top or
  bottom of the text, auto-scroll stops and the button changes to "Replay".
- **Move the window in the prompter**: hold the left mouse button on the black stage (or anywhere
  in focus mode) and drag to move the window. The window keeps its size while it moves.
- **Focus mode**: hides the title bar, script list, toolbar and editor, fades out the
  "Esc to exit focus mode" hint, hides the mouse cursor after 1.5 s without movement, and starts
  auto-scroll when the prompter is paused at the start. `Esc` restores the previous view and
  scroll state.
- **Always on top** (title bar switch or View menu): uses `setAlwaysOnTop(true, 'screen-saver')`
  and is set again on focus, blur, show and restore. The choice is saved in the settings.
- **Window**: frameless with a custom title bar, standard edge resizing, minimum size 480×360.
  Size and position are saved on close; if the saved position is on no display, the window is
  centered.
- **Security**: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. The preload
  exposes a small fixed API. The main process only accepts IPC channels on an allowlist, blocks
  navigation and new windows, and the page has a Content Security Policy.

## Troubleshooting

- **`Error: Electron uninstall` on `npm run dev`** — the Electron binary is missing from
  `node_modules/electron`. Run `npm install` again, or run `node scripts/ensure-electron.mjs`.
  The script restores the binary without the native unzip module.
- **`npm install` fails in the Electron postinstall step** — on some PCs the unzip module needs
  the Microsoft Visual C++ Redistributable (x64). Install it, or run
  `node scripts/ensure-electron.mjs` after `npm install`.
- **`npm run dist:win` stops with `spawn UNKNOWN` while building the NSIS installer** — Windows
  Smart App Control can block the unsigned installer helper. Build on a PC where Smart App
  Control is off, or build only the portable app:
  `npx electron-vite build && npx electron-builder --win portable --x64 --publish never`.
- **Smart App Control blocks the portable exe** — use the MSI instead (`npm run dist:msi`).
  Smart App Control has no per-app allow option, and a self-made certificate does not help.

## Project layout

```
src/main/       window, menu, always-on-top, IPC handlers, electron-store data layer
src/preload/    contextBridge API (scripts, settings, window controls, always on top)
src/renderer/   index.html, styles.css and small modules (editor, prompter, title bar, focus)
src/shared/     IPC channel names and settings defaults/limits used by both sides
scripts/        Electron repair, icon generator and end-to-end check
build/icon.ico  app icon (placeholder, generated by `npm run icon`)
```
