import { defineConfig, devices } from '@playwright/test'
export default defineConfig({
  testDir: 'tests/e2e',
  retries: 0,
  timeout: 45000,
  use: { baseURL: 'http://127.0.0.1:4173', trace: 'retain-on-failure' },
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort --bypass-lock',
    url: 'http://127.0.0.1:4173',
  },
  projects: [
    { name: 'Android', use: { ...devices['Pixel 7'], browserName: 'chromium' } },
    { name: 'iPhone', use: { ...devices['iPhone 14'], browserName: 'webkit' } },
  ],
})
