const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');

const outputDir = process.env.PEGAWAI_PREVIEW_DIR || '/tmp/radjabaru-pegawai-preview';
test.use({ serviceWorkers: 'block' });

async function prepareSafePegawaiPage(page) {
  await page.addInitScript(() => {
    localStorage.setItem(
      'radja_access_profile',
      JSON.stringify({ role: 'employee', account: { id: 'e2e-pegawai-local' } }),
    );
  });

  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith('/login.html')) {
      await route.abort();
      return;
    }
    if (!url.hostname.endsWith('.supabase.co')) {
      await route.continue();
      return;
    }
    if (request.resourceType() === 'websocket') {
      await route.abort();
      return;
    }
    if (url.pathname.endsWith('/auth/v1/user')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'e2e-pegawai-local',
          app_metadata: {
            role: 'employee',
            access_account_id: 'e2e-pegawai-local',
            employee_id: 'e2e-pegawai-local',
          },
          user_metadata: { role: 'employee' },
        }),
      });
      return;
    }
    if (url.pathname.endsWith('/rest/v1/rpc/rls_employee_profile')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'e2e-pegawai-local',
          name: 'PEGAWAI UJI',
          bagian: 'OPERASIONAL',
          kelompok_form: 'UMUM',
        }),
      });
      return;
    }
    if (url.pathname.endsWith('/rest/v1/rpc/rls_app_role')) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '"employee"' });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
}

test('Pegawai tampil pada mobile dan desktop dengan backend sintetis', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await prepareSafePegawaiPage(page);
  fs.mkdirSync(outputDir, { recursive: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/pegawai/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.app')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.app-header')).toBeVisible();
  await page.screenshot({
    path: path.join(outputDir, 'pegawai-mobile.png'),
    timeout: 5_000,
    animations: 'disabled',
  });

  const desktopPage = await page.context().newPage();
  const desktopErrors = [];
  desktopPage.on('pageerror', (error) => desktopErrors.push(error.message));
  await prepareSafePegawaiPage(desktopPage);
  await desktopPage.setViewportSize({ width: 1440, height: 1000 });
  await desktopPage.goto('/pegawai/', { waitUntil: 'domcontentloaded' });
  await expect(desktopPage.locator('.app')).toBeVisible({ timeout: 20_000 });
  await desktopPage.screenshot({
    path: path.join(outputDir, 'pegawai-desktop.png'),
    timeout: 5_000,
    animations: 'disabled',
    clip: { x: 0, y: 0, width: 1440, height: 1000 },
  });
  const unexpected = (errors) =>
    errors.filter((message) => !message.includes("Failed to read the 'localStorage' property"));
  expect(unexpected(desktopErrors), desktopErrors.join('\n')).toEqual([]);
  expect(unexpected(pageErrors), pageErrors.join('\n')).toEqual([]);
});
