const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'login.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'login.css'), 'utf8');

test('PIN pada form Daftar Karyawan dapat ditampilkan dan disembunyikan', () => {
  assert.match(html, /id="register-password"[^>]*type="password"/);
  assert.match(html, /id="register-pin-toggle"[^>]*type="button"/);
  assert.match(html, /aria-label="Tampilkan PIN pendaftaran" aria-pressed="false"/);
  assert.match(html, /registerPassword\.type=visible\?'text':'password'/);
  assert.match(html, /registerPinToggle\.addEventListener\('click'/);
  assert.match(html, /setRegisterPinVisibility\(false\).*container\.classList\.add\('active'\)/);
  assert.match(html, /registerForm\.reset\(\);setRegisterPinVisibility\(false\)/);
  assert.match(css, /\.auth-card #register-form #register-password\s*\{[^}]*padding-right:\s*54px/);
  assert.match(css, /\.register-pin-toggle\[aria-pressed='true'\] \.pin-eye-open/);
});
