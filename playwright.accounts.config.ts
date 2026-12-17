import { defineConfig, devices } from '@playwright/test'
const baseURL = (port: number) => 'http://127.0.0.1:' + port
export default defineConfig({
  testDir: 'tests/accounts-mobile',
  timeout: 60000,
  workers: 1,
  outputDir: 'test-results/accounts',
  webServer: [4191, 4192, 4193, 4194, 4196, 4197, 4199, 4200, 4201, 4202].map((port) => ({
    command: port >= 4201 ? 'npx tsx tests/accounts-mobile/recovery-server.ts' : 'npx tsx server/lab.ts',
    env: { HG_LAB_PORT: String(port) },
    url: baseURL(port),
  })),
  projects: [
    { name: 'Chromium', use: { ...devices['Pixel 7'], browserName: 'chromium', baseURL: baseURL(4191) } },
    { name: 'WebKit', use: { ...devices['iPhone 14'], browserName: 'webkit', baseURL: baseURL(4192) } },
  ],
})
