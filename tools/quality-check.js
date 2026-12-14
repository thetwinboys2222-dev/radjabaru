#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');

const APPS = [
  { name: 'Portal', html: 'index.html', sw: 'sw.js' },
  { name: 'Inventory', html: 'inventory/index.html', sw: 'inventory/service-worker.js' },
  { name: 'Payroll', html: 'payroll/index.html', sw: 'payroll/sw.js' },
  { name: 'Pegawai', html: 'pegawai/index.html', sw: 'pegawai/sw.js' },
  { name: 'Pesanan', html: 'Pesanan/index.html', sw: 'Pesanan/sw.js' },
];

const errors = [];
const warnings = [];

function fail(message) {
  errors.push(message);
}

function warn(message) {
  warnings.push(message);
}

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

function extractInlineScripts(html) {
  const scripts = [];
  const pattern = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = pattern.exec(html))) {
    if (/\bsrc\s*=/.test(match[1])) continue;
    scripts.push({
      attrs: match[1],
      code: match[2],
      isModule: /\btype\s*=\s*["']module["']/.test(match[1]),
    });
  }
  return scripts;
}

function countInlineHandlers(html) {
  let count = 0;
  for (const tag of html.matchAll(/<[A-Za-z][^>]*>/g)) {
    const handlers = tag[0].match(/\son[a-z]+\s*=/gi);
    if (handlers) count += handlers.length;
  }
  return count;
}

function countConsoleCalls(scripts) {
  const pattern = /console\.(log|debug)\s*\(/g;
  return scripts.reduce((total, script) => {
    const matches = script.code.match(pattern);
    return total + (matches ? matches.length : 0);
  }, 0);
}

function checkClassicSyntax(code, label) {
  try {
    new Function(code);
    return true;
  } catch (error) {
    fail(`${label}: sintaks script inline tidak valid — ${error.message}`);
    return false;
  }
}

function checkModuleSyntax(code, label) {
  const tempFile = path.join(
    os.tmpdir(),
    `radjabaru-check-${process.pid}-${Math.random().toString(36).slice(2)}.mjs`,
  );
  try {
    fs.writeFileSync(tempFile, code);
    const result = spawnSync(process.execPath, ['--check', tempFile], { encoding: 'utf8' });
    if (result.status !== 0) {
      const detail = (result.stderr || '').split('\n').slice(0, 3).join(' ').trim();
      fail(`${label}: sintaks script module tidak valid — ${detail}`);
      return false;
    }
    return true;
  } finally {
    fs.rmSync(tempFile, { force: true });
  }
}

function checkManifest(app) {
  const manifestPath = path.join(path.dirname(app.html), 'manifest.json');
  const relativePath = path.relative(root, manifestPath);
  if (!fs.existsSync(manifestPath)) {
    warn(`${app.name}: ${relativePath} tidak ditemukan`);
    return;
  }
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    fail(`${app.name}: ${relativePath} bukan JSON valid — ${error.message}`);
    return;
  }
  if (!manifest.name) warn(`${app.name}: ${relativePath} tidak punya "name"`);
  if (!manifest.start_url) warn(`${app.name}: ${relativePath} tidak punya "start_url"`);
  if (!Array.isArray(manifest.icons) || manifest.icons.length === 0) {
    warn(`${app.name}: ${relativePath} tidak punya "icons"`);
  }
}

function swVersion(cacheMatch) {
  if (!cacheMatch) return null;
  const match = cacheMatch.match(/v?(\d+(?:\.\d+)+)/);
  return match ? match[1] : null;
}

function checkServiceWorkerVersion(app) {
  if (!app.sw) return;
  const relativePath = app.sw;
  if (!fs.existsSync(path.join(root, relativePath))) {
    warn(`${app.name}: ${relativePath} tidak ditemukan`);
    return;
  }
  const source = read(relativePath);
  const cacheMatch = source.match(
    /(?:const|let|var)\s+(?:CACHE_NAME|CACHE_VERSION)\s*=\s*['"`]([^'"`]+)['"`]/,
  );
  const installMatch = source.match(/Installing\s+(v[\d.]+)/i);
  const activateMatch = source.match(/Activating\s+(v[\d.]+)/i);

  const cacheVersion = swVersion(cacheMatch && cacheMatch[1]);
  const installVersion = installMatch ? swVersion(installMatch[1]) : null;
  const activateVersion = activateMatch ? swVersion(activateMatch[1]) : null;

  if (cacheVersion && installVersion && cacheVersion !== installVersion) {
    fail(
      `${relativePath}: versi cache v${cacheVersion} tidak sama dengan log install v${installVersion}`,
    );
  }
  if (cacheVersion && activateVersion && cacheVersion !== activateVersion) {
    fail(
      `${relativePath}: versi cache v${cacheVersion} tidak sama dengan log activate v${activateVersion}`,
    );
  }
}

function normalizeInlineModule(block) {
  const lines = block.replace(/\r\n/g, '\n').split('\n');
  if (lines.length > 0 && lines[0].trim() === '') lines.shift();
  return lines
    .map((line) => (line.startsWith('        ') ? line.slice(8) : line.trim()))
    .join('\n')
    .trim();
}

function checkInlineModulesInSync() {
  const htmlPath = 'inventory/index.html';
  const html = read(htmlPath);
  const markerPattern = /<!--\s*Inline module:\s*([^\s]+)\s*-->/g;
  let index = 0;
  for (const marker of html.matchAll(markerPattern)) {
    const relativePath = marker[1];
    index += 1;
    const sourcePath = path.join(root, 'inventory', relativePath);
    if (!fs.existsSync(sourcePath)) {
      fail(`inventory: source modul hilang — ${relativePath}`);
      continue;
    }
    const scriptStart = html.indexOf('<script>', marker.index + marker[0].length);
    const scriptEnd = html.indexOf('</script>', scriptStart);
    if (scriptStart === -1 || scriptEnd === -1) {
      fail(`inventory: blok inline tidak valid untuk ${relativePath}`);
      continue;
    }
    const block = html.slice(scriptStart + '<script>'.length, scriptEnd);
    const expected = normalizeInlineModule(block);
    const source = read(path.join('inventory', relativePath)).replace(/\r\n/g, '\n').trim();
    if (expected !== source) {
      fail(
        `inventory: inline script tidak sinkron dengan ${relativePath} — jalankan "npm run sync:modules" di folder inventory`,
      );
    }
  }
  if (index === 0) {
    warn('inventory: tidak ada marker inline module yang diperiksa');
  }
}

function checkAppInlineModules(app) {
  const htmlPath = `${app}/index.html`;
  const html = read(htmlPath);
  const markerPattern = /\/\/\s*Inline module:\s*([^\s]+)/g;
  const firstMarker = markerPattern.exec(html);
  if (!firstMarker) {
    warn(`${app}: tidak ada marker inline module yang diperiksa`);
    return;
  }
  const scriptStart = html.lastIndexOf('<script', firstMarker.index);
  if (scriptStart === -1) {
    fail(`${app}: tag script pembungkus tidak ditemukan`);
    return;
  }
  const tagEnd = html.indexOf('>', scriptStart);
  const scriptEnd = html.indexOf('</script>', tagEnd);
  if (tagEnd === -1 || scriptEnd === -1) {
    fail(`${app}: penutup script tidak ditemukan`);
    return;
  }
  const content = html.slice(tagEnd + 1, scriptEnd);
  markerPattern.lastIndex = 0;
  const markers = [...content.matchAll(markerPattern)];
  markers.forEach((marker, markerIndex) => {
    const relativePath = marker[1];
    const sourcePath = path.join(root, app, relativePath);
    if (!fs.existsSync(sourcePath)) {
      fail(`${app}: source modul hilang — ${relativePath}`);
      return;
    }
    const lineEnd = content.indexOf('\n', marker.index);
    const segmentStart = lineEnd === -1 ? content.length : lineEnd + 1;
    const segmentEnd =
      markerIndex + 1 < markers.length ? markers[markerIndex + 1].index : content.length;
    const expected = content.slice(segmentStart, segmentEnd).trim();
    const source = read(path.join(app, relativePath)).replace(/\r\n/g, '\n').trim();
    if (expected !== source) {
      fail(
        `${app}: inline script tidak sinkron dengan ${relativePath} — jalankan "npm run sync:${app.toLowerCase()}"`,
      );
    }
  });
}

function checkAppExternalModule(app, relativePath) {
  const html = read(`${app}/index.html`);
  const scriptTag = `<script defer src="./${relativePath}"></script>`;
  const sourcePath = path.join(root, app, relativePath);
  if (!html.includes(scriptTag)) {
    fail(`${app}: deferred script tidak ditemukan di index.html — ${relativePath}`);
  }
  if (!fs.existsSync(sourcePath)) {
    fail(`${app}: source modul hilang — ${relativePath}`);
    return;
  }
  const result = spawnSync(process.execPath, ['--check', sourcePath], { encoding: 'utf8' });
  if (result.status !== 0) {
    fail(`${app}: sintaks modul eksternal tidak valid — ${(result.stderr || '').trim()}`);
  }
}

function checkPesananOrderRlsSafety() {
  const appSource = read('Pesanan/js/app.js');
  const appStart = appSource.indexOf('-- Remove legacy permissive policies');
  const appEnd = appSource.indexOf('-- Tabel metadata tampilan produk', appStart);
  if (appStart === -1 || appEnd === -1) {
    fail('Pesanan: blok RLS produksi_orders pada Copy SQL Schema tidak ditemukan');
    return;
  }
  const appSql = appSource.slice(appStart, appEnd);
  const accessSource = read('supabase/access/rls_inventory.sql');
  const accessStart = accessSource.indexOf('-- Buyers may read/create orders only.');
  const accessEnd = accessSource.indexOf('-- Product photos', accessStart);
  const accessSql = accessSource.slice(accessStart, accessEnd);
  const migrationPath = 'supabase/migrations/20261214022000_pesanan_buyer_order_ownership.sql';
  const migration = read(migrationPath);
  const blocks = [
    [
      'Copy SQL Schema',
      appSql,
      ['rls_owner_all', 'rls_orders_buyer_select', 'rls_orders_buyer_insert'],
    ],
    [
      'supabase/access/rls_inventory.sql',
      accessSql,
      ['rls_orders_buyer_select', 'rls_orders_buyer_insert'],
    ],
    [
      migrationPath,
      migration,
      ['rls_owner_all', 'rls_orders_buyer_select', 'rls_orders_buyer_insert'],
    ],
  ];
  const legacyPolicies = ['ord insert', 'ord read', 'ord update', 'ord delete'];
  blocks.forEach(([label, sql, requiredPolicies]) => {
    if (!sql) {
      fail(`${label}: blok RLS kosong atau tidak ditemukan`);
      return;
    }
    const normalizedSql = sql.replace(/\\(["'])/g, '$1').replace(/''/g, "'");
    if (/\b(?:using|with\s+check)\s*\(\s*true\s*\)/i.test(normalizedSql)) {
      fail(`${label}: policy produksi_orders kembali mengizinkan akses tanpa pemeriksaan role`);
    }
    if (/create\s+policy\s+rls_orders_buyer_(?:update|delete)/i.test(normalizedSql)) {
      fail(`${label}: buyer tidak boleh mengubah atau menghapus pesanan`);
    }
    legacyPolicies.forEach((policy) => {
      const escaped = policy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (
        !new RegExp(`drop\\s+policy\\s+if\\s+exists\\s+["']?${escaped}["']?`, 'i').test(
          normalizedSql,
        )
      ) {
        fail(`${label}: policy legacy "${policy}" tidak dibersihkan`);
      }
    });
    requiredPolicies.forEach((policy) => {
      if (!normalizedSql.includes(policy)) fail(`${label}: policy aman ${policy} tidak ditemukan`);
    });
    const roleGuards = [
      [
        /create\s+policy\s+rls_orders_buyer_select[\s\S]{0,400}using\s*\([\s\S]*?public\.rls_app_role\(\)\s*=\s*'buyer'[\s\S]*?buyer_account_id\s*=\s*public\.rls_access_account_id\(\)[\s\S]*?\)/i,
        'buyer SELECT',
      ],
      [
        /create\s+policy\s+rls_orders_buyer_insert[\s\S]{0,400}with\s+check\s*\([\s\S]*?public\.rls_app_role\(\)\s*=\s*'buyer'[\s\S]*?buyer_account_id\s*=\s*public\.rls_access_account_id\(\)[\s\S]*?\)/i,
        'buyer INSERT',
      ],
    ];
    if (requiredPolicies.includes('rls_owner_all')) {
      roleGuards.push([
        /create\s+policy\s+rls_owner_all[\s\S]{0,300}using\s*\(\s*public\.rls_app_role\(\)\s*=\s*'owner'\s*\)/i,
        'owner ALL',
      ]);
    }
    roleGuards.forEach(([pattern, policy]) => {
      if (!pattern.test(normalizedSql)) fail(`${label}: pembatas role ${policy} tidak ditemukan`);
    });
  });
}

const report = [];
for (const app of APPS) {
  const htmlPath = path.join(root, app.html);
  if (!fs.existsSync(htmlPath)) {
    fail(`${app.name}: ${app.html} tidak ditemukan`);
    continue;
  }
  const html = read(app.html);
  const scripts = extractInlineScripts(html);
  let classicScripts = 0;
  let moduleScripts = 0;
  let syntaxOk = true;
  scripts.forEach((script, scriptIndex) => {
    const label = `${app.html} (script inline #${scriptIndex + 1}${
      script.isModule ? ', module' : ''
    })`;
    const valid = script.isModule
      ? checkModuleSyntax(script.code.trim(), label)
      : checkClassicSyntax(script.code, label);
    syntaxOk = syntaxOk && valid;
    if (script.isModule) moduleScripts += 1;
    else classicScripts += 1;
  });

  const handlerCount = countInlineHandlers(html);
  const consoleCount = countConsoleCalls(scripts);

  if (handlerCount > 0) {
    warn(`${app.html}: ${handlerCount} handler inline (onclick/onchange/...) masih dipakai`);
  }
  if (consoleCount > 0) {
    warn(`${app.html}: ${consoleCount} console.log/debug tersisa di script inline`);
  }
  checkManifest(app);
  checkServiceWorkerVersion(app);

  report.push(
    `  ${app.html.padEnd(22)} script ${String(scripts.length).padStart(2)} (${classicScripts} klasik, ${moduleScripts} module) | handler ${String(
      handlerCount,
    ).padStart(4)} | console ${String(consoleCount).padStart(3)} | sintaks ${
      syntaxOk ? 'OK' : 'GAGAL'
    }`,
  );
}

checkInlineModulesInSync();
checkAppInlineModules('pegawai');
checkAppInlineModules('payroll');
checkAppExternalModule('Pesanan', 'js/app.js');
checkPesananOrderRlsSafety();

console.log('RadjaBaru quality report');
console.log('='.repeat(72));
console.log(report.join('\n'));
console.log('='.repeat(72));

if (errors.length > 0) {
  console.log(`\n${errors.length} error:`);
  errors.forEach((message) => console.log(`  - ${message}`));
}
if (warnings.length > 0) {
  console.log(`\n${warnings.length} peringatan:`);
  warnings.forEach((message) => console.log(`  - ${message}`));
}
if (errors.length === 0 && warnings.length === 0) {
  console.log('Semua pemeriksaan lulus tanpa temuan.');
}

process.exitCode = errors.length > 0 ? 1 : 0;
