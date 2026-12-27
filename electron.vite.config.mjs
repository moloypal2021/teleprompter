import { defineConfig } from 'electron-vite'

// electron-vite resolves the default entries:
//   main     -> src/main/index.js
//   preload  -> src/preload/index.js
//   renderer -> src/renderer/index.html
export default defineConfig({
  main: {},
  preload: {
    build: {
      // A sandboxed preload can only load Electron modules. Bundle everything else.
      externalizeDeps: false
    }
  },
  renderer: {}
})
