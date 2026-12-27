// Small shared UI helpers: element lookup, error text, dates, toast and form dialogs.
export const byId = (id) => document.getElementById(id)

export function errorMessage(error, fallback = 'Something went wrong.') {
  const raw = error && typeof error.message === 'string' ? error.message : String(error ?? '')
  const marker = raw.lastIndexOf('Error: ')
  const text = (marker >= 0 ? raw.slice(marker + 7) : raw).trim()
  return text || fallback
}

export function el(tag, className = '', text = '') {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text) node.textContent = text
  return node
}

export function formatUpdated(iso) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date)
}

export function formatDateTime(iso) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).format(date)
}

export function formatSize(bytes) {
  if (!Number.isFinite(bytes)) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export function createToast(root) {
  let timer = 0
  return function toast(message, ms = 3200) {
    root.textContent = message
    root.hidden = false
    window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      root.hidden = true
    }, ms)
  }
}

function buildField(field) {
  const label = el('label', 'field')
  const caption = el('span', 'field__label', field.label)
  if (field.hint) {
    const hint = el('span', 'muted small', ` ${field.hint}`)
    caption.append(hint)
  }
  label.append(caption)

  let input
  if (field.type === 'textarea') {
    input = el('textarea', 'input input--area')
    input.rows = field.rows ?? 3
  } else if (field.type === 'select') {
    input = el('select', 'select')
    for (const option of field.options ?? []) {
      const node = el('option', '', option.label)
      node.value = option.value
      input.append(node)
    }
  } else {
    input = el('input', 'input')
    input.type = field.type ?? 'text'
    if (field.min !== undefined) input.min = String(field.min)
    if (field.max !== undefined) input.max = String(field.max)
    if (field.step !== undefined) input.step = String(field.step)
    if (field.spellcheck === false) input.spellcheck = false
  }
  input.name = field.name
  if (field.placeholder) input.placeholder = field.placeholder
  if (field.value !== undefined && field.value !== null) input.value = String(field.value)
  if (field.required) input.required = true
  label.append(input)
  return label
}

export function createFormDialog({ root, box, title, message, fields, error, okButton, cancelButton }) {
  let resolver = null
  let lastFocused = null

  function close(result) {
    if (!resolver) return
    const resolve = resolver
    resolver = null
    root.hidden = true
    error.textContent = ''
    if (lastFocused instanceof HTMLElement) lastFocused.focus({ preventScroll: true })
    resolve(result)
  }

  function collect() {
    const values = {}
    for (const field of fields) {
      const input = box.elements.namedItem(field.name)
      if (!input) continue
      values[field.name] = field.type === 'checkbox' ? input.checked : input.value
    }
    return values
  }

  box.addEventListener('submit', (event) => {
    event.preventDefault()
    if (typeof box.reportValidity === 'function' && !box.reportValidity()) return
    close(collect())
  })
  cancelButton.addEventListener('click', () => close(null))
  root.addEventListener('mousedown', (event) => {
    if (event.target === root) close(null)
  })
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close(null)
    }
  })

  return function ask(options) {
    if (resolver) close(null)
    lastFocused = document.activeElement
    title.textContent = options.title ?? ''
    message.textContent = options.message ?? ''
    message.hidden = !options.message
    error.textContent = ''
    fields = options.fields ?? []
    const container = root.querySelector('#form-fields')
    container.replaceChildren(...fields.map(buildField))
    okButton.textContent = options.confirmLabel ?? 'OK'
    okButton.classList.toggle('btn--primary', options.danger !== true)
    okButton.classList.toggle('btn--danger-solid', options.danger === true)
    root.hidden = false
    const first = box.querySelector('input, textarea, select')
    if (first) first.focus({ preventScroll: true })
    return new Promise((resolve) => {
      resolver = resolve
    })
  }
}

/** Small choice dialog used for Replace / Merge after a backup preview. */
export function createRestoreDialog({ root, text, replaceButton, mergeButton, cancelButton }) {
  let resolver = null
  let lastFocused = null

  function close(result) {
    if (!resolver) return
    const resolve = resolver
    resolver = null
    root.hidden = true
    if (lastFocused instanceof HTMLElement) lastFocused.focus({ preventScroll: true })
    resolve(result)
  }

  replaceButton.addEventListener('click', () => close('replace'))
  mergeButton.addEventListener('click', () => close('merge'))
  cancelButton.addEventListener('click', () => close(null))
  root.addEventListener('mousedown', (event) => {
    if (event.target === root) close(null)
  })
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      close(null)
    }
  })

  return function choose(message) {
    if (resolver) close(null)
    lastFocused = document.activeElement
    text.textContent = message
    root.hidden = false
    mergeButton.focus({ preventScroll: true })
    return new Promise((resolve) => {
      resolver = resolve
    })
  }
}
