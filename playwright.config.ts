import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  timeout: 30000,
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:3291',
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  },
  webServer: {
    command: 'node server.js',
    url: 'http://127.0.0.1:3291',
    env: {
      PORT: '3291',
      HOST: '127.0.0.1',
      PATCHPAD_DB: ':memory:',
      PATCHPAD_PASSWORD: '',
      PATCHPAD_LIBRARY_PASSWORD: '',
      PATCHPAD_PATH: '',
    },
    reuseExistingServer: false,
  },
})
