#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const indexPath = path.join(root, 'index.html');
const checkOnly = process.argv.includes('--check');
const modules = [
  'js/data/supabase-repository.js',
  'js/data/data-mappers.js',
  'js/data/master-repository.js',
  'js/data/transaction-repository.js',
  'js/data/maintenance-repository.js',
  'js/data/inventory-repository.js',
  'js/data/input-repository.js',
  'js/data/expense-repository.js',
  'js/data/payment-repository.js',
  'js/domain/stock-calculator.js',
  'js/domain/transaction-rules.js',
  'js/domain/payment-rules.js',
  'js/domain/master-rules.js',
  'js/domain/expense-rules.js',
  'js/domain/input-rules.js',
  'js/core/performance-monitor.js',
  'js/core/app-state.js',
  'js/core/storage.js',
  'js/ui/dom.js',
  'js/features/stock/stock-service.js',
  'js/features/stock/stock-view.js',
  'js/features/transactions/transaction-view.js',
  'js/integrations/external-repository.js',
  'js/integrations/realtime-config.js',
];

let html = fs.readFileSync(indexPath, 'utf8');

for (const relativePath of modules) {
  const marker = `<!-- Inline module: ${relativePath} -->`;
  const markerStart = html.indexOf(marker);
  if (markerStart === -1) {
    throw new Error(`Marker tidak ditemukan: ${marker}`);
  }

  const scriptStart = html.indexOf('<script>', markerStart + marker.length);
  const scriptEnd = html.indexOf('</script>', scriptStart);
  if (scriptStart === -1 || scriptEnd === -1) {
    throw new Error(`Blok inline tidak valid: ${relativePath}`);
  }

  const sourcePath = path.join(root, relativePath);
  const source = fs
    .readFileSync(sourcePath, 'utf8')
    .replace(/\s+$/, '')
    .split('\n')
    .map((line) => (line ? `        ${line}` : ''))
    .join('\n');

  html = `${html.slice(0, scriptStart + '<script>'.length)}\n${source}\n    ${html.slice(scriptEnd)}`;
}

if (checkOnly) {
  const current = fs.readFileSync(indexPath, 'utf8');
  if (html !== current) {
    throw new Error(
      'Runtime inline berbeda dari source modules; jalankan "npm run sync:modules" di folder inventory',
    );
  }
  console.log(`Inline modules sesuai dengan source: ${modules.length}`);
} else {
  fs.writeFileSync(indexPath, html);
  console.log(`Inline modules synchronized: ${modules.length}`);
}
