// Settings page: account, AI providers, YouTube OAuth settings and backups.
import { byId, el, errorMessage, formatDateTime, formatSize } from './ui.js'

export function createSettings({ api, form, restoreChoose, toast, onChange, getData }) {
  const els = {
    currentPassword: byId('set-current-password'),
    newPassword: byId('set-new-password'),
    confirmPassword: byId('set-confirm-password'),
    changePassword: byId('btn-change-password'),
    accountStatus: byId('account-status'),
    autolock: byId('set-autolock'),
    saveAutolock: byId('btn-save-autolock'),
    resetPassword: byId('reset-password'),
    reset: byId('btn-reset'),
    dataExport: byId('btn-data-export'),
    dataImport: byId('btn-data-import'),
    dataExample: byId('btn-data-example'),
    dataStatus: byId('data-status'),
    ytClientId: byId('yt-client-id'),
    ytClientSecret: byId('yt-client-secret'),
    ytSecretHint: byId('yt-secret-hint'),
    ytStatus: byId('yt-status'),
    saveYoutube: byId('btn-save-youtube'),
    backupFolder: byId('backup-folder'),
    chooseFolder: byId('btn-choose-folder'),
    testFolder: byId('btn-test-folder'),
    testResult: byId('backup-test-result'),
    backupPassphrase: byId('backup-passphrase'),
    backupNow: byId('btn-backup-now'),
    backupNowResult: byId('backup-now-result'),
    backupAuto: byId('backup-auto'),
    backupInterval: byId('backup-interval'),
    saveAuto: byId('btn-save-auto'),
    backupMeta: byId('backup-meta'),
    refreshBackups: byId('btn-refresh-backups'),
    syncNow: byId('btn-sync-now'),
    backupList: byId('backup-list')
  }

  let data = null
  let backups = []
  let passphraseInMemory = false

  // ----------------------------------------------------------- rendering

  function render() {
    data = getData()
    if (!data) return
    const settings = data.settings
    const active = document.activeElement
    if (active !== els.autolock) els.autolock.value = String(settings.autoLockMinutes)
    if (active !== els.ytClientId) els.ytClientId.value = settings.youtube.clientId
    if (active !== els.ytClientSecret) els.ytClientSecret.value = ''
    els.ytClientSecret.placeholder = settings.youtube.hasClientSecret
      ? 'Saved — leave empty to keep it'
      : 'Client secret'
    els.ytSecretHint.textContent = settings.youtube.hasClientSecret ? 'saved' : ''

    els.backupFolder.textContent = settings.backup.folder || 'No folder chosen'
    if (active !== els.backupInterval) els.backupInterval.value = String(settings.backup.intervalMinutes)
    els.backupAuto.checked = settings.backup.autoBackup === true
    els.backupMeta.textContent =
      `Last backup: ${settings.backup.lastBackupAt ? formatDateTime(settings.backup.lastBackupAt) : 'never'}` +
      ` · Backups in folder: ${backups.length}` +
      ` · Auto backup: ${settings.backup.autoBackup ? `every ${settings.backup.intervalMinutes} min` : 'off'}` +
      (passphraseInMemory || els.backupPassphrase.value ? ' · passphrase ready this session' : ' · passphrase not set this session')

        renderBackups()
  }

  function renderBackups() {
    els.backupList.replaceChildren()
    if (!data?.settings.backup.folder) {
      els.backupList.append(el('p', 'muted small', 'Choose a backup folder to see backups.'))
      return
    }
    if (!backups.length) {
      els.backupList.append(el('p', 'muted small', 'No backups in this folder yet.'))
      return
    }
    for (const backup of backups) {
      const row = el('div', 'backup-row')
      const info = el('div', 'backup-row__info')
      info.append(
        el('span', 'backup-row__name', backup.name),
        el('span', 'muted small', `${formatDateTime(backup.createdAt)} · ${formatSize(backup.size)}`)
      )
      const useButton = el('button', 'btn btn--small', 'Restore…')
      useButton.type = 'button'
      useButton.addEventListener('click', () => {
        void openBackupFromFolder(backup.name)
      })
      row.append(info, useButton)
      els.backupList.append(row)
    }
  }

  async function refreshBackups() {
    try {
      const result = await api.backup.list()
      backups = result.backups ?? []
    } catch {
      backups = []
    }
    render()
  }

  async function updateSettings(patch) {
    try {
      const next = await api.data.mutate('settings:update', { patch })
      onChange(next)
      return next
    } catch (error) {
      toast(errorMessage(error))
      return null
    }
  }

  // ------------------------------------------------------------ account

  els.changePassword.addEventListener('click', () => {
    void (async () => {
      els.accountStatus.textContent = ''
      const currentPassword = els.currentPassword.value
      const newPassword = els.newPassword.value
      if (!currentPassword) return (els.accountStatus.textContent = 'Enter your current password.')
      if (newPassword.length < 8) return (els.accountStatus.textContent = 'The new password must be at least 8 characters.')
      if (newPassword !== els.confirmPassword.value) return (els.accountStatus.textContent = 'The new passwords do not match.')
      try {
        await api.auth.changePassword(currentPassword, newPassword)
        els.currentPassword.value = ''
        els.newPassword.value = ''
        els.confirmPassword.value = ''
        els.accountStatus.textContent = 'Password changed. The vault was re-encrypted.'
      } catch (error) {
        els.accountStatus.textContent = errorMessage(error)
      }
    })()
  })

  els.saveAutolock.addEventListener('click', () => {
    void (async () => {
      const minutes = Number(els.autolock.value)
      if (!Number.isFinite(minutes) || minutes < 0) return (els.accountStatus.textContent = 'Enter 0 or more minutes.')
      await updateSettings({ autoLockMinutes: Math.round(minutes) })
      els.accountStatus.textContent = minutes === 0 ? 'Auto-lock is off.' : `Auto-lock after ${Math.round(minutes)} minutes.`
    })()
  })

  els.reset.addEventListener('click', () => {
    void (async () => {
      const password = els.resetPassword.value
      if (!password) return (els.accountStatus.textContent = 'Type your password to reset app data.')
      const ok = await form({
        title: 'Reset app data?',
        message: 'This deletes your account and all local data. A backup file is the only way back. Continue?',
        confirmLabel: 'Reset everything',
        danger: true
      })
      if (!ok) return
      try {
        await api.auth.reset(password)
        els.resetPassword.value = ''
        toast('App data was reset.')
      } catch (error) {
        els.accountStatus.textContent = errorMessage(error)
      }
    })()
  })

  // ----------------------------------------------------------- YouTube

  els.saveYoutube.addEventListener('click', () => {
    void (async () => {
      els.ytStatus.textContent = ''
      const clientId = els.ytClientId.value.trim()
      const clientSecret = els.ytClientSecret.value.trim()
      if (!clientId) return (els.ytStatus.textContent = 'Enter the Client ID.')
      const updated = await updateSettings({ youtube: { clientId, clientSecret } })
      if (updated) {
        els.ytClientSecret.value = ''
        els.ytStatus.textContent = 'Saved.'
      }
    })()
  })

  // ------------------------------------------------------------ backup

  els.chooseFolder.addEventListener('click', () => {
    void (async () => {
      try {
        const result = await api.backup.chooseFolder()
        if (!result) return
        onChange(result.data)
        els.testResult.textContent = result.test.ok
          ? 'Folder is writable.'
          : `Folder is not writable: ${result.test.error}`
        await refreshBackups()
      } catch (error) {
        els.testResult.textContent = errorMessage(error)
      }
    })()
  })

  els.testFolder.addEventListener('click', () => {
    void (async () => {
      try {
        const result = await api.backup.testFolder()
        els.testResult.textContent = result.ok ? 'Folder is writable.' : `Folder is not writable: ${result.error}`
      } catch (error) {
        els.testResult.textContent = errorMessage(error)
      }
    })()
  })

  els.backupNow.addEventListener('click', () => {
    void (async () => {
      els.backupNowResult.textContent = ''
      const passphrase = els.backupPassphrase.value
      if (passphrase.length < 8) {
        els.backupNowResult.textContent = 'Type a backup passphrase of at least 8 characters.'
        return
      }
      els.backupNowResult.textContent = 'Writing backup…'
      try {
        const result = await api.backup.now(passphrase)
        passphraseInMemory = true
        els.backupPassphrase.value = ''
        onChange(result.data)
        els.backupNowResult.textContent = `Backup written: ${result.name}`
        toast('Backup written.')
        await refreshBackups()
      } catch (error) {
        els.backupNowResult.textContent = errorMessage(error, 'Backup failed.')
      }
    })()
  })

  els.saveAuto.addEventListener('click', () => {
    void (async () => {
      const enabled = els.backupAuto.checked
      const intervalMinutes = Number(els.backupInterval.value)
      if (!Number.isFinite(intervalMinutes) || intervalMinutes < 1) {
        els.backupNowResult.textContent = 'The interval must be 1 minute or more.'
        return
      }
      if (enabled) {
        let passphrase = els.backupPassphrase.value
        if (!passphrase && !passphraseInMemory) {
          const values = await form({
            title: 'Auto backup passphrase',
            message: 'Auto backup keeps the passphrase in memory only while the app is unlocked. Type the backup passphrase (min 8 characters).',
            fields: [{ name: 'passphrase', label: 'Backup passphrase', type: 'password', required: true }],
            confirmLabel: 'Enable auto backup'
          })
          if (!values) return
          passphrase = values.passphrase
        }
        if (passphrase && passphrase.length < 8) {
          els.backupNowResult.textContent = 'The backup passphrase must be at least 8 characters.'
          return
        }
        if (passphrase) {
          try {
            await api.backup.setPassphrase(passphrase)
            passphraseInMemory = true
            els.backupPassphrase.value = ''
          } catch (error) {
            els.backupNowResult.textContent = errorMessage(error)
            return
          }
        }
      }
      const updated = await updateSettings({ backup: { autoBackup: enabled, intervalMinutes: Math.round(intervalMinutes) } })
      if (updated) els.backupNowResult.textContent = enabled ? 'Auto backup is on.' : 'Auto backup is off.'
      render()
    })()
  })

  async function applyBackupPreview(result, sourceLabel) {
    const preview = result.preview
    const message =
      `Backup ${sourceLabel} created ${preview.createdAt ? formatDateTime(preview.createdAt) : 'unknown date'}.\n` +
      `Channels: ${preview.channelCount} (${preview.channels.join(', ') || 'none'}). ` +
      `Videos: ${preview.videos}. Liked scripts: ${preview.likedScripts}.\n\n` +
      'Replace local data: the backup becomes your data.\n' +
      'Merge: adds missing records and keeps the newer copy of each record.'
    const choice = await restoreChoose(message)
    if (!choice) return
    try {
      const next = await api.backup.apply(result.token, choice)
      onChange(next)
      toast(choice === 'merge' ? 'Backup merged.' : 'Backup restored.')
    } catch (error) {
      toast(errorMessage(error, 'Restore failed.'))
    }
  }

  async function openBackupFromFolder(name) {
    const values = await form({
      title: 'Open backup',
      message: `${name}\nType the backup passphrase to decrypt it.`,
      fields: [{ name: 'passphrase', label: 'Backup passphrase', type: 'password', required: true }],
      confirmLabel: 'Open'
    })
    if (!values) return
    try {
      const result = await api.backup.preview(name, values.passphrase)
      await applyBackupPreview(result, name)
    } catch (error) {
      toast(errorMessage(error, 'Could not open the backup.'))
    }
  }

  els.refreshBackups.addEventListener('click', () => void refreshBackups())

  // ----------------------------------------------------------- data import/export

  els.dataExport.addEventListener('click', () => {
    void (async () => {
      els.dataStatus.textContent = 'Exporting…'
      try {
        const result = await api.data.export()
        els.dataStatus.textContent = result?.saved ? `Exported: ${result.path}` : 'Export cancelled.'
        if (result?.saved) toast('Data exported.')
      } catch (error) {
        els.dataStatus.textContent = errorMessage(error)
      }
    })()
  })

  els.dataExample.addEventListener('click', () => {
    void (async () => {
      els.dataStatus.textContent = 'Saving example…'
      try {
        const result = await api.data.example()
        els.dataStatus.textContent = result?.saved ? `Example saved: ${result.path}` : 'Cancelled.'
        if (result?.saved) toast('Example file saved.')
      } catch (error) {
        els.dataStatus.textContent = errorMessage(error)
      }
    })()
  })

  els.dataImport.addEventListener('click', () => {
    void (async () => {
      els.dataStatus.textContent = ''
      try {
        const result = await api.data.import()
        if (!result) {
          els.dataStatus.textContent = 'Import cancelled.'
          return
        }
        const preview = result.preview
        const message =
          `Data file created ${preview.createdAt ? formatDateTime(preview.createdAt) : 'unknown date'}.\n` +
          `Channels: ${preview.channelCount} (${preview.channels.join(', ') || 'none'}). ` +
          `Videos: ${preview.videos}. Liked scripts: ${preview.likedScripts}.\n\n` +
          'Replace local data: the file becomes your data.\n' +
          'Merge: adds missing records and keeps the newer copy of each record.'
        const choice = await restoreChoose(message)
        if (!choice) return
        const next = await api.data.importApply(result.token, choice)
        onChange(next)
        toast(choice === 'merge' ? 'Data merged.' : 'Data imported.')
        els.dataStatus.textContent = choice === 'merge' ? 'Merged.' : 'Imported.'
      } catch (error) {
        els.dataStatus.textContent = errorMessage(error, 'Import failed.')
        toast(errorMessage(error, 'Import failed.'))
      }
    })()
  })

  els.syncNow.addEventListener('click', () => {
    void (async () => {
      try {
        const check = await api.backup.syncCheck()
        if (!check.newer) {
          toast(`Already up to date. The newest backup (${formatDateTime(check.backup.createdAt)}) is not newer than your last change.`)
          return
        }
        await openBackupFromFolder(check.backup.name)
        await refreshBackups()
      } catch (error) {
        toast(errorMessage(error, 'Sync failed.'))
      }
    })()
  })

  // Reset transient "this session" flags on lock: the main process wipes the passphrase.
  function onLocked() {
    passphraseInMemory = false
    backups = []
    els.backupPassphrase.value = ''
  }

  return { render, refreshBackups, onLocked, resetState: onLocked }
}
