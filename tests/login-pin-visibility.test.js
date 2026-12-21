const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'login.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'login.css'), 'utf8');
const mobileCss = fs.readFileSync(path.join(root, 'login-mobile.css'), 'utf8');

test('keypad PIN memakai tampilan numpad terang dengan tombol hapus beraksen', () => {
  const keypad = css.match(/\.auth-card \.pin-keypad button\s*\{([^}]+)\}/)?.[1];
  const deleteKey = css.match(/\.auth-card \.pin-keypad \.pin-delete\s*\{([^}]+)\}/)?.[1];

  assert.ok(keypad, 'style tombol keypad ditemukan');
  assert.ok(deleteKey, 'style tombol hapus ditemukan');
  assert.match(keypad, /background: #eef2f7/);
  assert.match(keypad, /color: #1d2b3f/);
  assert.match(deleteKey, /background: #f7ecee/);
  assert.match(css, /\.auth-card \.pin-keypad\s*\{[^}]*gap:\s*12px 18px/);
});

test('tombol angka keypad PIN berbentuk bulat di desktop dan mobile', () => {
  assert.match(
    css,
    /\.auth-card \.pin-keypad button\s*\{[^}]*width:\s*min\(100%,\s*clamp\(70px,\s*min\(9vw,\s*9vh\),\s*88px\)\)[^}]*aspect-ratio:\s*1;[^}]*border-radius:\s*50%/,
  );
  assert.match(css, /\.auth-card \.pin-keypad\s*\{[^}]*gap:\s*12px 18px/);
  assert.match(mobileCss, /\.auth-card \.pin-keypad\s*\{[^}]*gap:\s*10px 14px/);
  assert.match(
    mobileCss,
    /\.auth-card \.pin-keypad button\s*\{[^}]*width:\s*min\(100%,\s*clamp\(60px,\s*min\(19vw,\s*9vh\),\s*86px\)\)[^}]*height:\s*auto/,
  );
  assert.match(
    mobileCss,
    /\.auth-card \.pin-keypad button\s*\{[^}]*width:\s*min\(100%,\s*clamp\(52px,\s*min\(18vw,\s*9vh\),\s*70px\)\)[^}]*height:\s*auto/,
  );
});

test('login otomatis submit setelah enam digit tanpa tombol Masuk', () => {
  assert.doesNotMatch(html, /<button[^>]*type="submit"[^>]*>Masuk/);
  assert.match(
    html,
    /function maybeSubmitLogin\(\)\{[^}]*\/\^\\d\{6\}\$\/[\s\S]*?loginForm\.requestSubmit\(\)/,
  );
});

test('keypad login muncul setelah panel saat beralih dari Daftar ke Login', () => {
  assert.match(mobileCss, /\.auth-card \.form-box\s*\{\s*top: 0;/);
  assert.match(mobileCss, /\.auth-card\.active \.form-box\s*\{\s*top: 30%;/);
  assert.match(
    mobileCss,
    /\.auth-card\.active \.form-box\.login\s*\{\s*transition: \.6s ease-in-out 1\.2s, visibility 0s 1s/,
  );
  assert.match(
    css,
    /\.auth-card\.active \.form-box\.login\s*\{\s*visibility: visible;\s*transition-delay: 0s/,
  );
});

test('PIN salah menampilkan enam ikon silang solid dan nudge singkat', () => {
  assert.match(html, /<h1>Welcome<\/h1>/);
  assert.match(html, /loginTitle\.textContent=rejectedPin\?'PIN Anda salah':'Welcome'/);
  assert.match(html, /loginTitle\.classList\.toggle\('is-invalid',rejectedPin\)/);
  assert.match(css, /\.form-box\.login h1\.is-invalid\s*\{[^}]*color: #c6283d/);
  assert.match(html, /error\?\.kind==='credentials'\?'PIN tidak cocok'/);
  assert.match(html, /rejectedPin=true;renderPin\(\)/);
  assert.match(html, /dot\.classList\.toggle\('is-invalid',rejectedPin\)/);
  assert.match(html, /pinHelper\.textContent=rejectedPin\?'':/);
  assert.match(html, /classList\.toggle\('has-invalid-pin',rejectedPin\)/);
  assert.match(css, /\.pin-dot\.is-invalid::before\s*\{[^}]*content: '×'/);
  assert.match(css, /\.pin-dot\.is-invalid\s*\{[^}]*display: grid;[^}]*place-items: center/);
  assert.match(css, /\.pin-dot\.is-invalid\s*\{[^}]*background: #c6283d;[^}]*color: #fff/);
  assert.match(css, /\.pin-input-box\.has-invalid-pin\s*\{[^}]*animation: pin-error-nudge/);
  assert.match(css, /\.pin-input-box\.has-invalid-pin\s*\{\s*animation: none/);
  assert.match(css, /\.pin-error-copy\s*\{[^}]*clip-path: inset\(50%\)/);
  assert.match(html, /<strong class="pin-error-copy"><\/strong>/);
  assert.doesNotMatch(html, /pin-error-icon/);
});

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

test('submit pendaftaran mempertahankan teks dan menganimasikan ikon saat proses berjalan', () => {
  assert.match(html, /Kirim pendaftaran <b data-submit-icon aria-hidden="true">↗<\/b>/);
  assert.match(html, /const setBusy=\(form,busy\)=>\{[^}]*button\.disabled=busy/);
  assert.match(html, /button\.setAttribute\('aria-busy',String\(busy\)\)/);
  assert.match(html, /setBusy\(registerForm,true\)/);
  assert.match(
    css,
    /\.btn-submit\[aria-busy='true'\] \[data-submit-icon\][\s\S]*?animation: signup-submit-spin/,
  );
  assert.match(css, /@keyframes signup-submit-spin/);
});

test('data bagian pendaftaran baru dimuat saat pengguna memilih Daftar', () => {
  assert.ok(
    html.includes(
      "document.querySelector('.login-btn').addEventListener('click',()=>{resetLoginEntry();setRegisterPinVisibility(false);container.classList.add('active')})",
    ),
  );
  assert.ok(
    html.includes(
      "document.querySelector('.register-btn').addEventListener('click',()=>{resetLoginEntry();setRegisterPinVisibility(false);container.classList.remove('active');ensureBagianOptions()})",
    ),
  );
  assert.ok(!html.includes('else if(loginLockoutUntil)clearLoginLockout();ensureBagianOptions();'));
});
