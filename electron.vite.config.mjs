import { defineConfig } from 'electron-vite'

// electron-vite resolves the default entries:
//   main     -> src/main/index.js
//   preload  -> src/preload/index.js
//   renderer -> src/renderer/index.html
export default defineConfig({
  main: {
    build: {
      // electron-store is ESM only. Bundle it into the CommonJS main output so
      // the packaged app does not need node_modules at runtime.
      externalizeDeps: { exclude: ['electron-store'] }
    }
  },
  preload: {
    build: {
      // A sandboxed preload can only load Electron modules. Bundle everything else.
      externalizeDeps: false
    }
  },
  renderer: {}
})
