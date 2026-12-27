// In-app confirmation dialog. Used instead of window.confirm: a native dialog
// takes focus away from the window and breaks maximize on Windows afterwards.
export function createConfirm({ elements }) {
  const { root, title, message, confirmButton, cancelButton } = elements

  let resolver = null
  let lastFocused = null

  function onKeyDown(event) {
    if (root.hidden) return
    // Keep every key away from the prompter shortcuts behind the dialog.
    event.stopPropagation()

    if (event.key === 'Escape') {
      event.preventDefault()
      close(false)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      close(true)
    } else if (event.key === 'Tab') {
      event.preventDefault()
      const next = document.activeElement === confirmButton ? cancelButton : confirmButton
      next.focus({ preventScroll: true })
    }
  }

  function close(result) {
    if (!resolver) return
    const resolve = resolver
    resolver = null
    root.hidden = true
    document.removeEventListener('keydown', onKeyDown, true)
    if (lastFocused instanceof HTMLElement) lastFocused.focus({ preventScroll: true })
    resolve(result)
  }

  confirmButton.addEventListener('click', () => close(true))
  cancelButton.addEventListener('click', () => close(false))
  root.addEventListener('mousedown', (event) => {
    if (event.target === root) close(false)
  })

  return function confirm({ title: titleText, message: messageText, confirmLabel = 'OK' }) {
    if (resolver) close(false)

    lastFocused = document.activeElement
    title.textContent = titleText
    message.textContent = messageText
    confirmButton.textContent = confirmLabel
    root.hidden = false
    document.addEventListener('keydown', onKeyDown, true)
    cancelButton.focus({ preventScroll: true })

    return new Promise((resolve) => {
      resolver = resolve
    })
  }
}
