// Custom title bar: window buttons and the always-on-top switch.
export function createTitlebar({ api, elements, onAlwaysOnTopChange }) {
  const { minimizeButton, maximizeButton, closeButton, alwaysOnTopInput } = elements

  function setMaximized(maximized) {
    document.body.classList.toggle('is-maximized', maximized)
    const label = maximized ? 'Restore' : 'Maximize'
    maximizeButton.title = label
    maximizeButton.setAttribute('aria-label', label)
  }

  function showAlwaysOnTop(enabled) {
    alwaysOnTopInput.checked = enabled
  }

  minimizeButton.addEventListener('click', () => {
    void api.window.minimize()
  })
  maximizeButton.addEventListener('click', () => {
    void api.window.toggleMaximize()
  })
  closeButton.addEventListener('click', () => {
    void api.window.close()
  })

  alwaysOnTopInput.addEventListener('change', async () => {
    const wanted = alwaysOnTopInput.checked
    try {
      const applied = await api.alwaysOnTop.set(wanted)
      showAlwaysOnTop(applied)
      onAlwaysOnTopChange(applied)
    } catch {
      showAlwaysOnTop(!wanted)
    }
  })

  api.window.onStateChange(({ maximized }) => setMaximized(maximized))
  api.alwaysOnTop.onStateChange((enabled) => {
    showAlwaysOnTop(enabled)
    onAlwaysOnTopChange(enabled)
  })

  void (async () => {
    const [maximized, alwaysOnTop] = await Promise.all([
      api.window.isMaximized(),
      api.alwaysOnTop.get()
    ])
    setMaximized(maximized)
    showAlwaysOnTop(alwaysOnTop)
    onAlwaysOnTopChange(alwaysOnTop)
  })()
}
