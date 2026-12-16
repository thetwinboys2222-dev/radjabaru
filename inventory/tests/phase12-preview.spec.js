const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');

const outputDir = process.env.INVENTORY_PREVIEW_DIR || '/tmp/radjabaru-inventory-preview';

test.use({ serviceWorkers: 'block' });

async function prepareSafeInventoryPage(page) {
  await page.addInitScript(() => {
    localStorage.setItem(
      'radja_access_profile',
      JSON.stringify({ role: 'owner', account: { id: 'e2e-inventory-local' } }),
    );
  });
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname.endsWith('.supabase.co')) {
      if (request.resourceType() === 'websocket') return route.abort();
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '[]',
      });
    }
    return route.continue();
  });
}

test('Inventory shell tampil mobile dan desktop dengan backend sintetis', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  fs.mkdirSync(outputDir, { recursive: true });
  await prepareSafeInventoryPage(page);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/inventory/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#tab-stok')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#loading-overlay')).toHaveCSS('display', 'none', { timeout: 20_000 });
  await page.screenshot({ path: path.join(outputDir, 'inventory-mobile.png'), fullPage: true });

  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(page.locator('#tab-stok')).toBeVisible();
  await page.screenshot({ path: path.join(outputDir, 'inventory-desktop.png'), fullPage: true });
  expect(errors, errors.join('\n')).toEqual([]);
});
