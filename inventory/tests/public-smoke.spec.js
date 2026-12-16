const { test, expect } = require('@playwright/test');

test.use({ serviceWorkers: 'block', storageState: { cookies: [], origins: [] } });

const pages = [
  { path: '/', title: /RadjaBaru · Pusat Operasional/i },
  { path: '/login.html', title: /Masuk · RadjaBaru/i },
  { path: '/payroll/', title: /Payroll Radja/i },
  { path: '/pegawai/', title: /Input Data — Radja Production/i },
  { path: '/inventory/', title: /Radja Production - App/i },
  { path: '/Pesanan/', title: /RADJA Konveksi/i },
];

const mainAssets = [
  '/manifest.json',
  '/sw.js',
  '/login.css?v=88',
  '/login-mobile.css?v=72',
  '/shared/auth-transition.css?v=122',
  '/shared/auth-transition.js?v=111',
  '/assets/fonts/fonts.css',
  '/app/workspace-team.webp',
  '/payroll/manifest.json',
  '/payroll/sw.js',
  '/payroll/js/employee-approvals.js?v=12',
  '/pegawai/manifest.json',
  '/pegawai/sw.js',
  '/pegawai/icon-192.png',
  '/pegawai/apple-touch-icon.png',
  '/pegawai/js/app.js',
  '/inventory/manifest.json',
  '/inventory/service-worker.js',
  '/inventory/styles/app.css',
  '/inventory/icon-192.png',
  '/inventory/icon-512.png',
  '/Pesanan/manifest.json',
  '/Pesanan/sw.js',
  '/Pesanan/js/app.js',
  '/Pesanan/radja-kids-bg.webp',
];

const viewports = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 1000 },
];

async function mockSupabase(page) {
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!url.hostname.endsWith('.supabase.co')) {
      await route.continue();
      return;
    }

    if (request.resourceType() === 'websocket') {
      await route.abort();
      return;
    }

    const isAuthRequest = url.pathname.startsWith('/auth/v1/');
    const isCurrentUser = url.pathname.endsWith('/auth/v1/user');
    const status = isCurrentUser ? 401 : 200;
    const body = isCurrentUser
      ? JSON.stringify({ message: 'Synthetic unauthenticated session' })
      : isAuthRequest
        ? JSON.stringify({})
        : JSON.stringify([]);

    await route.fulfill({
      status,
      contentType: 'application/json',
      body,
    });
  });
}

for (const viewport of viewports) {
  test(`halaman publik dan route aplikasi lulus smoke test pada ${viewport.name}`, async ({
    page,
    request,
  }) => {
    test.setTimeout(60_000);
    const runtimeErrors = [];
    const sameOriginNotFound = [];
    const base = new URL(test.info().project.use.baseURL);

    page.on('pageerror', (error) => {
      runtimeErrors.push(`${error.name}: ${error.message}`);
    });
    page.on('console', (message) => {
      if (message.type() !== 'error') return;
      const source = message.location().url;
      if (source && new URL(source).origin !== base.origin) return;
      if (/Failed to load resource/i.test(message.text())) return;
      runtimeErrors.push(`console.error: ${message.text()}`);
    });
    page.on('response', (response) => {
      const url = new URL(response.url());
      if (url.origin === base.origin && response.status() === 404) {
        sameOriginNotFound.push(`${url.pathname}${url.search}`);
      }
    });

    await mockSupabase(page);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });

    for (const target of pages) {
      const response = await request.get(target.path);
      expect(response.ok(), `${target.path} returned HTTP ${response.status()}`).toBeTruthy();
      expect(response.headers()['content-type'] || '').toContain('text/html');
      const source = await response.text();
      const title = source.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim();
      expect(title, `${target.path} did not contain the expected page title`).toMatch(target.title);

      await page.goto(target.path, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('body')).toBeVisible();
      if (target.path === '/login.html' || target.path === '/') {
        await expect(page.locator('#login-form')).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Selamat datang' })).toBeVisible();
      }
    }

    const assetResponses = await Promise.all(
      mainAssets.map(async (asset) => ({ asset, response: await request.get(asset) })),
    );
    for (const { asset, response } of assetResponses) {
      expect(response.ok(), `Asset ${asset} returned HTTP ${response.status()}`).toBeTruthy();
    }

    await page.waitForTimeout(500);
    expect(sameOriginNotFound, `Asset utama 404: ${sameOriginNotFound.join(', ')}`).toEqual([]);
    expect(runtimeErrors, `JavaScript runtime error: ${runtimeErrors.join('\n')}`).toEqual([]);
  });
}
