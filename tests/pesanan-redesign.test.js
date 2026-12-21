const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'Pesanan/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'Pesanan/js/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'Pesanan/pesanan-redesign.css'), 'utf8');
const sw = fs.readFileSync(path.join(root, 'Pesanan/sw.js'), 'utf8');

test('Pesanan loads its redesign and reuses the shared full-screen background image', () => {
  assert.match(html, /<link rel="stylesheet" href="\.\/pesanan-redesign\.css">/);
  assert.match(html, /<link rel="preload" as="image" href="\.\.\/app\/workspace-team\.webp"/);
  assert.doesNotMatch(html, /<img class="bg"/);
  assert.doesNotMatch(html, /url\(["']?bg-pattern\.webp/);
  assert.match(css, /--app-wallpaper: url\("\.\.\/app\/workspace-team\.webp"\)/);
  assert.match(css, /body::before\s*\{[\s\S]*z-index: 0;[\s\S]*var\(--app-wallpaper\)/);
  assert.doesNotMatch(css, /body\.bg-catalog::before/);
  assert.match(css, /#view-catalog::before\s*\{\s*content: none;\s*\}/);
  assert.match(css, /#view-product[\s\S]*color: #f4f7fc/);
  assert.match(
    css,
    /linear-gradient\(180deg, rgba\(5, 17, 38, \.62\), rgba\(7, 23, 49, \.56\) 58%, rgba\(5, 17, 38, \.68\)\),\s*var\(--app-wallpaper\)/,
  );
  assert.match(css, /header\s*\{[^}]*background: rgba\(7, 24, 50, \.48\)/);
  assert.match(css, /#backBar\s*\{[^}]*background: rgba\(7, 22, 46, \.40\)/);
  const headerDecoration = css.match(/header::before\s*\{([^}]+)\}/);
  assert.ok(headerDecoration);
  assert.doesNotMatch(headerDecoration[1], /linear-gradient/);
  assert.match(headerDecoration[1], /radial-gradient/);
});

test('home fits mobile viewport without scrolling and scales content for shorter screens', () => {
  assert.match(html, /<body[^>]*class="boot-lock home-view"/);
  assert.match(app, /classList\.toggle\('home-view', v === 'home'\)/);
  assert.match(css, /body\.home-view\s*\{[^}]*height: 100dvh;[^}]*overflow: hidden/);
  assert.match(css, /body\.home-view > main\s*\{[^}]*min-height: 0;[^}]*overflow: hidden/);
  assert.match(css, /body\.home-view \.h-main \.search\s*\{\s*display: none/);
  assert.match(css, /body\.home-view \.stock-gallery-item\s*\{[^}]*16dvh/);
  assert.match(css, /max-height: 680px[\s\S]*body\.home-view \.stock-gallery-item/);
  assert.match(css, /max-height: 680px[\s\S]*13dvh/);
  assert.match(css, /max-height: 780px[\s\S]*body\.home-view \.home-showcase\s*\{\s*display: none/);
  assert.match(css, /body\.home-view \.home-showcase\s*\{[^}]*margin-top: clamp/);
  assert.doesNotMatch(css, /body\.home-view \.home-showcase\s*\{[^}]*margin-top: auto/);
  assert.match(css, /\.home-showcase-grid \.p-card/);
});

test('home places logout in the header area and a larger cart beside the hero title', () => {
  const hero = html.slice(html.indexOf('id="view-home"'), html.indexOf('id="view-catalog"'));
  assert.match(hero, /class="hero-title-row"[\s\S]*id="homeCartSlot"[\s\S]*id="pesananCartButton"/);
  assert.match(html, /class="h-actions" id="headerActions"/);
  assert.match(html, /headerActions'\)\?\.appendChild\(button\)/);
  assert.match(app, /const cartTarget = \$\(v === 'home' \? 'homeCartSlot' : 'headerActions'\)/);
  assert.match(css, /#homeCartSlot \.cart-btn \.ico \{ font-size: 38px/);
  assert.match(css, /#pesanan-account-action\s*\{[^}]*position: static;[^}]*width: 42px/);
  assert.match(css, /#pesanan-account-action span\s*\{ display: none; \}/);
});

test('contact details are placed in the compact blue footer without the copyright line', () => {
  const footer = html.slice(html.indexOf('<footer>'), html.indexOf('</footer>'));
  const hero = html.slice(html.indexOf('id="view-home"'), html.indexOf('id="view-catalog"'));
  assert.match(footer, /footer-contact/);
  assert.match(footer, /Jl\. Burujul, RT\.02 RW\.17, Bandung, 40218/);
  assert.match(footer, /\+62 815-7227-7118/);
  assert.match(footer, /https:\/\/radjaproduction\.web\.id/);
  assert.match(footer, />radjaproduction\.web\.id<\/a>/);
  assert.doesNotMatch(footer, /© 2026 RADJA Production/);
  assert.doesNotMatch(hero, /hero-contact/);
  assert.match(
    css,
    /footer \.footer-contact\s*\{[^}]*grid-template-areas:[\s\S]*"address website"[\s\S]*"phone website"[\s\S]*gap: 2px;[\s\S]*padding-top: 5px;[\s\S]*padding-bottom: 5px/,
  );
  assert.match(css, /\.footer-contact > div:nth-child\(3\)\s*\{[^}]*justify-self: end/);
});

test('logout icon is placed in the header row aligned with the RADJA logo', () => {
  assert.match(html, /headerActions'\)\?\.appendChild\(button\)/);
  assert.match(css, /#pesanan-account-action\s*\{[^}]*position: static/);
  assert.match(css, /#pesanan-account-action span\s*\{ display: none; \}/);
});

test('home stock gallery images are larger and the navy overlay is lighter', () => {
  const stockItem = css.match(/\.stock-gallery-item\s*\{([^}]+)\}/);
  assert.ok(stockItem);
  assert.match(stockItem[1], /flex: 0 0 164px/);
  assert.match(stockItem[1], /aspect-ratio: 1/);
  assert.match(css, /\.stock-gallery-item img\s*\{[^}]*object-fit: contain/);
  assert.match(css, /\.stock-gallery-head h2\s*\{[^}]*font-size: 16px/);
  assert.match(css, /\.stock-gallery\s*\{[^}]*padding: 10px 11px 11px/);
  assert.match(css, /body\.home-view \.stock-gallery-item\s*\{[^}]*128px/);
  assert.match(css, /rgba\(8, 27, 57, \.42\)/);
});

test('product cards offer a variant action that keeps using the product detail flow', () => {
  const card = app.slice(
    app.indexOf('function cardHTML('),
    app.indexOf('// Setelah kartu katalog'),
  );
  assert.match(card, /class="p-card" onclick="openProduct\(/);
  assert.match(card, /class="p-buy-cta" aria-label="Pilih varian '/);
  assert.match(card, /esc\(p\.name\)/);
});

test('product preview highlights selected size yellow and places out-of-stock sizes at the end', () => {
  const productRender = app.slice(
    app.indexOf('function renderProduct('),
    app.indexOf('function renderBuyModal(', app.indexOf('function renderProduct(')),
  );
  assert.match(
    css,
    /\.sz\.on,\s*\.sz\.stock-empty\.on\s*\{[^}]*background: #ffcf52;[^}]*color: #17243b/,
  );
  assert.match(
    app,
    /function sizesByAvailability\(p, warna\)\s*\{[^}]*return p\.sizes\.slice\(\)\.sort/,
  );
  assert.match(app, /return Number\(aEmpty\) - Number\(bEmpty\)/);
  assert.match(productRender, /sizesByAvailability\(p, p\.colors\[s\.color\]\.n\)/);
  assert.match(
    productRender,
    /const firstSize = sizesByAvailability\(p, p\.colors\[s\.color\]\?\.n\)\[0\]/,
  );
});

test('Pesanan service worker caches the redesign stylesheet and shared background', () => {
  assert.match(sw, /const CACHE_VERSION = 'radja-pwa-v14\.34'/);
  assert.match(sw, /'\.\/pesanan-redesign\.css'/);
  assert.match(sw, /'\.\.\/app\/workspace-team\.webp'/);
  assert.doesNotMatch(sw, /'\.\/radja-kids-bg\.webp'/);
});

test('home shows a shuffled, automatically scrolling gallery of in-stock product photos', () => {
  const gallery = app.slice(
    app.indexOf('function renderHomeStockGallery()'),
    app.indexOf('function openProduct(', app.indexOf('function renderHomeStockGallery()')),
  );
  assert.match(html, /id="homeStockGallery"/);
  assert.match(gallery, /p\.aktif && p\.totalStok > 0 && p\.img/);
  assert.match(gallery, /Math\.random\(\) \* \(i \+ 1\)/);
  assert.match(gallery, /<img width="164" height="164" src=/);
  assert.match(gallery, /loading="eager" fetchpriority="low" decoding="async"/);
  assert.match(gallery, /loading="eager" decoding="async"/);
  assert.match(
    gallery,
    /button\.addEventListener\('click', \(\) => openStockGalleryProduct\(button\.dataset\.productId\)\)/,
  );
  assert.match(
    app,
    /function openStockGalleryProduct\(id\)\s*\{[^}]*state\.q = '';[^}]*state\.brand = '';[^}]*state\.model = '';[^}]*catalogFocusProductId = id;[^}]*go\('catalog'\)/,
  );
  assert.match(
    app,
    /catalogFocusProductId = '';[\s\S]*getElementById\('catimg-' \+ productId\)[\s\S]*classList\.add\('stock-gallery-focus'\)[\s\S]*scrollIntoView\(\{ behavior: 'smooth', block: 'center' \}\)/,
  );
  assert.match(css, /\.p-card\.stock-gallery-focus\s*\{[^}]*catalog-stock-focus/);
  assert.match(css, /animation: stock-gallery-scroll 38s linear infinite/);
  assert.match(css, /prefers-reduced-motion: reduce[\s\S]*animation: none/);
});

test('home keeps the scrolling stock gallery and rotates two featured products every 15 seconds', () => {
  const showcase = app.slice(
    app.indexOf('function renderHomeShowcase('),
    app.indexOf('function clearHomeShowcaseTimer('),
  );
  assert.match(html, /id="homeStockGallery"/);
  assert.match(html, /id="homeProductShowcase"/);
  assert.match(css, /animation: stock-gallery-scroll 38s linear infinite/);
  assert.match(
    showcase,
    /const first = homeShowcaseProducts\[homeShowcaseIndex % homeShowcaseProducts\.length\]/,
  );
  assert.match(
    showcase,
    /homeShowcaseProducts\[\(homeShowcaseIndex \+ 1\) % homeShowcaseProducts\.length\]/,
  );
  assert.match(showcase, /setInterval\([\s\S]*15000/);
  assert.match(showcase, /is-changing/);
  assert.match(showcase, /setTimeout\([\s\S]*420/);
  assert.match(showcase, /cardHTML\(product, undefined, 'homecatimg-'\)/);
  assert.match(showcase, /applyCatalogBestColorImgs\(pair, undefined, 'homecatimg-'\)/);
  assert.match(app, /'<div class="p-price">'\s*\+\s*priceLabel\(p\)/);
  assert.match(app, /class="p-buy-cta"/);
  assert.match(app, /function cardHTML\(p, dispColor, imgIdPrefix = 'catimg-'\)/);
});
