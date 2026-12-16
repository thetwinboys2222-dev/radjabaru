#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const checkOnly = process.argv.includes('--check');
const APPS = {
  pegawai: ['js/app.js'],
  payroll: ['js/app.js'],
  Pesanan: ['js/app.js'],
};

function syncApp(app) {
  const modules = APPS[app];
  const indexPath = path.join(root, app, 'index.html');
  const html = fs.readFileSync(indexPath, 'utf8');
  if (app === 'Pesanan') {
    if (!html.includes('<script defer src="./js/app.js"></script>')) {
      throw new Error(`${app}: tag script eksternal defer untuk js/app.js tidak ditemukan`);
    }
    if (!fs.existsSync(path.join(root, app, 'js/app.js'))) {
      throw new Error(`${app}: source tidak ditemukan: js/app.js`);
    }
    console.log(`[${app}] external app script verified`);
    return;
  }

  const markerPattern = /\/\/\s*Inline module:\s*([^\s]+)/g;

  const firstMarker = markerPattern.exec(html);
  if (!firstMarker) throw new Error(`${app}: tidak ada marker inline module`);

  const scriptStart = html.lastIndexOf('<script', firstMarker.index);
  if (scriptStart === -1) throw new Error(`${app}: tag script pembungkus tidak ditemukan`);
  const tagEnd = html.indexOf('>', scriptStart);
  const openTag = html.slice(scriptStart, tagEnd + 1);
  if (/\bsrc\s*=/.test(openTag)) throw new Error(`${app}: marker berada di script dengan src`);
  const scriptEnd = html.indexOf('</script>', tagEnd);
  if (scriptEnd === -1) throw new Error(`${app}: penutup script tidak ditemukan`);

  const contentStart = tagEnd + 1;
  const content = html.slice(contentStart, scriptEnd);
  markerPattern.lastIndex = 0;
  const markers = [...content.matchAll(markerPattern)];
  const preamble = content.slice(0, markers[0].index);
  if (preamble.trim() !== '') {
    throw new Error(`${app}: konten di luar marker inline module: ${preamble.trim().slice(0, 80)}`);
  }

  let rebuilt = '';
  for (const marker of markers) {
    const relativePath = marker[1];
    if (!modules.includes(relativePath)) {
      throw new Error(`${app}: marker tidak terdaftar: ${relativePath}`);
    }
    const lineEnd = content.indexOf('\n', marker.index);
    const markerLine = content.slice(marker.index, lineEnd === -1 ? content.length : lineEnd);
    const sourcePath = path.join(root, app, relativePath);
    if (!fs.existsSync(sourcePath))
      throw new Error(`${app}: source tidak ditemukan: ${relativePath}`);
    const source = fs.readFileSync(sourcePath, 'utf8').replace(/\s+$/, '');
    rebuilt += `${markerLine}\n${source}\n`;
  }

  for (const relativePath of modules) {
    if (!markers.some((marker) => marker[1] === relativePath)) {
      throw new Error(`${app}: marker hilang untuk: ${relativePath}`);
    }
  }

  const nextHtml = html.slice(0, contentStart) + `\n${rebuilt}` + html.slice(scriptEnd);
  if (checkOnly) {
    if (nextHtml !== html) {
      throw new Error(
        `${app}: runtime inline berbeda dari source ${modules.join(', ')}; jalankan npm run sync:${app.toLowerCase()}`,
      );
    }
    console.log(`[${app}] inline modules sesuai dengan source`);
    return;
  }

  fs.writeFileSync(indexPath, nextHtml);
  console.log(`[${app}] inline modules synchronized: ${modules.length}`);
}

const requested = process.argv.slice(2).filter((arg) => arg !== '--check');
const apps = requested.length > 0 ? requested : Object.keys(APPS);
for (const app of apps) {
  if (!APPS[app]) throw new Error(`App tidak dikenal: ${app}`);
  syncApp(app);
}
