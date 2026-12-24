import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

const resolve = (path: string) => fileURLToPath(new URL(path, import.meta.url))
const sdk = resolve('../dist/imkey-web3-provider.esm.js')
export default defineConfig(({ mode }) => ({
  base: loadEnv(mode, process.cwd(), 'VITE_').VITE_BASE_PATH || './',
  plugins: [react()],
  resolve: {
    alias: [
      { find: '@imkey/web3-provider', replacement: sdk },
      { find: /^events$/, replacement: 'events/' },
      { find: /^buffer$/, replacement: 'buffer/' },
      { find: /^process$/, replacement: 'process/browser' },
    ],
  },
  server: { fs: { allow: [resolve('.'), sdk] } },
  build: {
    target: 'es2020',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id === sdk) return 'imkey'
          if (id.includes('/@ethersproject/') || id.includes('/ethers/')) return 'ethers'
        },
      },
    },
  },
  test: { include: ['tests/**/*.test.ts'] },
}))
