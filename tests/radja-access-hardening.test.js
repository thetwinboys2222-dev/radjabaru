'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '..', 'shared', 'radja-access.js'), 'utf8');
const edgeSource = fs.readFileSync(
  path.join(__dirname, '..', 'supabase', 'functions', 'radja-access', 'index.ts'),
  'utf8',
);
const fixturePath = path.join('/tmp', `radja-access-hardening-${process.pid}.mjs`);
fs.writeFileSync(fixturePath, source);
const moduleUrl = `file://${fixturePath}`;
let access;

test.before(async () => {
  access = await import(moduleUrl);
});

test.after(() => {
  fs.rmSync(fixturePath, { force: true });
});

test('response object wajib valid dan response malformed ditolak', () => {
  assert.deepEqual(access.validateAccessResponse({ ok: true }), { ok: true });
  assert.throws(
    () => access.validateAccessResponse(null),
    (error) => error.kind === 'malformed',
  );
  assert.throws(
    () => access.validateAccessResponse([]),
    (error) => error.kind === 'malformed',
  );
});

test('timeout memiliki taxonomy terpisah dari network', async () => {
  await assert.rejects(access.withRadjaTimeout(new Promise(() => {}), 5), (error) => {
    assert.equal(error.kind, 'timeout');
    assert.equal(error.message, 'Koneksi terlalu lama. Periksa internet lalu coba lagi.');
    return true;
  });
  assert.equal(
    access.safeRadjaErrorMessage(new TypeError('Failed to fetch')),
    'Koneksi bermasalah. Periksa internet lalu coba lagi.',
  );
});

test('conflict PIN registrasi diberi pesan khusus tanpa membocorkan detail server', async () => {
  const originalFetch = global.fetch;
  try {
    global.fetch = async () => ({
      ok: false,
      status: 409,
      text: async () => JSON.stringify({ message: 'PIN ini sudah digunakan oleh pengguna lain.' }),
    });
    await assert.rejects(
      access.__radjaRequestForTest('payroll', { action: 'register' }),
      (error) => {
        assert.equal(error.kind, 'duplicate_pin');
        assert.match(error.message, /PIN.*sudah digunakan.*6 digit.*berbeda/i);
        return true;
      },
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test('login akun pending menampilkan status sedang dalam pengecekan', async () => {
  const originalFetch = global.fetch;
  try {
    global.fetch = async () => ({
      ok: false,
      status: 403,
      text: async () =>
        JSON.stringify({ status: 'pending', message: 'akun sedang diproses Admin' }),
    });
    await assert.rejects(
      access.loginRadja('123456'),
      /Akun sedang dicek Owner\. Tunggu persetujuan\./,
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test('login mencoba sign-in Auth biasa sebelum melakukan perbaikan/provision akun', () => {
  const loginStart = edgeSource.indexOf('if (action === "login")');
  const registerStart = edgeSource.indexOf('if (action === "register")', loginStart);
  assert.ok(loginStart >= 0 && registerStart > loginStart, 'blok login Edge Function ditemukan');
  const loginBlock = edgeSource.slice(loginStart, registerStart);
  const pinCheckIndex = loginBlock.indexOf('admin.rpc("radja_access_account_by_pin"');
  const signInIndex = loginBlock.indexOf('anon.auth.signInWithPassword(credentials)');
  const repairIndex = loginBlock.indexOf('ensureAuthUser(admin, account as Account, pin)');
  assert.ok(
    pinCheckIndex >= 0 && pinCheckIndex < signInIndex,
    'PIN registry diperiksa sebelum sign-in',
  );
  assert.ok(signInIndex >= 0 && repairIndex > signInIndex, 'sign-in didahulukan dari repair Auth');
  assert.match(
    loginBlock,
    /if \(\(signInError && isInvalidAuthCredentials\(signInError\)\) \|\| metadataSyncNeeded\)\s*\{[\s\S]*?else\s*\{\s*await ensureAuthUser/,
  );
  assert.match(edgeSource, /function isInvalidAuthCredentials\(error: unknown\): boolean/);
  assert.match(edgeSource, /function authMetadataMatches\(/);
  assert.match(loginBlock, /!authMetadataMatches\(session\.user, account as Account\)/);
  assert.match(loginBlock, /syncAuthUserById\(admin, session\.user\.id, account as Account, pin\)/);
  assert.match(loginBlock, /session\.user\?\.email !== account\.auth_email/);
  assert.match(
    loginBlock,
    /if \(session\.user\?\.email !== account\.auth_email \|\| !authMetadataMatches/,
  );
  assert.match(
    loginBlock,
    /catch \(error\) \{\s*console\.error\("radja-access login auth repair failed"[\s\S]*?return fail\("Authentication service temporarily unavailable", 503\)/,
  );
  assert.match(loginBlock, /if \(error\) \{[\s\S]*?Authentication service temporarily unavailable/);
  assert.match(
    loginBlock,
    /if \(!signInError \|\| !isInvalidAuthCredentials\(signInError\) \|\| repairedAuthUser\)/,
  );
  assert.match(loginBlock, /Authentication service temporarily unavailable/);
});

test('login membedakan PIN salah dari gangguan sementara pada salah satu project', async () => {
  const originalFetch = global.fetch;
  try {
    global.fetch = async (url) => {
      if (String(url).includes('lkguasmeqbucsserqujd')) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              ok: true,
              role: 'employee',
              session: { access_token: 'access', refresh_token: 'refresh' },
              account: { id: 'employee-1', name: 'Test' },
            }),
        };
      }
      throw new TypeError('Failed to fetch');
    };
    await assert.rejects(access.loginRadja('123456'), (error) => {
      assert.equal(error.kind, 'network');
      assert.match(error.message, /Koneksi bermasalah/);
      return true;
    });

    global.fetch = async () => ({
      ok: false,
      status: 401,
      text: async () => JSON.stringify({ message: 'Invalid PIN' }),
    });
    await assert.rejects(access.loginRadja('123456'), (error) => {
      assert.equal(error.kind, 'auth');
      return true;
    });
  } finally {
    global.fetch = originalFetch;
  }
});

test('login mengulang sekali setelah gangguan jaringan', async () => {
  const originalFetch = global.fetch;
  let attempts = 0;
  try {
    global.fetch = async (url) => {
      if (String(url).includes('zekapkummftbpgyfcemr')) {
        attempts += 1;
        throw new TypeError('Failed to fetch');
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            ok: true,
            role: 'employee',
            session: { access_token: 'access', refresh_token: 'refresh' },
            account: { id: 'employee-1', name: 'Test' },
          }),
      };
    };
    await assert.rejects(access.loginRadja('123456'), (error) => error.kind === 'network');
    assert.equal(attempts, 2);
  } finally {
    global.fetch = originalFetch;
  }
});

test('retry eksplisit berhenti setelah satu percobaan ulang', async () => {
  let attempts = 0;
  const result = await access.retryRadja(async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('fixture network');
    return 'recovered';
  });
  assert.equal(result, 'recovered');
  assert.equal(attempts, 2);

  await assert.rejects(
    access.retryRadja(async () => {
      throw new Error('still failing');
    }),
    /still failing/,
  );
});

test('request mock menolak body kosong dan JSON malformed tanpa membocorkan isi server', async () => {
  const originalFetch = global.fetch;
  try {
    global.fetch = async () => ({ ok: true, status: 200, text: async () => '' });
    await assert.rejects(
      access.__radjaRequestForTest('inventory', { action: 'fixture' }),
      (error) => {
        assert.equal(error.kind, 'malformed');
        assert.equal(error.message, 'Data yang diterima tidak sesuai. Muat ulang halaman.');
        return true;
      },
    );

    global.fetch = async () => ({
      ok: false,
      status: 500,
      text: async () => JSON.stringify({ message: 'SQL table secret' }),
    });
    await assert.rejects(
      access.__radjaRequestForTest('inventory', { action: 'fixture' }),
      (error) => {
        assert.equal(error.kind, 'server');
        assert.doesNotMatch(error.message, /SQL|table|secret/i);
        return true;
      },
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test('route guard dan submit utama memiliki pencegahan operasi ganda', () => {
  const guard = fs.readFileSync(path.join(__dirname, '..', 'shared', 'route-guard.js'), 'utf8');
  const pegawai = fs.readFileSync(path.join(__dirname, '..', 'pegawai', 'js', 'app.js'), 'utf8');
  assert.match(guard, /pathname\.startsWith\(RADJA_BASE_PATH\)/);
  assert.match(guard, /new URL\(urls\.login\)\.pathname/);
  assert.match(pegawai, /if \(_saveInFlight\) return/);
  assert.match(pegawai, /_saveInFlight = false/);
  assert.doesNotMatch(pegawai, /new Promise\(\(\) => \{\}\)/);
});
