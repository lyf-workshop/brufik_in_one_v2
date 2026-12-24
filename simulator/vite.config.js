import { defineConfig } from 'vite'
const local = { host: '127.0.0.1', port: 5178, strictPort: true }
export default defineConfig({
  base: './',
  server: local,
  preview: local,
  build: { rollupOptions: { output: { manualChunks: { three: ['three'] } } } }
})
