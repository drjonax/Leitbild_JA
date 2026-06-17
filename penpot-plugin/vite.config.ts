import { defineConfig } from 'vite'
import { resolve } from 'node:path'

export default defineConfig({
  build: {
    outDir: 'dist',
    rollupOptions: {
      input: {
        plugin: resolve(__dirname, 'src/plugin.ts'),
        index: resolve(__dirname, 'index.html'),
      },
      output: {
        entryFileNames: chunk => chunk.name === 'plugin' ? 'plugin.js' : '[name].js',
      },
    },
  },
  resolve: {
    alias: {
      '@leitbild-penpot': resolve(__dirname, '../src/packs/process-plant/surfaces/penpot'),
    },
  },
})
