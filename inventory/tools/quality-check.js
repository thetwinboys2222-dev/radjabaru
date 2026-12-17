#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const htmlPath = path.join(root, 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8');

const inlineHandlers = [];
for (const tag of html.matchAll(/<[A-Za-z][^>]*>/g)) {
  const handlers = tag[0].match(/\s(on[a-z]+\s*=)/gi) || [];
  inlineHandlers.push(...handlers);
}
if (inlineHandlers.length > 0) {
  throw new Error(`Inline event handler tersisa: ${inlineHandlers.length}`);
}

const scriptPattern = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
let scriptCount = 0;
let match;
while ((match = scriptPattern.exec(html))) {
  if (/\bsrc\s*=/.test(match[1])) continue;
  if (/\btype\s*=\s*["']module["']/.test(match[1])) continue;
  scriptCount += 1;
  try {
    new Function(match[2]);
  } catch (error) {
    throw new Error(`Sintaks inline script ke-${scriptCount} tidak valid: ${error.message}`, {
      cause: error,
    });
  }
}

if (scriptCount === 0) throw new Error('Tidak ada inline script yang diperiksa.');
console.log(`Quality check passed: ${scriptCount} inline scripts, 0 inline handlers.`);
