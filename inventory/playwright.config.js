const fs = require('node:fs');
const { defineConfig } = require('@playwright/test');

const storageState = process.env.INVENTORY_E2E_STORAGE_STATE;
const systemChromium =
  process.platform === 'linux' && fs.existsSync('/usr/bin/chromium')
    ? '/usr/bin/chromium'
    : undefined;
const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH || systemChromium;
const smokeBaseUrl = process.env.RADJABARU_SMOKE_BASE_URL || 'http://127.0.0.1:4173';
const useLocalPreview = new URL(smokeBaseUrl).hostname === '127.0.0.1';

module.exports = defineConfig({
  testDir: './tests',
  timeout: 30_000,
  use: {
    baseURL: `${smokeBaseUrl.replace(/\/$/, '')}/inventory`,
    headless: true,
    ...(executablePath ? { launchOptions: { executablePath } } : {}),
    ...(storageState && fs.existsSync(storageState) ? { storageState } : {}),
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  ...(useLocalPreview
    ? {
        webServer: {
          command: 'python3 -m http.server 4173 --directory ..',
          url: 'http://127.0.0.1:4173/inventory/',
          reuseExistingServer: true,
          timeout: 15_000,
        },
      }
    : {}),
});
