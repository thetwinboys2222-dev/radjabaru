const { test, expect } = require('@playwright/test');

async function prepareInventoryPage(page) {
  await page.addInitScript(() => {
    localStorage.setItem(
      'radja_access_profile',
      JSON.stringify({ role: 'owner', account: { id: 'e2e-local' } }),
    );
  });

  // Smoke test harus deterministik dan tidak boleh membaca/menulis database live.
  // Semua request HTTP Supabase dikembalikan sebagai koleksi kosong yang valid;
  // navigasi, loading state, dan validasi UI tetap dijalankan oleh aplikasi asli.
  await page.route('**://*.supabase.co/**', async (route) => {
    if (route.request().resourceType() === 'websocket') {
      await route.abort();
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '[]',
    });
  });
}

test('aplikasi terbuka tanpa page error dan elemen utama tampil', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await prepareInventoryPage(page);
  await page.goto('/inventory/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('body')).toBeVisible();
  await expect(page.locator('body')).toContainText(/Radja|Inventory|Stok/i);
  await expect(page.locator('#btn-reset-data')).toHaveText(/RESET SEMUA DATA INVENTORY \+ PAYROLL/);

  await page.waitForTimeout(2_000);
  expect(pageErrors, pageErrors.join('\n')).toEqual([]);
});

test('asset lokal utama dapat dimuat', async ({ request }) => {
  for (const path of [
    '/inventory/index.html',
    '/inventory/manifest.json',
    '/inventory/service-worker.js',
    '/inventory/icon-192.png',
  ]) {
    const response = await request.get(path);
    expect(response.ok(), `${path}: ${response.status()}`).toBeTruthy();
  }
});

test('validasi stok menolak warna kosong dan placeholder', async ({ page }) => {
  await prepareInventoryPage(page);
  await page.goto('/inventory/', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => page.evaluate(() => typeof window._isValidStockColor)).toBe('function');

  const results = await page.evaluate(() => [
    window._isValidStockColor(''),
    window._isValidStockColor('   '),
    window._isValidStockColor('Pilih Warna'),
    window._isValidStockColor('ARMY'),
  ]);
  expect(results).toEqual([false, false, false, true]);
});

test('startup backend uji dan navigasi utama berjalan', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await prepareInventoryPage(page);
  await page.goto('/inventory/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#config-screen')).toBeHidden({ timeout: 20_000 });
  await expect(page.locator('#loading-overlay')).toHaveCSS('display', 'none', { timeout: 20_000 });
  await expect(page.locator('#tab-stok')).toBeVisible();

  await page.getByRole('button', { name: 'Buka menu navigasi' }).click();
  await expect(page.getByRole('button', { name: 'Input Stok' })).toBeVisible();
  await page.getByRole('button', { name: 'Input Stok' }).click();
  await expect(page.locator('#tab-input')).toBeVisible();
  const homeButton = page.locator('#rp-main-menu-button');
  await expect(homeButton).toBeVisible();
  await expect(homeButton).toHaveAttribute('aria-label', 'Kembali ke Stok Produk');
  await homeButton.click();
  await expect(page.locator('#tab-stok')).toBeVisible();
  await expect(homeButton).toHaveAttribute('aria-label', 'Kembali ke Menu Utama');
  await homeButton.click();
  await expect(page.locator('#tab-stok')).toBeVisible();
  await expect(page).toHaveURL(/\/inventory\/?$/);
  await page.getByRole('button', { name: 'Buka menu navigasi' }).click();
  await page.getByRole('button', { name: 'Input Stok' }).click();
  await expect(page.locator('#tab-input')).toBeVisible();
  await page.evaluate(() => history.back());
  await expect(page.locator('#tab-stok')).toBeVisible();

  expect(pageErrors, pageErrors.join('\n')).toEqual([]);
});
