// Local account screens: create account, lock screen and restore from backup.
import { byId, errorMessage } from './ui.js'

export function createAuth({ api, onUnlocked }) {
  const view = byId('auth-view')
  const panels = {
    create: byId('auth-create'),
    lock: byId('auth-lock'),
    restore: byId('auth-restore')
  }

  const create = {
    name: byId('create-name'),
    email: byId('create-email'),
    password: byId('create-password'),
    confirm: byId('create-confirm'),
    error: byId('create-error')
  }
  const lock = {
    email: byId('lock-email'),
    password: byId('lock-password'),
    error: byId('lock-error')
  }
  const restore = {
    fileButton: byId('restore-file-btn'),
    fileName: byId('restore-file-name'),
    passphrase: byId('restore-passphrase'),
    openButton: byId('restore-open-btn'),
    error: byId('restore-error'),
    preview: byId('restore-preview'),
    previewText: byId('restore-preview-text'),
    name: byId('restore-name'),
    email: byId('restore-email'),
    password: byId('restore-new-password'),
    confirm: byId('restore-confirm'),
    submit: byId('restore-submit'),
    cancel: byId('restore-cancel')
  }

  let status = { hasAccount: false, email: '', name: '' }
  let restoreToken = null
  let restorePath = null
  let busy = false

  function show(panel) {
    view.hidden = false
    for (const [name, node] of Object.entries(panels)) node.hidden = name !== panel
    create.error.textContent = ''
    lock.error.textContent = ''
    lock.password.value = ''
    if (panel === 'lock') lock.email.textContent = status.email
    if (panel === 'create') create.name.focus()
    if (panel === 'lock') lock.password.focus()
  }

  function resetRestore() {
    restoreToken = null
    restorePath = null
    restore.fileName.textContent = 'No file chosen'
    restore.passphrase.value = ''
    restore.error.textContent = ''
    restore.preview.hidden = true
    restore.name.value = ''
    restore.email.value = ''
    restore.password.value = ''
    restore.confirm.value = ''
  }

  function openRestore() {
    resetRestore()
    show('restore')
  }

  async function run(button, task) {
    if (busy) return
    busy = true
    const previous = button.disabled
    button.disabled = true
    try {
      await task()
    } finally {
      busy = false
      button.disabled = previous
    }
  }

  // ------------------------------------------------------------ create

  panels.create.addEventListener('submit', (event) => {
    event.preventDefault()
    create.error.textContent = ''
    const name = create.name.value.trim()
    const email = create.email.value.trim()
    const password = create.password.value
    const confirm = create.confirm.value
    if (!name) return (create.error.textContent = 'Enter your name.')
    if (!email) return (create.error.textContent = 'Enter your email.')
    if (password.length < 8) return (create.error.textContent = 'The password must be at least 8 characters.')
    if (password !== confirm) return (create.error.textContent = 'The passwords do not match.')
    const button = panels.create.querySelector('button[type="submit"]')
    void run(button, async () => {
      try {
        const result = await api.auth.create({ name, email, password })
        create.password.value = ''
        create.confirm.value = ''
        onUnlocked(result)
      } catch (error) {
        create.error.textContent = errorMessage(error)
      }
    })
  })

  // -------------------------------------------------------------- lock

  panels.lock.addEventListener('submit', (event) => {
    event.preventDefault()
    lock.error.textContent = ''
    if (!lock.password.value) return (lock.error.textContent = 'Enter your password.')
    const button = panels.lock.querySelector('button[type="submit"]')
    void run(button, async () => {
      try {
        const result = await api.auth.unlock(lock.password.value)
        lock.password.value = ''
        onUnlocked(result)
      } catch (error) {
        lock.password.value = ''
        lock.password.focus()
        lock.error.textContent = errorMessage(error, 'Wrong password.')
      }
    })
  })

  // ----------------------------------------------------------- restore

  restore.fileButton.addEventListener('click', () => {
    restore.error.textContent = ''
    void api.files.pickBackup().then((path) => {
      if (!path) return
      restorePath = path
      restoreToken = null
      restore.preview.hidden = true
      restore.fileName.textContent = path.split(/[\\/]/).pop()
      restore.passphrase.focus()
    })
  })

  restore.openButton.addEventListener('click', () => {
    restore.error.textContent = ''
    if (!restorePath) return (restore.error.textContent = 'Choose a backup file first.')
    const passphrase = restore.passphrase.value
    if (!passphrase) return (restore.error.textContent = 'Enter the backup passphrase.')
    void run(restore.openButton, async () => {
      try {
        const result = await api.backup.previewFile(restorePath, passphrase)
        restoreToken = result.token
        const info = result.preview
        restore.previewText.textContent =
          `Backup created ${info.createdAt ? new Date(info.createdAt).toLocaleString() : 'unknown date'}. ` +
          `Channels: ${info.channelCount} (${info.channels.join(', ') || 'none'}). ` +
          `Videos: ${info.videos}. Liked scripts: ${info.likedScripts}.`
        restore.preview.hidden = false
        restore.name.focus()
      } catch (error) {
        restoreToken = null
        restore.preview.hidden = true
        restore.error.textContent = errorMessage(error, 'Could not open the backup.')
      }
    })
  })

  restore.submit.addEventListener('click', () => {
    restore.error.textContent = ''
    if (!restoreToken) return (restore.error.textContent = 'Open the backup first.')
    const name = restore.name.value.trim()
    const email = restore.email.value.trim()
    const password = restore.password.value
    if (!name) return (restore.error.textContent = 'Enter your name.')
    if (!email) return (restore.error.textContent = 'Enter your email.')
    if (password.length < 8) return (restore.error.textContent = 'The new password must be at least 8 characters.')
    if (password !== restore.confirm.value) return (restore.error.textContent = 'The passwords do not match.')
    void run(restore.submit, async () => {
      try {
        const result = await api.backup.restoreLogin({ token: restoreToken, name, email, password })
        resetRestore()
        onUnlocked(result)
      } catch (error) {
        restore.error.textContent = errorMessage(error, 'Restore failed.')
      }
    })
  })

  restore.cancel.addEventListener('click', () => {
    resetRestore()
    show(status.hasAccount ? 'lock' : 'create')
  })

  byId('create-restore-btn').addEventListener('click', openRestore)
  byId('lock-restore-btn').addEventListener('click', openRestore)

  function open(currentStatus) {
    status = currentStatus
    show(status.hasAccount ? 'lock' : 'create')
  }

  function close() {
    view.hidden = true
    resetRestore()
  }

  return { open, close }
}
