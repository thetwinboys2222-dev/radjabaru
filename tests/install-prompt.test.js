const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const loginHtml = fs.readFileSync(path.join(root, 'login.html'), 'utf8');
const loginCss = fs.readFileSync(path.join(root, 'login.css'), 'utf8');
const loginMobileCss = fs.readFileSync(path.join(root, 'login-mobile.css'), 'utf8');
const dashboardHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const serviceWorker = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');

test('font halaman login dipreload dan tidak mengalami pergantian font terlambat', () => {
  assert.match(loginHtml, /rel="preload" href="\.\/assets\/fonts\/dm-sans-400\.woff2" as="font"/);
  assert.match(
    loginHtml,
    /rel="preload" href="\.\/assets\/fonts\/space-grotesk-700\.woff2" as="font"/,
  );
  assert.match(loginCss, /font-family: 'Radja Login Sans'.*font-display: optional/);
  assert.match(loginCss, /font-family: 'Radja Login Display'.*font-display: optional/);
  assert.match(loginHtml, /login\.css\?v=132/);
  assert.match(loginHtml, /login-initializing/);
  assert.match(
    loginHtml,
    /rel="preload" href="\.\/inventory\/radja_transaksi_background\.webp\?v=12\.7" as="image" type="image\/webp" fetchpriority="high"/,
  );
  assert.match(
    loginHtml,
    /requestAnimationFrame\(\(\)\s*=>\s*requestAnimationFrame\(\(\)\s*=>\s*\{/,
  );
  assert.match(loginHtml, /classList\.remove\('login-initializing'\)/);
  assert.match(
    loginCss,
    /html\.login-initializing \.auth-stage\s*\{[^}]*opacity: 0;[^}]*translateY\(10px\)/,
  );
  assert.match(
    loginCss,
    /html\.login-initializing \.auth-card,[\s\S]*?transition: none !important/,
  );
});

test('halaman login menampilkan tombol install dan menyimpan prompt PWA', () => {
  assert.match(
    loginHtml,
    /<button id="installAppBtn" class="install-app-button" type="button">Pasang aplikasi<\/button>/,
  );
  assert.ok(
    loginHtml.indexOf('</div>\n    <div class="install-app-controls">') <
      loginHtml.indexOf('id="installAppBtn"'),
    'CTA install harus berada di luar kartu login',
  );
  assert.match(loginHtml, /window\.addEventListener\('beforeinstallprompt'/);
  assert.match(loginHtml, /installPrompt\.prompt\(\)/);
  assert.match(loginCss, /\.install-app-button\[hidden\] \{ display: none; \}/);
});

test('login memberi instruksi pemasangan manual untuk browser tanpa prompt PWA', () => {
  assert.match(loginHtml, /Tambahkan ke Layar Utama/);
  assert.match(loginHtml, /Tambahkan ke layar utama/);
  assert.match(loginHtml, /window\.addEventListener\('appinstalled'/);
});

test('login tanpa PIN menampilkan validasi sendiri tanpa fokus otomatis ke kolom PIN', () => {
  assert.match(loginHtml, /<div class="form-kicker">RADJA PRODUCTION<\/div>/);
  assert.match(loginHtml, /<form id="login-form" autocomplete="off" novalidate>/);
  assert.match(loginHtml, /if\(!\/\^\\d\{6\}\$\/\.test\(pinInput\.value\)\)\{showLoginError\(/);
});

test('perpindahan Login/Daftar menghapus PIN parsial dan notifikasi merah', () => {
  assert.match(
    loginHtml,
    /function resetLoginEntry\(\)\{cancelScheduledLogin\(\);pinInput\.value='';pinErrorCopy\.textContent='';clearValidationFeedback\(\);renderPin\(\)\}/,
  );
  assert.match(
    loginHtml,
    /document\.querySelector\('\.login-btn'\)\.addEventListener\('click',\(\)=>\{resetLoginEntry\(\);/,
  );
  assert.match(
    loginHtml,
    /document\.querySelector\('\.register-btn'\)\.addEventListener\('click',\(\)=>\{resetLoginEntry\(\);/,
  );
});

test('lockout PIN aktif setelah tiga kegagalan dan bertahan setelah halaman dimuat ulang', () => {
  assert.match(
    loginHtml,
    /const isLoginLocked=\(\)=>\{if\(loginLockoutUntil>Date\.now\(\)\)return true;if\(loginLockoutUntil\)clearLoginLockout\(\);return false\}/,
  );
  assert.match(loginHtml, /failedLoginAttempts>=LOGIN_MAX_ATTEMPTS\)startLoginLockout\(\)/);
  assert.match(
    loginHtml,
    /loginLockoutUntil=Date\.now\(\)\+LOGIN_LOCKOUT_MS;sessionStorage\.setItem\(LOGIN_LOCKOUT_KEY,String\(loginLockoutUntil\)\)/,
  );
  assert.match(loginHtml, /setLoginControlsDisabled\(true\)/);
  assert.match(
    loginHtml,
    /if\(loginLockoutUntil>Date\.now\(\)\)\{updateLoginLockout\(\);loginLockoutTimer=window\.setInterval\(updateLoginLockout,1000\)\}/,
  );
  assert.doesNotMatch(
    loginHtml,
    /sessionStorage\.removeItem\(LOGIN_ATTEMPTS_KEY\);sessionStorage\.removeItem\(LOGIN_LOCKOUT_KEY\);pinLockout\.hidden=true;renderPin\(\)/,
  );
});

test('kegagalan kredensial menyarankan Owner, bukan mengklaim sesi berakhir', () => {
  assert.match(loginHtml, /error\?\.kind==='credentials'/);
  assert.match(
    loginHtml,
    /if\(error\?\.kind==='credentials'\)\{failedLoginAttempts\+\+;sessionStorage\.setItem\(LOGIN_ATTEMPTS_KEY,String\(failedLoginAttempts\)\);pinInput\.value='';rejectedPin=true;renderPin\(\)\}/,
  );
  assert.match(loginHtml, /error\?\.kind==='credentials'\?'PIN tidak cocok'/);
  assert.doesNotMatch(loginHtml, /PIN salah\. Sesi Anda berakhir\./);
});

test('handler dashboard menggunakan tombol pada cakupan yang benar', () => {
  assert.match(dashboardHtml, /const installBtn = document\.getElementById\('installBtn'\);/);
  assert.match(dashboardHtml, /installBtn\?\.addEventListener\('click'/);
});

test('cache PWA dinaikkan untuk menyegarkan halaman hasil perbaikan', () => {
  assert.match(serviceWorker, /const CACHE_NAME = 'radjabaru-shell-v231';/);
  assert.match(serviceWorker, /'\.\/login\.css\?v=132'/);
  assert.match(serviceWorker, /'\.\/login\.css\?v=91'/);
  assert.match(loginMobileCss, /border-radius: 48px/);
  assert.match(loginHtml, /login-mobile\.css\?v=197/);
  assert.match(serviceWorker, /'\.\/login-mobile\.css\?v=197'/);
});

test('login mobile keeps its card size and centering stable across viewport changes', () => {
  assert.match(loginCss, /min-height: 100vh;\s*min-height: 100svh;/);
  assert.match(loginCss, /width: min\(100%, 840px\)/);
  assert.match(loginCss, /height: 540px/);
  assert.match(loginCss, /border-radius: 48px/);
  assert.match(loginMobileCss, /width: 86%/);
  assert.match(loginMobileCss, /height: 82vh;\s*height: 82svh;/);
  assert.match(
    loginCss,
    /\.pin-keypad button \{\s*width: min\(100%, clamp\(70px, min\(9vw, 9vh\), 88px\)\);\s*aspect-ratio: 1;/,
  );
  assert.match(
    loginMobileCss,
    /\.pin-keypad button \{\s*width: min\(100%, clamp\(60px, min\(19vw, 9vh\), 86px\)\);\s*height: auto;/,
  );
  assert.match(loginCss, /-webkit-tap-highlight-color: transparent/);
  assert.match(loginCss, /\.pin-keypad button:focus:not\(:focus-visible\)\s*\{\s*outline: none;/);
  assert.match(loginCss, /#register-form \.custom-field\s*\{\s*height: 52px;\s*min-height: 52px;/);
  assert.match(
    loginMobileCss,
    /#register-form \.custom-field\s*\{\s*height: 60px;\s*min-height: 60px;/,
  );
  assert.match(
    loginMobileCss,
    /#register-form \.custom-field\s*\{\s*height: 56px;\s*min-height: 56px;/,
  );
  assert.doesNotMatch(loginCss + loginMobileCss, /100dvh|82dvh/);
});
