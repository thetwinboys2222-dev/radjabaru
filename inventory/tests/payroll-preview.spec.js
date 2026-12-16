const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');

const outputDir = process.env.PAYROLL_PREVIEW_DIR || '/tmp/radjabaru-payroll-preview';

test.use({ serviceWorkers: 'block' });

async function prepareSafePayrollPage(page) {
  await page.addInitScript(() => {
    localStorage.setItem(
      'radja_access_profile',
      JSON.stringify({ role: 'owner', account: { id: 'e2e-payroll-local' } }),
    );
  });

  // Seluruh request Supabase dari halaman Payroll diganti respons sintetis.
  // Tes tidak membaca atau menulis data produksi.
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname.endsWith('.supabase.co')) {
      if (route.request().resourceType() === 'websocket') {
        await route.abort();
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '[]',
      });
      return;
    }
    await route.continue();
  });
}

test('Payroll Pengaturan tampil pada ukuran mobile dan desktop tanpa mengakses Supabase', async ({
  page,
}) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await prepareSafePayrollPage(page);
  fs.mkdirSync(outputDir, { recursive: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/payroll/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.card-setting')).toBeVisible();
  await page.locator('.card-setting').click();
  await expect(page.locator('#settingPage.active .page-title')).toHaveText('Pengaturan');
  await expect(page.locator('#employeeMasterAccordion')).toBeVisible();
  await page.evaluate(() => {
    const dropdown = document.getElementById('set_peg_dropdown');
    dropdown.replaceChildren(new Option('', ''), new Option('PEGAWAI UJI', 'PEGAWAI UJI'));
    dropdown.value = 'PEGAWAI UJI';
    const selectButton = document.getElementById('set_peg_dropdown_custom');
    selectButton.textContent = 'PEGAWAI UJI';
    selectButton.setAttribute('aria-label', 'Nama Pegawai: PEGAWAI UJI');
    document.getElementById('set_peg_reset_pin_panel').style.display = 'block';
  });
  await expect(page.locator('#set_peg_reset_pin_panel')).toBeVisible();
  await expect(page.locator('#set_peg_reset_pin')).toHaveAttribute('maxlength', '6');
  await expect(page.locator('#set_peg_reset_pin')).toHaveAttribute('aria-invalid', 'false');
  await expect(page.locator('#set_peg_reset_pin_message')).toHaveAttribute('aria-live', 'polite');
  await expect(page.locator('#btnResetPegawaiPin')).toContainText('RESET PIN');
  await page.screenshot({
    path: path.join(outputDir, 'payroll-settings-mobile.png'),
    fullPage: true,
  });

  await page.locator('#set_peg_reset_pin').fill('123');
  await page.locator('#set_peg_reset_pin_confirm').fill('123');
  await page.evaluate(() => {
    const dropdown = document.getElementById('set_peg_dropdown');
    dropdown.replaceChildren(new Option('', ''), new Option('PEGAWAI UJI', 'PEGAWAI UJI'));
    dropdown.value = 'PEGAWAI UJI';
    const selectButton = document.getElementById('set_peg_dropdown_custom');
    selectButton.textContent = 'PEGAWAI UJI';
    selectButton.setAttribute('aria-label', 'Nama Pegawai: PEGAWAI UJI');
  });
  await page.locator('#btnResetPegawaiPin').click();
  await expect(page.locator('#set_peg_reset_pin')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#set_peg_reset_pin')).toBeFocused();
  await expect(page.locator('#set_peg_reset_pin_message')).toHaveAttribute(
    'data-state',
    'validation-error',
  );
  await page.screenshot({
    path: path.join(outputDir, 'payroll-settings-reset-pin-error.png'),
    fullPage: true,
  });

  await page.locator('#set_peg_reset_pin').fill('');
  await page.locator('#set_peg_reset_pin_confirm').fill('');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(page.locator('#settingPage.active .page-title')).toBeVisible();
  await page.screenshot({
    path: path.join(outputDir, 'payroll-settings-desktop.png'),
    fullPage: true,
  });
  expect(pageErrors, pageErrors.join('\n')).toEqual([]);
});
