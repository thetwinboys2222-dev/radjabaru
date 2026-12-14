#!/usr/bin/env node

const required = ['RADJA_E2E_ENV', 'RADJA_E2E_PAYROLL_URL', 'RADJA_E2E_INVENTORY_URL', 'RADJA_E2E_OWNER_PIN', 'RADJA_E2E_EMPLOYEE_PIN'];
for (const key of required) if (!process.env[key]) throw new Error(`${key} wajib diisi`);
if (process.env.RADJA_E2E_ENV !== 'test') throw new Error('E2E hanya boleh berjalan dengan RADJA_E2E_ENV=test');
for (const url of [process.env.RADJA_E2E_PAYROLL_URL, process.env.RADJA_E2E_INVENTORY_URL]) {
  if (/lkguasmeqbucsserqujd|zekapkummftbpgyfcemr/i.test(url)) throw new Error('Production Supabase project ditolak oleh E2E guard');
}

const projects = {
  payroll: process.env.RADJA_E2E_PAYROLL_URL.replace(/\/$/, ''),
  inventory: process.env.RADJA_E2E_INVENTORY_URL.replace(/\/$/, ''),
};
const headers = (project, token) => ({ 'Content-Type': 'application/json', apikey: process.env[`RADJA_E2E_${project.toUpperCase()}_ANON_KEY`] || '', ...(token ? { Authorization: `Bearer ${token}` } : {}) });
async function call(project, payload, token) {
  const res = await fetch(`${projects[project]}/functions/v1/radja-access`, { method: 'POST', headers: headers(project, token), body: JSON.stringify({ ...payload, project }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok && !(payload.action === 'register' && res.status === 202)) throw new Error(`${project}/${payload.action}: ${body.error || body.message || res.status}`);
  return body;
}
const name = `E2E-${Date.now()}`;
const section = process.env.RADJA_E2E_SECTION || 'TEST';
const employeePin = process.env.RADJA_E2E_EMPLOYEE_PIN;

const registered = await call('payroll', { action: 'register', name, bagian: section, kelompok_form: 'cutting', password: employeePin });
if (registered.status !== 'pending') throw new Error('registration did not remain pending');
await call('inventory', { action: 'register', account_id: registered.account_id, name, bagian: section, kelompok_form: 'cutting', password: employeePin });

const ownerPayroll = await call('payroll', { action: 'login', password: process.env.RADJA_E2E_OWNER_PIN });
const ownerInventory = await call('inventory', { action: 'login', password: process.env.RADJA_E2E_OWNER_PIN });
await call('payroll', { action: 'approve-employee', id: registered.account_id }, ownerPayroll.session.access_token);
await call('inventory', { action: 'approve-employee', id: registered.account_id }, ownerInventory.session.access_token);
const employeePayroll = await call('payroll', { action: 'login', password: employeePin });
const employeeInventory = await call('inventory', { action: 'login', password: employeePin });
if (!employeePayroll.session?.access_token || !employeeInventory.session?.access_token) throw new Error('approved employee could not login to both projects');
await call('payroll', { action: 'archive-employee', id: registered.account_id, operation_id: crypto.randomUUID() }, ownerPayroll.session.access_token);
for (const project of ['payroll', 'inventory']) {
  const res = await fetch(`${projects[project]}/functions/v1/radja-access`, { method: 'POST', headers: headers(project), body: JSON.stringify({ action: 'login', project, password: employeePin }) });
  if (res.status !== 401) throw new Error(`${project}: archived employee login was not rejected`);
}
console.log(JSON.stringify({ ok: true, account_id: registered.account_id, name, checks: ['register_pending', 'approve', 'login_both_projects', 'archive_coordinated', 'login_rejected_after_archive'] }, null, 2));
