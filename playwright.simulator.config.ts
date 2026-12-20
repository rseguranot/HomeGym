import { defineConfig, devices } from '@playwright/test'

const publicInstallable = process.env.HG_INSTALLABLE_PUBLIC === '1'
const baseURL = publicInstallable ? 'https://d21tf1ky39nnuh.cloudfront.net' : 'http://127.0.0.1:4198'
export default defineConfig({
  testDir: 'tests/simulator',
  ...(publicInstallable ? { testMatch: 'installable.spec.ts' } : {}),
  outputDir: publicInstallable ? 'test-results/public-installable' : 'test-results/phone-test',
  timeout: 40000,
  workers: 2,
  use: { baseURL, trace: 'retain-on-failure' },
  webServer: publicInstallable ? undefined : {
    command:
      'vite preview --host 127.0.0.1 --port 4198 --strictPort --bypass-lock --outDir private/sim-tests',
    url: baseURL + '/simulador/',
  },
  projects: [
    { name: 'Chromium', use: { ...(publicInstallable ? devices['Pixel 7'] : {}), browserName: 'chromium' } },
    { name: 'WebKit', use: { ...(publicInstallable ? devices['iPhone 14'] : {}), browserName: 'webkit' } },
  ],
})
