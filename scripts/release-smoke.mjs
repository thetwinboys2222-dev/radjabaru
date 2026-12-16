const baseUrl = (process.env.RADJA_SMOKE_BASE_URL || 'http://127.0.0.1:4173').replace(/\/$/, '');

const routes = ['/', '/login.html', '/payroll/', '/pegawai/', '/inventory/', '/Pesanan/'];
const assetPattern = /(?:src|href)=["']([^"'#?]+(?:\.js|\.css|\.json|\.png|\.svg|\.webp|\.ico|\.woff2?))["']/gi;
const checked = new Set();

async function get(pathname) {
  const url = new URL(pathname, `${baseUrl}/`);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${pathname} mengembalikan HTTP ${response.status}`);
  return { response, text: await response.text() };
}

for (const route of routes) {
  const { text } = await get(route);
  let match;
  while ((match = assetPattern.exec(text))) {
    const asset = match[1];
    if (/^(https?:|data:|mailto:|javascript:|#)/i.test(asset)) continue;
    const assetUrl = new URL(asset, new URL(route, `${baseUrl}/`));
    const assetPath = `${assetUrl.pathname}${assetUrl.search}`;
    if (checked.has(assetPath)) continue;
    checked.add(assetPath);
    await get(assetPath);
  }
}

console.log(JSON.stringify({ ok: true, base_url: baseUrl, routes: routes.length, assets: checked.size }, null, 2));
