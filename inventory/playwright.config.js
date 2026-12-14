const fs = require('node:fs');
const { defineConfig } = require('@playwright/test');

const storageState = process.env.INVENTORY_E2E_STORAGE_STATE;
const executablePath =
  process.env.PLAYWRIGHT_EXECUTABLE_PATH ||
  (process.platform === 'linux' ? '/usr/bin/chromium' : undefined);

module.exports = defineConfig({
  testDir: './tests',
  timeout: 30_000,
  use: {
    baseURL: 'http://127.0.0.1:4173/inventory',
    headless: true,
    ...(executablePath ? { launchOptions: { executablePath } } : {}),
    ...(storageState && fs.existsSync(storageState) ? { storageState } : {}),
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'python3 -m http.server 4173 --directory ..',
    url: 'http://127.0.0.1:4173/inventory/',
    reuseExistingServer: true,
    timeout: 15_000,
  },
});
