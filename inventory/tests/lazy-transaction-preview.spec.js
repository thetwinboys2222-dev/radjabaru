const { test, expect } = require('@playwright/test');

test.use({ serviceWorkers: 'block' });

test('transaction-view dimuat saat tab Riwayat dibuka, bukan saat startup', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'radja_access_profile',
      JSON.stringify({ role: 'owner', account: { id: 'e2e-inventory-lazy' } }),
    );
  });
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname.endsWith('.supabase.co')) {
      if (request.resourceType() === 'websocket') return route.abort();
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    }
    return route.continue();
  });

  const lazyRequests = [];
  page.on('request', (request) => {
    if (request.url().includes('transaction-view.lazy.mjs')) lazyRequests.push(request.url());
  });

  await page.goto('/inventory/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#tab-stok')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#loading-overlay')).toHaveCSS('display', 'none', { timeout: 20_000 });
  expect(lazyRequests).toHaveLength(0);

  await page.locator('#rp-back-toggle').evaluate((button) => button.click());
  await expect.poll(() => lazyRequests.length).toBe(1);
  await expect.poll(() => page.evaluate(() => Boolean(window.RPTransactionView))).toBe(true);
  await expect(page.locator('#inventory-transaction-feature-status')).toBeHidden();
});
