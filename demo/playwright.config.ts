import { defineConfig } from '@playwright/test'
const preview = !!process.env.PREVIEW
const port = preview ? 4187 : 5187
const baseURL = 'http://127.0.0.1:' + port + (process.env.VITE_BASE_PATH || '/')
export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.spec.ts',
  workers: 1,
  use: {
    baseURL,
    channel: process.env.CHROME_CHANNEL || 'chrome',
    viewport: { width: 1440, height: 980 },
  },
  webServer: {
    command:
      'npm run ' +
      (preview ? 'preview' : 'dev') +
      ' -- --host 127.0.0.1 --strictPort --port ' +
      port,
    url: baseURL,
  },
})
