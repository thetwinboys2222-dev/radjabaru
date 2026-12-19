/* Contract matches supabase/functions/radja-access/index.ts.
 * Login: POST {action:'login',pin}; active reply {status:'active',session,user}.
 * Registration: POST {action:'register',id,name,bagian,kelompok_form,pin}.
 * Owner actions: list-employees; edit-employee with id + editable fields;
 * approve-employee with id. These require Payroll bearer session; backend is the
 * authority. Registration is sent to Payroll first, then Inventory with one UUID.
 * Supabase clients persist each project session via setSession; app localStorage
 * contains only a UX profile, never credentials or an auth session.
 */
const PROJECTS = Object.freeze({
  inventory: {
    url: 'https://lkguasmeqbucsserqujd.supabase.co',
    key: 'sb_publishable_3sXr47QVZJgN26MDELyc5A_99WcLLOt',
  },
  payroll: {
    url: 'https://zekapkummftbpgyfcemr.supabase.co',
    key: 'sb_publishable_uhI2424t32ar_rVLkAfZ5w_FnsTU_YL',
  },
});
const PROFILE_KEY = 'radja_access_profile';
const REQUEST_TIMEOUT_MS = 12000;
const LOGIN_TIMEOUT_MS = 20000;
const clients = new Map();
const URLS = Object.freeze({
  login: new URL('../login.html', import.meta.url),
  home: new URL('../', import.meta.url),
  buyer: new URL('../Pesanan/', import.meta.url),
  employee: new URL('../pegawai/', import.meta.url),
});
export const RADJA_BASE_PATH = new URL('../', import.meta.url).pathname;

const SAFE_MESSAGES = Object.freeze({
  network: 'Koneksi bermasalah. Periksa internet lalu coba lagi.',
  timeout: 'Koneksi terlalu lama. Periksa internet lalu coba lagi.',
  auth: 'Sesi Anda berakhir. Silakan masuk kembali.',
  credentials:
    'PIN tidak cocok atau akun belum aktif/terdaftar di aplikasi yang diperlukan. Jika PIN benar, hubungi Owner.',
  permission: 'Akun ini tidak memiliki akses ke halaman tersebut.',
  malformed: 'Data yang diterima tidak sesuai. Muat ulang halaman.',
  server: 'Server belum dapat memproses permintaan. Coba lagi.',
  duplicate_pin:
    'PIN tersebut sudah digunakan pegawai lain. Gunakan PIN 6 digit yang berbeda dari bagian lain.',
});

export function radjaError(kind = 'server', cause) {
  const error = new Error(SAFE_MESSAGES[kind] || SAFE_MESSAGES.server, { cause });
  error.kind = kind;
  if (cause?.status) error.status = cause.status;
  return error;
}

export function safeRadjaErrorMessage(error) {
  if (error?.kind && SAFE_MESSAGES[error.kind]) return SAFE_MESSAGES[error.kind];
  const raw = String(error?.message || '').toLowerCase();
  if (error?.name === 'AbortError' || /timeout|timed out|terlalu lama/.test(raw))
    return SAFE_MESSAGES.timeout;
  if (/network|fetch|offline|failed to fetch|load failed/.test(raw)) return SAFE_MESSAGES.network;
  if (error?.status === 403 || /forbidden/.test(raw)) return SAFE_MESSAGES.permission;
  if (error?.status === 401 || /unauthori|session|token/.test(raw)) return SAFE_MESSAGES.auth;
  return SAFE_MESSAGES.server;
}

function timeoutSignal(ms) {
  if (typeof AbortController === 'undefined') return { signal: undefined, cancel: () => {} };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, cancel: () => clearTimeout(timer) };
}

export function validateAccessResponse(result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw radjaError('malformed');
  return result;
}

export function withRadjaTimeout(promise, ms = REQUEST_TIMEOUT_MS) {
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      setTimeout(
        () => reject(radjaError('timeout')),
        Math.max(1, Number(ms) || REQUEST_TIMEOUT_MS),
      );
    }),
  ]);
}

export async function retryRadja(operation, retries = 1) {
  const maxAttempts = Math.max(1, Math.min(2, Number(retries) + 1));
  let lastError;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      return await operation(attempt);
    } catch (error) {
      lastError = error;
      if (attempt + 1 >= maxAttempts) throw error;
    }
  }
  throw lastError || radjaError('server');
}

async function getClient(project) {
  const cfg = PROJECTS[project];
  if (!cfg) throw new Error('Project Radja tidak valid.');
  if (!clients.has(project)) {
    const { createClient } =
      await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
    clients.set(
      project,
      createClient(cfg.url, cfg.key, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
      }),
    );
  }
  return clients.get(project);
}
// Reuse client yang sama dengan sesi login Radja pada halaman aplikasi lain.
// Ini mencegah client baru berjalan sebagai anon dan gagal melewati RLS.
export async function getRadjaClient(project) {
  return getClient(project);
}
function accessUrl(project) {
  return `${PROJECTS[project].url}/functions/v1/radja-access`;
}
async function request(project, payload, token, options = {}) {
  const cfg = PROJECTS[project];
  if (!cfg) throw radjaError('server');
  const headers = { 'Content-Type': 'application/json', apikey: cfg.key };
  if (token) headers.Authorization = `Bearer ${token}`;
  const attempts = Math.max(1, Math.min(2, Number(options.retries || 0) + 1));
  const timeoutMs = Math.max(1, Number(options.timeoutMs) || REQUEST_TIMEOUT_MS);
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const timer = timeoutSignal(timeoutMs);
    try {
      const response = await fetch(accessUrl(project), {
        method: 'POST',
        headers,
        body: JSON.stringify({ ...payload, project }),
        ...(timer.signal ? { signal: timer.signal } : {}),
      });
      const text = await response.text();
      if (!text.trim()) throw radjaError('malformed');
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch (error) {
        throw radjaError('malformed', error);
      }
      const result = validateAccessResponse(parsed);
      if (
        !response.ok &&
        !(
          (payload.action === 'register' &&
            response.status === 202 &&
            result.status === 'pending') ||
          (payload.action === 'login' && response.status === 403 && result.status === 'pending')
        )
      ) {
        const responseMessage = String(result.message || result.error || '');
        if (
          payload.action === 'register' &&
          response.status === 409 &&
          /pin.*(?:already|sudah|duplicate|terdaftar|dipakai|digunakan)/i.test(responseMessage)
        ) {
          throw radjaError('duplicate_pin');
        }
        const error = radjaError(
          response.status === 401 ? 'auth' : response.status === 403 ? 'permission' : 'server',
        );
        error.status = response.status;
        throw error;
      }
      return result;
    } catch (error) {
      lastError = error?.kind
        ? error
        : error?.name === 'AbortError'
          ? radjaError('timeout', error)
          : radjaError('network', error);
      if (attempt + 1 >= attempts || (lastError.kind !== 'network' && lastError.kind !== 'timeout'))
        throw lastError;
    } finally {
      timer.cancel();
    }
  }
  throw lastError || radjaError('server');
}
export const __radjaRequestForTest = request;
function active(reply) {
  const account = reply?.account || reply?.user;
  return (
    (reply?.ok === true || reply?.status === 'active') &&
    reply.session?.access_token &&
    reply.session?.refresh_token &&
    ['owner', 'buyer', 'employee'].includes(reply.role || account?.role)
  );
}
async function saveSession(project, session) {
  const { error } = await (
    await getClient(project)
  ).auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token });
  if (error) throw error;
}

export async function loginRadja(pin) {
  if (typeof pin !== 'string' || !/^\d{6}$/.test(pin))
    throw new Error('Masukkan PIN tepat 6 digit angka.');
  const loginOptions = { retries: 1, timeoutMs: LOGIN_TIMEOUT_MS };
  const results = await Promise.allSettled([
    request('inventory', { action: 'login', password: pin }, undefined, loginOptions),
    request('payroll', { action: 'login', password: pin }, undefined, loginOptions),
  ]);
  const sessions = new Map();
  results.forEach((r, i) => {
    if (r.status === 'fulfilled' && active(r.value))
      sessions.set(i ? 'payroll' : 'inventory', r.value);
  });
  if (!sessions.size) {
    const pending = results.find((r) => r.status === 'fulfilled' && r.value?.status === 'pending');
    const failures = results.filter((r) => r.status === 'rejected').map((r) => r.reason);
    if (pending) throw new Error('Akun sedang dicek Owner. Tunggu persetujuan.');
    const transient = failures.find((error) =>
      ['timeout', 'network', 'server'].includes(error?.kind),
    );
    if (transient) throw transient;
    if (failures.some((error) => error?.kind === 'auth')) throw radjaError('credentials');
    throw failures[0] || radjaError('server');
  }
  const replies = [...sessions.values()];
  const roleOf = (r) => r.role || r.account?.role || r.user?.role;
  if (new Set(replies.map(roleOf)).size !== 1)
    throw new Error('Peran akun tidak konsisten antar aplikasi. Hubungi Owner.');
  const role = roleOf(replies[0]),
    required = role === 'buyer' ? ['inventory'] : ['inventory', 'payroll'];
  if (required.some((p) => !sessions.has(p))) {
    const transient = results
      .filter((r) => r.status === 'rejected')
      .map((r) => r.reason)
      .find((error) => ['timeout', 'network', 'server'].includes(error?.kind));
    if (transient) throw transient;
    throw new Error('Akun tidak ditemukan di seluruh aplikasi yang diperlukan. Hubungi Owner.');
  }
  try {
    await Promise.all(
      required.map((project) => saveSession(project, sessions.get(project).session)),
    );
  } catch (error) {
    await logoutRadja();
    throw radjaError(error?.kind === 'auth' ? 'auth' : 'server', error);
  }
  const user = replies[0].account || replies[0].user || {},
    profile = {
      role,
      account: {
        id: String(user.id || ''),
        name: user.name || '',
        bagian: user.bagian || '',
        kelompok_form: user.kelompok_form || '',
      },
    };
  localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  return profile;
}

export async function listEmployeeSections() {
  const result = await request('payroll', { action: 'list-sections' });
  return Array.isArray(result.sections)
    ? result.sections.filter((section) => typeof section === 'string')
    : [];
}

export async function registerEmployee({ name, bagian, kelompok_form, password }) {
  const fields = {
    name: String(name || '').trim(),
    bagian: String(bagian || '').trim(),
    kelompok_form: String(kelompok_form || '').trim(),
  };
  if (
    !fields.name ||
    !fields.bagian ||
    !fields.kelompok_form ||
    typeof password !== 'string' ||
    !/^\d{6}$/.test(password)
  )
    throw new Error('Lengkapi semua kolom dengan PIN tepat 6 digit angka.');
  const payroll = await request('payroll', {
    action: 'register',
    ...fields,
    password,
    project: 'payroll',
  });
  const accountId = payroll.account_id;
  if (!accountId || payroll.status !== 'pending')
    throw new Error('Pendaftaran Payroll belum tercatat sebagai pending. Coba lagi.');
  const inventory = await request('inventory', {
    action: 'register',
    ...fields,
    password,
    project: 'inventory',
    account_id: accountId,
  });
  if (inventory.account_id !== accountId || inventory.status !== 'pending')
    throw new Error(
      'Pendaftaran Inventory belum tersambung ke akun Payroll. Hubungi Owner sebelum mencoba ulang.',
    );
  return { pending: true, account_id: accountId };
}

function getRadjaProfile() {
  try {
    const p = JSON.parse(localStorage.getItem(PROFILE_KEY) || 'null');
    return p &&
      ['owner', 'buyer', 'employee'].includes(p.role) &&
      p.account &&
      typeof p.account.id === 'string' &&
      p.account.id.trim().length > 0
      ? p
      : null;
  } catch {
    return null;
  }
}
export function isRadjaOwner() {
  return getRadjaProfile()?.role === 'owner';
}
export async function getRadjaIdentity() {
  try {
    const projects = ['inventory', 'payroll'];
    const clients = await Promise.all(projects.map((project) => getClient(project)));
    const results = await Promise.all(
      clients.map(async (client) => {
        const [authResult, roleResult] = await Promise.all([
          client.auth.getUser(),
          client.rpc('rls_app_role'),
        ]);
        return {
          user: authResult.data?.user,
          authError: authResult.error,
          role: roleResult.data,
          roleError: roleResult.error,
        };
      }),
    );
    const inventory = results[0];
    const payroll = results[1];
    if (inventory.authError || inventory.roleError || !inventory.user) return null;
    if (
      inventory.user.app_metadata?.role === 'buyer' &&
      inventory.role === 'buyer' &&
      !payroll.user
    )
      return { role: 'buyer', id: String(inventory.user.app_metadata.access_account_id || '') };
    if (payroll.authError || payroll.roleError || !payroll.user) return null;
    const role = payroll.role;
    if (!['owner', 'employee'].includes(role) || inventory.role !== role) return null;
    const payrollAccountId = String(payroll.user.app_metadata?.access_account_id || '');
    const inventoryAccountId = String(inventory.user.app_metadata?.access_account_id || '');
    if (!payrollAccountId || payrollAccountId !== inventoryAccountId) return null;
    if (payroll.user.app_metadata?.role !== role || inventory.user.app_metadata?.role !== role)
      return null;
    if (role === 'owner') return { role, id: payrollAccountId };

    const employeeId = String(payroll.user.app_metadata?.employee_id || '');
    if (
      !employeeId ||
      employeeId !== payrollAccountId ||
      inventory.user.app_metadata?.employee_id !== employeeId
    )
      return null;
    const { data: profile, error } = await clients[1].rpc('rls_employee_profile');
    if (
      error ||
      !profile ||
      String(profile.id || '') !== employeeId ||
      !String(profile.name || '').trim()
    )
      return null;
    return {
      role,
      id: employeeId,
      name: String(profile.name).trim(),
      bagian: String(profile.bagian || '').trim(),
      kelompok_form: String(profile.kelompok_form || '').trim(),
    };
  } catch {
    return null;
  }
}
async function ownerRequest(payload, project = 'payroll') {
  const profile = getRadjaProfile();
  if (!profile || profile.role !== 'owner') throw new Error('Akses Owner diperlukan.');
  const { data, error } = await (await getClient(project)).auth.getSession();
  if (error || !data.session?.access_token)
    throw new Error('Sesi Owner tidak tersedia untuk project ' + project + '. Masuk kembali.');
  return request(project, payload, data.session.access_token);
}
export async function createEmployeeByOwner({ name, bagian, kelompok_form, pin }) {
  const fields = {
    name: String(name || '')
      .trim()
      .toLocaleUpperCase('id'),
    bagian: String(bagian || '').trim(),
    kelompok_form: String(kelompok_form || '').trim(),
  };
  if (
    !fields.name ||
    !fields.bagian ||
    !fields.kelompok_form ||
    typeof pin !== 'string' ||
    !/^\d{6}$/.test(pin)
  ) {
    throw new Error('Nama, Bagian, Kelompok Form, dan PIN tepat 6 digit wajib diisi.');
  }
  let payroll;
  try {
    payroll = await ownerRequest(
      { action: 'create-employee', ...fields, password: pin },
      'payroll',
    );
  } catch (error) {
    const wrapped = new Error(`Payroll: ${safeRadjaErrorMessage(error)}`, {
      cause: error,
    });
    wrapped.status = error.status;
    wrapped.code = error.code;
    throw wrapped;
  }
  const accountId = payroll.account_id;
  if (!accountId || payroll.employee_id !== accountId || payroll.status !== 'active') {
    throw new Error(
      'Payroll mengembalikan identitas akun tidak lengkap; Inventory tidak dibuat. Periksa akun Payroll sebelum mencoba ulang.',
    );
  }
  try {
    const inventory = await ownerRequest(
      { action: 'create-employee', account_id: accountId, ...fields, password: pin },
      'inventory',
    );
    if (
      inventory.account_id !== accountId ||
      inventory.employee_id !== accountId ||
      inventory.status !== 'active'
    ) {
      throw new Error('Inventory mengembalikan identitas akun tidak konsisten.');
    }
    return { account_id: accountId, payroll, inventory };
  } catch (error) {
    const wrapped = new Error(
      `Payroll berhasil, tetapi Inventory belum tersinkron. Jangan buat akun baru dengan nama berbeda; periksa status Inventory lalu coba recovery.`,
      { cause: error },
    );
    wrapped.status = error.status;
    wrapped.code = error.code;
    throw wrapped;
  }
}
export async function archiveEmployee(id) {
  if (!id) throw new Error('ID akun pegawai tidak valid.');
  const operation_id = crypto.randomUUID();
  try {
    return await ownerRequest({ action: 'archive-employee', id, operation_id }, 'payroll');
  } catch (error) {
    throw new Error(
      `Arsip payroll/inventory gagal atau masuk recovery. Operation ID ${operation_id}. Coba lagi setelah memeriksa status akun.`,
      { cause: error },
    );
  }
}
export async function permanentlyDeleteEmployee(id) {
  if (!id) throw new Error('ID akun pegawai tidak valid.');
  const payload = { action: 'permanent-delete-employee', id };
  const payroll = await ownerRequest(payload, 'payroll');
  const inventory = await ownerRequest(payload, 'inventory');
  return { payroll, inventory };
}
export async function listEmployees() {
  const r = await ownerRequest({ action: 'list-employees' });
  return r.employees || [];
}
export async function resetBusinessData() {
  const completed = [];
  for (const project of ['payroll', 'inventory']) {
    try {
      const result = await ownerRequest(
        { action: 'reset-business-data', confirmation: 'RESET SEMUA DATA RADJA' },
        project,
      );
      completed.push({ project, result });
    } catch (error) {
      const name = project === 'payroll' ? 'Payroll' : 'Inventory';
      const done = completed
        .map((item) => (item.project === 'payroll' ? 'Payroll' : 'Inventory'))
        .join(' dan ');
      const prefix = done
        ? `${done} sudah berhasil direset, tetapi ${name} gagal direset.`
        : `${name} gagal direset.`;
      throw new Error(
        `${prefix} Reset dua database tidak atomik; akun non-Owner mungkin sudah terhapus. Muat ulang dan periksa Payroll serta Inventory sebelum mencoba lagi.`,
        { cause: error },
      );
    }
  }
  return completed;
}
export async function editEmployee(id, updates) {
  if (!id || !updates || typeof updates !== 'object')
    throw new Error('ID atau perubahan akun tidak valid.');
  const payload = { action: 'edit-employee', id, ...updates };
  const [payroll, inventory] = await Promise.all([
    ownerRequest(payload, 'payroll'),
    ownerRequest(payload, 'inventory'),
  ]);
  return payroll.account || inventory.account;
}
export async function renamePayrollSection(oldName, newName) {
  const oldSection = String(oldName || '')
    .trim()
    .toLocaleUpperCase('id');
  const newSection = String(newName || '')
    .trim()
    .toLocaleUpperCase('id');
  if (!oldSection || !newSection || oldSection === newSection)
    throw new Error('Nama bagian lama dan baru harus berbeda dan tidak boleh kosong.');

  const inventoryClient = await getClient('inventory');
  const { data: inventoryUpdated, error: inventoryError } = await inventoryClient.rpc(
    'rename_inventory_section_accounts',
    { p_old_name: oldSection, p_new_name: newSection },
  );
  if (inventoryError) {
    if (String(inventoryError.message || '').includes('SECTION_NAME_ALREADY_EXISTS'))
      throw new Error('Nama bagian tersebut sudah digunakan pada akun Inventory.', {
        cause: inventoryError,
      });
    throw new Error('Gagal menyinkronkan akun Inventory. Coba lagi.', { cause: inventoryError });
  }

  try {
    const { data, error } = await (
      await getClient('payroll')
    ).rpc('rename_payroll_section', {
      p_old_name: oldSection,
      p_new_name: newSection,
    });
    if (error) throw error;
    return { payroll: data, inventoryUpdated: Number(inventoryUpdated || 0) };
  } catch (error) {
    try {
      const { error: rollbackError } = await inventoryClient.rpc(
        'rename_inventory_section_accounts',
        { p_old_name: newSection, p_new_name: oldSection },
      );
      if (rollbackError) throw rollbackError;
    } catch (rollbackError) {
      throw new Error(
        'Gagal memperbarui Payroll dan pemulihan Inventory. Hubungi Owner sebelum mencoba lagi.',
        { cause: rollbackError },
      );
    }
    if (String(error.message || '').includes('SECTION_NAME_ALREADY_EXISTS'))
      throw new Error('Nama bagian tersebut sudah digunakan.', { cause: error });
    if (String(error.message || '').includes('SECTION_NOT_FOUND'))
      throw new Error('Bagian lama tidak ditemukan. Muat ulang aplikasi lalu coba lagi.', {
        cause: error,
      });
    throw new Error('Gagal mengganti nama bagian. Muat ulang aplikasi lalu coba lagi.', {
      cause: error,
    });
  }
}
export async function approveEmployee(id) {
  if (!id) throw new Error('ID akun tidak valid.');
  const payload = { action: 'approve-employee', id };
  const [payroll, inventory] = await Promise.all([
    ownerRequest(payload, 'payroll'),
    ownerRequest(payload, 'inventory'),
  ]);
  return { payroll, inventory };
}
export async function resetEmployeePin(id, pin) {
  if (!id) throw new Error('ID akun tidak valid.');
  if (typeof pin !== 'string' || !/^\d{6}$/.test(pin))
    throw new Error('PIN harus tepat 6 digit angka.');
  const projects = ['payroll', 'inventory'];
  const results = await Promise.allSettled(
    projects.map((project) => ownerRequest({ action: 'reset-employee-pin', id, pin }, project)),
  );
  const successes = results.filter(
    (result) => result.status === 'fulfilled' && result.value?.status === 'updated',
  ).length;
  if (successes === projects.length) return { status: 'updated', id };
  if (successes > 0)
    throw new Error(
      'PIN hanya berhasil diperbarui pada satu project. Jangan berikan PIN kepada pegawai karena akun bisa tidak sinkron. Pilih PIN baru lalu ulangi reset.',
    );

  const messages = results
    .map((result, index) => {
      const message =
        result.status === 'rejected'
          ? safeRadjaErrorMessage(result.reason)
          : result.value?.status === 'updated'
            ? 'berhasil'
            : 'gagal diproses';
      return message
        ? `${projects[index] === 'payroll' ? 'Payroll' : 'Inventory'}: ${message}`
        : null;
    })
    .filter(Boolean);
  throw new Error(messages.join(' ') || 'Reset PIN gagal pada kedua project.');
}
export async function logoutRadja() {
  localStorage.removeItem(PROFILE_KEY);
  sessionStorage.removeItem('radja_login_complete');
  await Promise.all(
    ['inventory', 'payroll'].map(async (p) => {
      try {
        await (await getClient(p)).auth.signOut({ scope: 'local' });
      } catch {
        /* best effort */
      }
    }),
  );
}

export function radjaUrls() {
  return {
    login: URLS.login.href,
    home: URLS.home.href,
    buyer: URLS.buyer.href,
    employee: URLS.employee.href,
  };
}
export function radjaHomeForRole(role) {
  return role === 'buyer'
    ? URLS.buyer.href
    : role === 'employee'
      ? URLS.employee.href
      : URLS.home.href;
}
export function dispatchRadjaHub() {
  const p = getRadjaProfile();
  if (!p) return false;
  const target = radjaHomeForRole(p.role);
  if (new URL(target).pathname !== location.pathname) location.replace(target);
  return true;
}
export { getRadjaProfile };
