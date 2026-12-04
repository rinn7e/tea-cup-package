import { defineConfig, devices } from '@playwright/test'

// The example app runs on its own port (see its vite.config.ts) so a server
// of another example app is never reused by mistake.
const appUrl = 'http://localhost:5185'

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: 'list',
  timeout: 20_000,
  use: {
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    actionTimeout: 5_000,
    navigationTimeout: 10_000,
    baseURL: process.env.BASE_URL || appUrl,
  },
  expect: {
    timeout: 5_000,
  },
  projects: [
    {
      // Mouse, keys and a trackpad
      name: 'desktop',
      testMatch: 'desktop/**/*.spec.ts',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      // A phone: touch swipes, pinches and taps
      name: 'touch',
      testMatch: 'touch/**/*.spec.ts',
      use: { ...devices['Pixel 7'] },
    },
  ],
  webServer: {
    command: 'pnpm run dev',
    url: appUrl,
    cwd: '../example-app',
    reuseExistingServer: !process.env.CI,
  },
})
