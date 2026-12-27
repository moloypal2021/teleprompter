// Application menu. The menu bar is hidden (autoHideMenuBar) but stays
// reachable with Alt, and its accelerators stay active.
import { Menu } from 'electron'

export function buildAppMenu(options) {
  const {
    alwaysOnTop,
    onNewScript,
    onDeleteScript,
    onStartPrompter,
    onToggleFocus,
    onToggleAlwaysOnTop
  } = options

  const template = [
    {
      label: '&File',
      submenu: [
        { label: 'New Script', accelerator: 'CmdOrCtrl+N', click: onNewScript },
        {
          label: 'Delete Script',
          accelerator: 'CmdOrCtrl+Shift+D',
          click: onDeleteScript
        },
        { label: 'Start Prompter', accelerator: 'F5', click: onStartPrompter },
        { type: 'separator' },
        { label: 'Exit', role: 'quit' }
      ]
    },
    {
      label: '&Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' }
      ]
    },
    {
      label: '&View',
      submenu: [
        {
          label: 'Focus Mode',
          accelerator: 'F11',
          // The renderer handles F11 itself, so the key is shown but not
          // registered here. This avoids toggling focus mode twice.
          registerAccelerator: false,
          click: onToggleFocus
        },
        { type: 'separator' },
        {
          label: 'Always on Top',
          type: 'checkbox',
          accelerator: 'CmdOrCtrl+T',
          // The renderer handles Ctrl+T itself; the key is shown here only.
          registerAccelerator: false,
          checked: Boolean(alwaysOnTop),
          click: (item) => onToggleAlwaysOnTop(item.checked)
        }
      ]
    },
    {
      label: '&Window',
      submenu: [{ role: 'minimize' }, { role: 'close' }]
    }
  ]

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
