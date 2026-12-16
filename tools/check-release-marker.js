const fs = require('node:fs');
const path = require('node:path');

const markerPath = path.join(process.cwd(), 'release.json');
const marker = JSON.parse(fs.readFileSync(markerPath, 'utf8'));

const required = [
  'schema_version',
  'tested_commit',
  'repository',
  'branch',
  'public_base_url',
  'release_status',
];
for (const field of required) {
  if (!(field in marker)) throw new Error(`release.json tidak memiliki field ${field}`);
}

if (marker.schema_version !== 1) throw new Error('schema release.json tidak didukung');
if (!/^[0-9a-f]{40}$/.test(marker.tested_commit))
  throw new Error('tested_commit harus berupa SHA Git 40 karakter');
if (marker.repository !== 'thetwinboys2222-dev/radjabaru')
  throw new Error('repository release.json tidak sesuai');
if (marker.branch !== 'main') throw new Error('branch release.json harus main');
if (!/^https:\/\//.test(marker.public_base_url)) throw new Error('public_base_url harus HTTPS');
if (Object.keys(marker).some((key) => /secret|token|password|pin|credential|key/i.test(key))) {
  throw new Error('release.json tidak boleh memuat field rahasia');
}

console.log(`release marker valid: ${marker.tested_commit}`);
