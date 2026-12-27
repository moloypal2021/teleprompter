// Script editor: title, body and debounced autosave.
const SAVE_DELAY_MS = 500

export function createEditor({ api, elements, onSaved }) {
  const { titleInput, bodyInput, status } = elements

  let currentId = null
  let timer = 0
  let pending = false
  let saveChain = Promise.resolve()

  function setStatus(value) {
    status.textContent = value
  }

  function cancelPendingSave() {
    if (timer) {
      window.clearTimeout(timer)
      timer = 0
    }
    pending = false
  }

  async function save() {
    if (timer) {
      window.clearTimeout(timer)
      timer = 0
    }
    pending = false
    if (!currentId) return

    const id = currentId
    const title = titleInput.value
    const body = bodyInput.value
    const updated = await api.scripts.update(id, { title, body })

    // The editor may have moved on to another script while saving.
    if (currentId !== id) return
    if (updated) {
      setStatus('Saved')
      onSaved(updated)
    }
  }

  function queueSave() {
    saveChain = saveChain.then(save).catch(() => {
      if (currentId) setStatus('Not saved')
    })
    return saveChain
  }

  function scheduleSave() {
    if (!currentId) return
    pending = true
    setStatus('Saving…')
    if (timer) window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      timer = 0
      queueSave()
    }, SAVE_DELAY_MS)
  }

  /** Save pending edits now. Resolves when all queued saves are done. */
  function flush() {
    if (timer || pending) return queueSave()
    return saveChain
  }

  function load(script) {
    cancelPendingSave()
    if (!script) {
      currentId = null
      titleInput.value = ''
      bodyInput.value = ''
      titleInput.disabled = true
      bodyInput.disabled = true
      setStatus('')
      return
    }
    currentId = script.id
    titleInput.disabled = false
    bodyInput.disabled = false
    titleInput.value = script.title
    bodyInput.value = script.body
    setStatus('')
  }

  function focusTitle() {
    titleInput.focus()
    titleInput.select()
  }

  titleInput.addEventListener('input', scheduleSave)
  bodyInput.addEventListener('input', scheduleSave)

  return { load, flush, cancelPendingSave, focusTitle }
}
