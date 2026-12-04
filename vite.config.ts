import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  // Relative asset paths, so the build works under a GitHub Pages subpath.
  base: './',
  plugins: [react()],
  // The lazily loaded editor chunk (CodeMirror + language modes) is ~670 kB; it only loads when a file is opened.
  build: { chunkSizeWarningLimit: 800 },
})
