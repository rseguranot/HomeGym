import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:4198'
export default defineConfig({
  testDir: 'tests/simulator',
  outputDir: 'test-results/phone-test',
  timeout: 40000,
  workers: 2,
  use: { baseURL, trace: 'retain-on-failure' },
  webServer: {
    command:
      'vite preview --host 127.0.0.1 --port 4198 --strictPort --bypass-lock --outDir private/sim-tests',
    url: baseURL + '/simulador/',
  },
  projects: [
    { name: 'Chromium', use: { browserName: 'chromium' } },
    { name: 'WebKit', use: { browserName: 'webkit' } },
  ],
})
