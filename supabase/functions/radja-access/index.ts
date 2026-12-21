import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};
const TABLE = "app_access_accounts";
const MAX_PIN_LENGTH = 72;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ARCHIVE_OPERATION_RE = UUID_RE;

type Json = Record<string, unknown>;
type Account = {
  id: string;
  name: string;
  bagian: string | null;
  kelompok_form: string | null;
  role: "owner" | "buyer" | "employee";
  status: "pending" | "active" | "rejected";
  employee_id: string | null;
  auth_email: string;
  created_at?: string;
  updated_at?: string;
};

const response = (body: Json, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
});
const fail = (message: string, status = 400) => response({ error: message }, status);
const text = (value: unknown, max = 160): string | null => typeof value === "string" && value.trim().length > 0 && value.trim().length <= max ? value.trim() : null;
const optionalText = (value: unknown, max = 160): string | null | undefined => value === null || value === "" ? null : text(value, max) ?? undefined;
const validPin = (pin: unknown): pin is string => typeof pin === "string" && pin.length >= 6 && pin.length <= MAX_PIN_LENGTH && new TextEncoder().encode(pin).length <= MAX_PIN_LENGTH && !/[\r\n\0]/.test(pin);
const DUPLICATE_PIN_MESSAGE = "PIN ini sudah digunakan oleh pengguna lain. Silakan pilih PIN lain.";
const validRegistrationPin = (pin: unknown): pin is string => typeof pin === "string" && /^\d{6}$/.test(pin);
const normalizeName = (value: string): string => value.trim().toLocaleUpperCase("id");

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

let pinLookupKeyPromise: Promise<CryptoKey | null> | null = null;
async function pinLookupHash(pin: string): Promise<string | null> {
  const secret = Deno.env.get("RADJA_PIN_LOOKUP_SECRET") ?? "";
  if (secret.length < 32) return null;
  if (!pinLookupKeyPromise) {
    pinLookupKeyPromise = crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
  }
  const signature = await crypto.subtle.sign(
    "HMAC",
    await pinLookupKeyPromise,
    new TextEncoder().encode(pin),
  );
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function clients() {
  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) throw new Error("Missing Supabase environment configuration");
  return {
    admin: createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } }),
    anon: createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } }),
  };
}

async function rateLimit(admin: SupabaseClient, action: string, key: string): Promise<boolean> {
  const { data, error } = await admin.rpc("radja_access_rate_limit", {
    p_action: action,
    p_key: await sha256(key),
    p_window_seconds: action === "login" ? 300 : 3600,
    p_max_requests: action === "login" ? 8 : 12,
  });
  if (error) throw new Error("Rate-limit RPC is unavailable");
  return data === true;
}

async function ensureAuthUser(admin: SupabaseClient, account: Account, pin: string) {
  const attributes = {
    email: account.auth_email,
    password: pin,
    email_confirm: true,
    app_metadata: { role: account.role, employee_id: account.employee_id, access_account_id: account.id },
    user_metadata: { name: account.name, bagian: account.bagian, kelompok_form: account.kelompok_form },
  };
  const { data, error } = await admin.auth.admin.createUser(attributes);
  if (!error && data.user) return data.user;
  // A concurrent/retried request may have created the synthetic-email user already.
  const { data: listed, error: lookupError } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  const existing = listed?.users?.find((user) => user.email === account.auth_email);
  if (lookupError || !existing) throw new Error("Could not provision account");
  const { data: updated, error: updateError } = await admin.auth.admin.updateUserById(existing.id, {
    password: pin,
    app_metadata: attributes.app_metadata,
    user_metadata: attributes.user_metadata,
    email_confirm: true,
  });
  if (updateError || !updated.user) throw new Error("Could not provision account");
  return updated.user;
}

async function syncAuthUserById(admin: SupabaseClient, userId: string, account: Account, pin: string) {
  const { data, error } = await admin.auth.admin.updateUserById(userId, {
    password: pin,
    app_metadata: { role: account.role, employee_id: account.employee_id, access_account_id: account.id },
    user_metadata: { name: account.name, bagian: account.bagian, kelompok_form: account.kelompok_form },
    email_confirm: true,
  });
  if (error || !data.user) throw new Error("Could not synchronize account");
  return data.user;
}

function authMetadataMatches(
  user: { app_metadata?: Record<string, unknown>; user_metadata?: Record<string, unknown> } | null | undefined,
  account: Account,
): boolean {
  const app = user?.app_metadata;
  const profile = user?.user_metadata;
  const matchesNullable = (actual: unknown, expected: unknown) =>
    expected === null || expected === undefined ? actual === null || actual === undefined : actual === expected;
  return app?.role === account.role &&
    matchesNullable(app?.employee_id, account.employee_id) &&
    app?.access_account_id === account.id &&
    profile?.name === account.name &&
    matchesNullable(profile?.bagian, account.bagian) &&
    matchesNullable(profile?.kelompok_form, account.kelompok_form);
}

function isInvalidAuthCredentials(error: unknown): boolean {
  const authError = error as { status?: number; code?: string; message?: string } | null;
  return (
    authError?.code === "invalid_credentials" ||
    (authError?.status === 400 && /invalid login credentials/i.test(String(authError.message ?? "")))
  );
}

async function readAccount(admin: SupabaseClient, id: string) {
  return await admin.from(TABLE).select("id,name,bagian,kelompok_form,role,status,employee_id,auth_email,created_at,updated_at").eq("id", id).maybeSingle();
}

async function syncPayrollEmployeeMaster(admin: SupabaseClient, account: Account) {
  const { data: identityRows, error: identityError } = await admin
    .from("payroll_master")
    .select("id,data")
    .eq("data->>type", "pegawai")
    .eq("data->>employee_id", account.id)
    .limit(2);
  if (identityError) throw new Error("Could not inspect employee payroll identity");
  if ((identityRows ?? []).length > 1) {
    throw new Error("More than one legacy payroll employee has this name; manual reconciliation is required");
  }
  let existing = identityRows?.[0] ?? null;
  if (!existing) {
    const { data: legacyRows, error: legacyError } = await admin
      .from("payroll_master")
      .select("id,data")
      .eq("data->>type", "pegawai")
      .ilike("data->>nama", account.name)
      .limit(2);
    if (legacyError) throw new Error("Could not inspect legacy employee payroll profile");
    if ((legacyRows ?? []).length > 1) {
      throw new Error("More than one legacy payroll employee has this name; manual reconciliation is required");
    }
    existing = legacyRows?.[0] ?? null;
  }
  const id = existing?.id ?? `radja-employee-${account.id}`;
  const data = {
    ...(existing?.data && typeof existing.data === "object" && !Array.isArray(existing.data) ? existing.data : {}),
    type: "pegawai",
    nama: account.name,
    bagian: account.bagian,
    kelompok_form: account.kelompok_form,
    subbagian: "",
    employee_id: account.id,
    waktu: new Date().toISOString(),
  };
  const { error } = await admin.from("payroll_master").upsert({ id, data }, { onConflict: "id" });
  if (error) throw new Error("Could not synchronize employee payroll profile");
}

async function createOrActivateEmployee(admin: SupabaseClient, accountId: string, name: string, bagian: string, kelompok: string, pin: string, lookupHash: string | null) {
  const registrationPayload = {
    p_id: accountId,
    p_name: name,
    p_bagian: bagian,
    p_kelompok_form: kelompok,
    p_auth_email: `${accountId}@access.radja.invalid`,
    p_pin: pin,
    ...(lookupHash ? { p_pin_lookup_hash: lookupHash } : {}),
  };
  const { data: registered, error: registerError } = await admin.rpc(
    "radja_access_register_employee",
    registrationPayload,
  );
  if (registerError || !Array.isArray(registered) || !registered[0]) {
    const dbMessage = `${registerError?.message ?? ""} ${registerError?.details ?? ""}`;
    if (dbMessage.includes("PIN_ALREADY_EXISTS")) throw new Error(DUPLICATE_PIN_MESSAGE);
    if (dbMessage.includes("REGISTRATION_ID_ALREADY_EXISTS")) throw new Error("Account ID sudah terdaftar di project ini.");
    throw new Error("Could not create employee access account");
  }
  const { data: row, error: readError } = await readAccount(admin, accountId);
  if (readError || !row) throw new Error("Employee account was created but could not be read back");
  if (row.status === "active") {
    await ensureAuthUser(admin, row as Account, pin);
    return row as Account;
  }
  const user = await ensureAuthUser(admin, row as Account, pin);
  const { data: activated, error: activateError } = await admin
    .from(TABLE)
    .update({ status: "active", updated_at: new Date().toISOString() })
    .eq("id", accountId)
    .eq("status", "pending")
    .select("id,name,bagian,kelompok_form,role,status,employee_id,auth_email,created_at,updated_at")
    .maybeSingle();
  if (activateError || !activated || activated.status !== "active") {
    throw new Error(`Auth user ${user.id} dibuat, tetapi aktivasi akun gagal; jangan anggap pembuatan berhasil penuh`);
  }
  return activated as Account;
}

async function archivePayrollEmployee(admin: SupabaseClient, account: Account) {
  const { data: identityRows, error: identityError } = await admin
    .from("payroll_master")
    .select("id,data")
    .eq("data->>type", "pegawai")
    .eq("data->>employee_id", account.id)
    .limit(100);
  if (identityError) throw new Error("Tidak dapat membaca master Payroll pegawai.");
  let rows = identityRows ?? [];
  if (!rows.length) {
    const { data: legacyRows, error: legacyError } = await admin
      .from("payroll_master")
      .select("id,data")
      .eq("data->>type", "pegawai")
      .ilike("data->>nama", account.name)
      .limit(2);
    if (legacyError) throw new Error("Tidak dapat membaca master Payroll legacy.");
    if ((legacyRows ?? []).length > 1) throw new Error("Master Payroll dengan nama sama lebih dari satu; arsip dibatalkan.");
    rows = legacyRows ?? [];
  }
  const archivedAt = new Date().toISOString();
  for (const row of rows) {
    const previous = row.data && typeof row.data === "object" && !Array.isArray(row.data) ? row.data : {};
    const { error } = await admin.from("payroll_master").update({
      data: { ...previous, employee_id: account.id, archived: true, archived_at: archivedAt },
    }).eq("id", row.id);
    if (error) throw new Error("Master Payroll gagal diarsipkan.");
  }
  return { master_count: rows.length, archived_at: archivedAt };
}

async function findAuthUser(admin: SupabaseClient, email: string) {
  const { data, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (error) throw new Error("Could not inspect Auth user");
  return data?.users?.find((user) => user.email === email) ?? null;
}

function archivePeerConfig() {
  const url = Deno.env.get("RADJA_PEER_ACCESS_URL");
  const secret = Deno.env.get("RADJA_ARCHIVE_INTERNAL_SECRET");
  if (!url || !secret) throw new Error("Cross-project archive is not configured");
  return { url, secret };
}

async function archivePeer(operation: string, id: string, compensate = false) {
  const { url, secret } = archivePeerConfig();
  const result = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Radja-Internal-Secret": secret },
    body: JSON.stringify({ action: compensate ? "compensate-archive-employee" : "archive-employee-peer", project: "inventory", id, operation_id: operation }),
  });
  const body = await result.json().catch(() => ({}));
  if (!result.ok) throw new Error(typeof body?.error === "string" ? body.error : `Peer archive failed (${result.status})`);
  return body;
}

async function startArchiveOperation(admin: SupabaseClient, operation: string, account: Account, actorId: string | null = null) {
  const { data, error } = await admin.from("radja_archive_operations").upsert({
    operation_id: operation,
    account_id: account.id,
    initiated_by: actorId,
    status: "pending",
    updated_at: new Date().toISOString(),
  }, { onConflict: "operation_id" }).select("operation_id,status").single();
  if (error || !data) throw new Error("Archive operation ledger is unavailable");
  if (data.status === "committed") return false;
  return true;
}

async function snapshotArchiveState(admin: SupabaseClient, operation: string, project: "payroll" | "inventory", account: Account) {
  const authUser = await findAuthUser(admin, account.auth_email);
  const { data: existingSnapshot, error: existingError } = await admin.from("radja_archive_snapshots").select("operation_id").eq("operation_id", operation).eq("project", project).maybeSingle();
  if (existingError) throw new Error("Could not inspect archive snapshot");
  if (existingSnapshot) return authUser;
  let masters: unknown[] = [];
  if (project === "payroll") {
    const { data, error } = await admin.from("payroll_master").select("id,data").eq("data->>employee_id", account.id).limit(100);
    if (error) throw new Error("Could not snapshot Payroll master");
    masters = data ?? [];
    if (!masters.length) {
      const { data: legacy, error: legacyError } = await admin.from("payroll_master").select("id,data").eq("data->>type", "pegawai").ilike("data->>nama", account.name).limit(2);
      if (legacyError) throw new Error("Could not snapshot legacy Payroll master");
      if ((legacy ?? []).length > 1) throw new Error("More than one legacy Payroll master matches this employee");
      masters = legacy ?? [];
    }
  }
  const { error } = await admin.from("radja_archive_snapshots").upsert({
    operation_id: operation,
    project,
    account_row: account,
    payroll_master_rows: masters,
    auth_user_id: authUser?.id ?? null,
    auth_banned_until: authUser?.banned_until ?? null,
  }, { onConflict: "operation_id,project" });
  if (error) throw new Error("Could not persist archive snapshot");
  return authUser;
}

async function archiveLocalEmployee(admin: SupabaseClient, operation: string, project: "payroll" | "inventory", account: Account) {
  const authUser = await snapshotArchiveState(admin, operation, project, account);
  if (project === "payroll" && account.status !== "rejected") await archivePayrollEmployee(admin, account);
  const { error: accountError } = await admin.from(TABLE).update({ status: "rejected", updated_at: new Date().toISOString() }).eq("id", account.id).eq("role", "employee");
  if (accountError) throw new Error("Account registry archive failed");
  if (authUser) {
    const { error } = await admin.auth.admin.updateUserById(authUser.id, { ban_duration: "876000h" });
    if (error) throw new Error("Auth revoke failed");
  }
  return { status: "archived", id: account.id, master_count: project === "payroll" ? 1 : 0 };
}

async function permanentlyDeleteLocalEmployee(admin: SupabaseClient, project: "payroll" | "inventory", account: Account) {
  if (project === "payroll") {
    const [{ data: loans, error: loansError }, { data: payments, error: paymentsError }] = await Promise.all([
      admin.from("payroll_pinjaman").select("data").eq("data->>nama", account.name).limit(5000),
      admin.from("payroll_bayar").select("data").eq("data->>nama", account.name).limit(5000),
    ]);
    if (loansError || paymentsError) throw new Error("Tidak dapat memeriksa kewajiban pinjaman pegawai.");
    const totalLoans = (loans ?? []).reduce((sum, row) => sum + Number((row.data as Json)?.nominal || 0), 0);
    const totalPayments = (payments ?? []).reduce((sum, row) => sum + Number((row.data as Json)?.bayar || 0), 0);
    if (Math.max(0, totalLoans - totalPayments) > 0) {
      throw new Error("Pegawai masih memiliki kewajiban pembayaran pinjaman; gunakan Nonaktifkan.");
    }
    const { data: identityRows, error: identityError } = await admin
      .from("payroll_master")
      .select("id")
      .eq("data->>type", "pegawai")
      .or(`data->>employee_id.eq.${account.id},data->>nama.ilike.${account.name}`)
      .limit(100);
    if (identityError) throw new Error("Master pegawai tidak dapat dibaca.");
    for (const row of identityRows ?? []) {
      const { error } = await admin.from("payroll_master").delete().eq("id", row.id);
      if (error) throw new Error("Master pegawai gagal dihapus.");
    }
  }
  const authUser = await findAuthUser(admin, account.auth_email);
  const { error: accountError } = await admin.from(TABLE).delete().eq("id", account.id).eq("role", "employee");
  if (accountError) throw new Error("Akun pegawai gagal dihapus.");
  if (authUser) {
    const { error } = await admin.auth.admin.deleteUser(authUser.id);
    if (error) throw new Error("Kredensial Auth pegawai gagal dihapus.");
  }
  return { status: "deleted", id: account.id };
}

async function compensateLocalArchive(admin: SupabaseClient, operation: string, project: "payroll" | "inventory") {
  const { data: snapshot, error } = await admin.from("radja_archive_snapshots").select("account_row,payroll_master_rows,auth_user_id,auth_banned_until").eq("operation_id", operation).eq("project", project).maybeSingle();
  if (error || !snapshot) throw new Error("Archive snapshot not found");
  const account = snapshot.account_row as Account;
  const { error: accountError } = await admin.from(TABLE).upsert(account, { onConflict: "id" });
  if (accountError) throw new Error("Account compensation failed");
  if (project === "payroll") {
    for (const row of (snapshot.payroll_master_rows as Array<{ id: number; data: Json }>)) {
      const { error: masterError } = await admin.from("payroll_master").upsert(row, { onConflict: "id" });
      if (masterError) throw new Error("Payroll master compensation failed");
    }
  }
  if (snapshot.auth_user_id) {
    const { error: authError } = await admin.auth.admin.updateUserById(snapshot.auth_user_id, { ban_duration: snapshot.auth_banned_until ?? "none" });
    if (authError) throw new Error("Auth compensation failed");
  }
}

async function markArchive(admin: SupabaseClient, operation: string, status: string, lastError: string | null = null) {
  await admin.from("radja_archive_operations").update({ status, last_error: lastError, updated_at: new Date().toISOString(), committed_at: status === "committed" ? new Date().toISOString() : null }).eq("operation_id", operation);
}

async function readPayrollSections(admin: SupabaseClient): Promise<string[]> {
  const { data, error } = await admin
    .from("payroll_master")
    .select("data")
    .eq("data->>type", "bagian")
    .limit(200);
  if (error) throw new Error("Payroll section master query failed");
  const names = (data ?? [])
    .map((row) => {
      const value = row.data;
      if (!value || typeof value !== "object" || Array.isArray(value)) return null;
      return text((value as Json).nama, 120);
    })
    .filter((name): name is string => Boolean(name));
  return [...new Set(names)].sort((a, b) => a.localeCompare(b, "id"));
}

async function requireOwner(req: Request, anon: SupabaseClient) {
  const authorization = req.headers.get("Authorization") ?? "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const { data, error } = await anon.auth.getUser(match[1]);
  if (error || !data.user || data.user.app_metadata?.role !== "owner") return null;
  return data.user;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return fail("Method not allowed", 405);
  if (!req.headers.get("content-type")?.toLowerCase().includes("application/json")) return fail("Content-Type must be application/json", 415);

  try {
    const parsed: unknown = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return fail("Invalid request body");
    const body = parsed as Json;
    const action = text(body.action, 40);
    if (!action) return fail("Invalid action");
    const project = text(body.project, 20);
    if (project !== "inventory" && project !== "payroll") return fail("Invalid project");
    const { admin, anon } = clients();

    if (action === "list-sections") {
      if (project !== "payroll") return fail("Section list is available from Payroll only", 404);
      try {
        return response({ sections: await readPayrollSections(admin) });
      } catch {
        return fail("Could not load section master", 500);
      }
    }

    if (action === "archive-employee-peer" || action === "compensate-archive-employee" || action === "permanent-delete-employee-peer") {
      const internalSecret = Deno.env.get("RADJA_ARCHIVE_INTERNAL_SECRET");
      if (!internalSecret || req.headers.get("X-Radja-Internal-Secret") !== internalSecret) return fail("Internal authorization required", 401);
      if (project !== "inventory") return fail("Peer archive is available on Inventory only", 404);
      const id = text(body.id, 36);
      const operation = text(body.operation_id, 36);
      if (!id || !UUID_RE.test(id) || !operation || !ARCHIVE_OPERATION_RE.test(operation)) return fail("Invalid archive operation", 400);
      const { data: account, error: accountError } = await readAccount(admin, id);
      if (accountError || !account || account.role !== "employee") return fail("Akun pegawai tidak ditemukan.", 404);
      if (action === "permanent-delete-employee-peer") {
        await permanentlyDeleteLocalEmployee(admin, "inventory", account as Account);
        return response({ status: "deleted", id });
      }
      if (action === "compensate-archive-employee") {
        await compensateLocalArchive(admin, operation, "inventory");
        return response({ status: "compensated", id, operation_id: operation });
      }
      await startArchiveOperation(admin, operation, account as Account);
      await archiveLocalEmployee(admin, operation, "inventory", account as Account);
      return response({ status: "archived", id, operation_id: operation });
    }

    if (action === "archive-employee") {
      if (!await requireOwner(req, anon)) return fail("Owner authorization required", 401);
      const id = text(body.id, 36);
      if (!id || !UUID_RE.test(id)) return fail("Invalid account ID");
      const operation = text(body.operation_id, 36) ?? crypto.randomUUID();
      if (!ARCHIVE_OPERATION_RE.test(operation)) return fail("Invalid archive operation", 400);
      if (project !== "payroll") return fail("Arsip harus dimulai dari Payroll agar satu operation_id dipakai kedua project.", 409);
      const { data: account, error: accountError } = await readAccount(admin, id);
      if (accountError || !account) return fail("Akun pegawai tidak ditemukan.", 404);
      if (account.role !== "employee") return fail("Hanya akun pegawai yang dapat dinonaktifkan.", 400);
      try {
        const shouldRun = await startArchiveOperation(admin, operation, account as Account, (await requireOwner(req, anon))?.id ?? null);
        if (!shouldRun) return response({ status: "archived", id, operation_id: operation, idempotent: true, transactions_deleted: 0 });
        await archiveLocalEmployee(admin, operation, "payroll", account as Account);
        await archivePeer(operation, id);
        await markArchive(admin, operation, "committed");
        return response({ status: "archived", id, operation_id: operation, transactions_deleted: 0 });
      } catch (error) {
        try {
          await markArchive(admin, operation, "compensating", error instanceof Error ? error.message : "archive failed");
          await compensateLocalArchive(admin, operation, "payroll");
          try { await archivePeer(operation, id, true); } catch { /* recovery ledger remains actionable */ }
          await markArchive(admin, operation, "failed", error instanceof Error ? error.message : "archive failed");
        } catch {
          await markArchive(admin, operation, "needs_recovery", "Automatic compensation failed");
        }
        return fail("Arsip gagal dan dikompensasi bila memungkinkan. Periksa ledger recovery sebelum mencoba ulang.", 503);
      }
    }

    if (action === "permanent-delete-employee") {
      if (!await requireOwner(req, anon)) return fail("Owner authorization required", 401);
      const id = text(body.id, 36);
      if (!id || !UUID_RE.test(id)) return fail("Invalid account ID");
      const { data: account, error: accountError } = await readAccount(admin, id);
      if (accountError || !account) return fail("Akun pegawai tidak ditemukan.", 404);
      if (account.role !== "employee") return fail("Hanya akun pegawai yang dapat dihapus.", 400);
      try {
        if (project === "payroll") {
          const [{ data: loans, error: loansError }, { data: payments, error: paymentsError }] = await Promise.all([
            admin.from("payroll_pinjaman").select("data").eq("data->>nama", account.name).limit(5000),
            admin.from("payroll_bayar").select("data").eq("data->>nama", account.name).limit(5000),
          ]);
          if (loansError || paymentsError) throw new Error("Tidak dapat memeriksa kewajiban pinjaman pegawai.");
          const totalLoans = (loans ?? []).reduce((sum, row) => sum + Number((row.data as Json)?.nominal || 0), 0);
          const totalPayments = (payments ?? []).reduce((sum, row) => sum + Number((row.data as Json)?.bayar || 0), 0);
          if (Math.max(0, totalLoans - totalPayments) > 0) {
            throw new Error("Pegawai masih memiliki kewajiban pembayaran pinjaman; gunakan Nonaktifkan.");
          }
        }
        return response(await permanentlyDeleteLocalEmployee(admin, project as "payroll" | "inventory", account as Account));
      } catch (error) {
        return fail(error instanceof Error ? error.message : "Penghapusan permanen gagal.", 409);
      }
    }

    if (action === "reset-business-data") {
      if (!await requireOwner(req, anon)) return fail("Owner authorization required", 401);
      if (body.confirmation !== "RESET SEMUA DATA RADJA") {
        return fail("Reset confirmation phrase did not match.", 400);
      }

      const nonOwnerEmails = new Set<string>();
      let accountOffset = 0;
      while (true) {
        const { data: accounts, error: accountError } = await admin
          .from(TABLE)
          .select("auth_email")
          .neq("role", "owner")
          .order("id", { ascending: true })
          .range(accountOffset, accountOffset + 999);
        if (accountError) return fail("Could not inspect non-owner accounts before reset.", 500);
        for (const account of accounts ?? []) {
          if (account.auth_email) nonOwnerEmails.add(account.auth_email);
        }
        if (!accounts || accounts.length < 1000) break;
        accountOffset += 1000;
      }

      const nonOwnerUserIds: string[] = [];
      if (nonOwnerEmails.size) {
        let page = 1;
        while (true) {
          const { data: users, error: usersError } = await admin.auth.admin.listUsers({
            page,
            perPage: 1000,
          });
          if (usersError) return fail("Could not inspect Auth users before reset.", 500);
          const matchingUsers = (users?.users ?? []).filter((user) => nonOwnerEmails.has(user.email ?? ""));
          nonOwnerUserIds.push(...matchingUsers.map((user) => user.id));
          if (!users?.users || users.users.length < 1000) break;
          page += 1;
        }
      }

      for (const userId of nonOwnerUserIds) {
        const { error } = await admin.auth.admin.deleteUser(userId);
        if (error) return fail("Could not revoke a non-owner account before reset.", 500);
      }

      const { data, error } = await admin.rpc("radja_reset_business_data");
      if (error) {
        return fail(
          "Business data reset failed; non-owner credentials may already have been deleted. Check account access before retrying.",
          500,
        );
      }
      return response({ status: "reset", project, result: data });
    }

    if (action === "create-employee") {
      const owner = await requireOwner(req, anon);
      if (!owner) return fail("Owner authorization required", 401);
      const accountId = text(body.account_id, 36) ?? crypto.randomUUID();
      const nameValue = text(body.name, 120);
      const bagian = text(body.bagian, 120);
      const kelompok = text(body.kelompok_form, 120);
      const pin = body.password;
      const name = nameValue ? normalizeName(nameValue) : null;
      if (!UUID_RE.test(accountId) || !name || !bagian || !kelompok || !validRegistrationPin(pin)) {
        return fail("Nama, bagian, kelompok form, dan PIN tepat 6 digit wajib diisi.");
      }
      const lookupHash = await pinLookupHash(pin);
      if (!await rateLimit(admin, "register", req.headers.get("x-forwarded-for") ?? "owner")) {
        return fail("Too many account creation attempts. Try again later.", 429);
      }
      const { data: sameName, error: nameError } = await admin
        .from(TABLE)
        .select("id,name,status")
        .ilike("name", name)
        .limit(2);
      if (nameError) return fail("Could not check existing employee name", 500);
      const sameAccountRetry = (sameName ?? []).length === 1 && sameName[0].id === accountId;
      if ((sameName ?? []).length && !sameAccountRetry) return fail("Nama pegawai sudah memiliki akun. Gunakan akun yang sudah ada.", 409);

      if (project === "payroll") {
        const { data: legacyRows, error: legacyError } = await admin
          .from("payroll_master")
          .select("id,data")
          .eq("data->>type", "pegawai")
          .ilike("data->>nama", name)
          .limit(2);
        if (legacyError) return fail("Could not inspect legacy payroll employee", 500);
        if ((legacyRows ?? []).length > 1) {
          return fail("Ditemukan lebih dari satu master Payroll dengan nama ini. Rekonsiliasi manual diperlukan; tidak ada akun yang dibuat.", 409);
        }
        let account: Account;
        try {
          account = await createOrActivateEmployee(admin, accountId, name, bagian, kelompok, pin, lookupHash);
          await syncPayrollEmployeeMaster(admin, account);
        } catch (error) {
          const message = error instanceof Error ? error.message : "Pembuatan akun Payroll gagal; periksa status sebelum mencoba ulang.";
          return fail(message, message === DUPLICATE_PIN_MESSAGE ? 409 : 500);
        }
        return response({ ok: true, project, account_id: account.id, employee_id: account.employee_id, status: account.status });
      }

      try {
        const account = await createOrActivateEmployee(admin, accountId, name, bagian, kelompok, pin, lookupHash);
        return response({ ok: true, project, account_id: account.id, employee_id: account.employee_id, status: account.status });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Pembuatan akun Inventory gagal; akun Payroll mungkin sudah dibuat dan perlu recovery.";
        return fail(message, message === DUPLICATE_PIN_MESSAGE ? 409 : 500);
      }
    }

    if (action === "login") {
      const pin = body.password;
      if (!validPin(pin)) return fail("Invalid PIN", 401);
      if (!await rateLimit(admin, "login", req.headers.get("x-forwarded-for") ?? "unknown")) return fail("Too many attempts. Try again later.", 429);
      const lookupHash = await pinLookupHash(pin);
      let matches: Array<Record<string, unknown>> | null = null;
      let error: { message?: string } | null = null;
      if (lookupHash) {
        const fast = await admin.rpc("radja_access_account_by_lookup_hash", {
          p_pin: pin,
          p_lookup_hash: lookupHash,
        });
        if (!fast.error) matches = fast.data;
      }
      if (!matches?.length) {
        const legacy = await admin.rpc("radja_access_account_by_pin", { p_pin: pin });
        matches = legacy.data;
        error = legacy.error;
      }
      if (error) {
        console.error("radja-access login account lookup failed", error instanceof Error ? error.name : "unknown error");
        return fail("Authentication service temporarily unavailable", 503);
      }
      if (!Array.isArray(matches)) return fail("Authentication service temporarily unavailable", 503);
      if (matches.length === 0) return fail("Invalid PIN or account", 401);
      if (matches.length !== 1) {
        console.error("radja-access login returned an unexpected account count");
        return fail("Authentication service temporarily unavailable", 503);
      }
      const account = matches[0] as unknown as Account;
      if (account.status === "pending") return response({ ok: false, status: "pending", message: "akun sedang diproses Admin" }, 403);
      if (account.status !== "active") return fail("Invalid PIN or account", 401);
      if (account.role === "buyer" && project !== "inventory") return fail("Invalid PIN or account", 401);
      const credentials = { email: account.auth_email, password: pin };
      let { data: session, error: signInError } = await anon.auth.signInWithPassword(credentials);
      // PIN registry di atas sudah memastikan PIN valid. Login normal melewati
      // operasi admin; repair hanya berjalan jika password atau metadata Auth drift.
      const sessionEmailMismatch = !signInError && Boolean(session.session) &&
        session.user?.email !== account.auth_email;
      if (sessionEmailMismatch) {
        console.error("radja-access login Auth identity did not match registry");
        return fail("Authentication service temporarily unavailable", 503);
      }
      const metadataSyncNeeded = !signInError && Boolean(session.session) &&
        !authMetadataMatches(session.user, account as Account);
      let repairedAuthUser = false;
      if ((signInError && isInvalidAuthCredentials(signInError)) || metadataSyncNeeded) {
        repairedAuthUser = true;
        try {
          if (metadataSyncNeeded && session.user?.id) {
            await syncAuthUserById(admin, session.user.id, account as Account, pin);
          } else {
            await ensureAuthUser(admin, account as Account, pin);
          }
        } catch (error) {
          console.error("radja-access login auth repair failed", error instanceof Error ? error.name : "unknown error");
          return fail("Authentication service temporarily unavailable", 503);
        }
        ({ data: session, error: signInError } = await anon.auth.signInWithPassword(credentials));
      }
      if (signInError || !session.session) {
        if (!signInError || !isInvalidAuthCredentials(signInError) || repairedAuthUser) {
          console.error("radja-access login auth provider failed", signInError instanceof Error ? signInError.name : "missing session");
          return fail("Authentication service temporarily unavailable", 503);
        }
        return fail("Invalid PIN or account", 401);
      }
      if (session.user?.email !== account.auth_email || !authMetadataMatches(session.user, account as Account)) {
        console.error("radja-access login Auth identity or metadata did not synchronize");
        return fail("Authentication service temporarily unavailable", 503);
      }
      if (lookupHash) {
        const { error: backfillError } = await admin
          .from(TABLE)
          .update({ pin_lookup_hash: lookupHash })
          .eq("id", account.id)
          .is("pin_lookup_hash", null);
        if (backfillError) console.error("radja-access PIN lookup backfill failed", backfillError.name ?? "DatabaseError");
      }
      return response({ ok: true, project, role: account.role, session: { access_token: session.session.access_token, refresh_token: session.session.refresh_token }, account: { id: account.id, name: account.name, bagian: account.bagian, kelompok_form: account.kelompok_form } });
    }

    if (action === "register") {
      const id = text(body.account_id, 36) ?? crypto.randomUUID();
      const rawName = text(body.name, 120);
      const name = rawName ? normalizeName(rawName) : null;
      let bagian = text(body.bagian, 120);
      const kelompok = text(body.kelompok_form, 120);
      const pin = body.password;
      if (!UUID_RE.test(id) || !name || !bagian || !kelompok || !validRegistrationPin(pin)) return fail("PIN pegawai harus terdiri dari tepat 6 digit angka.");
      const lookupHash = await pinLookupHash(pin);
      if (!await rateLimit(admin, "register", req.headers.get("x-forwarded-for") ?? "unknown")) return fail("Too many registration attempts. Try again later.", 429);
      const authEmail = `${id}@access.radja.invalid`;
      let samePinRows: Array<Record<string, unknown>> | null = null;
      let pinError: { message?: string } | null = null;
      if (lookupHash) {
        const fast = await admin.rpc("radja_access_account_by_lookup_hash", { p_pin: pin, p_lookup_hash: lookupHash });
        if (!fast.error) samePinRows = fast.data;
      }
      if (!samePinRows?.length) {
        const legacy = await admin.rpc("radja_access_account_by_pin", { p_pin: pin });
        samePinRows = legacy.data;
        pinError = legacy.error;
      }
      if (pinError) return fail("Pendaftaran belum bisa diperiksa. Coba lagi nanti.", 500);
      const matches = Array.isArray(samePinRows) ? samePinRows : [];
      const samePin = matches[0] as { role?: string; name?: string; bagian?: string | null; kelompok_form?: string | null; status?: string; id?: string } | undefined;
      if (matches.length) {
        if (matches.length === 1 && samePin?.role === "employee" && samePin.name === name && samePin.bagian === bagian && samePin.kelompok_form === kelompok && samePin.status === "pending") {
          return response({ ok: true, project, account_id: samePin.id, status: samePin.status, message: "Registration is awaiting approval." }, 202);
        }
        return fail(DUPLICATE_PIN_MESSAGE, 409);
      }
      if (project === "payroll") {
        let sections: string[];
        try {
          sections = await readPayrollSections(admin);
        } catch {
          return fail("Could not validate section against Payroll master", 500);
        }
        const requestedSection = bagian;
        if (!requestedSection) return fail("Bagian harus dipilih dari master Payroll.", 400);
        const selectedSection = sections.find(
          (section) =>
            section.toLocaleLowerCase("id") === requestedSection.toLocaleLowerCase("id"),
        );
        if (!selectedSection) return fail("Bagian harus dipilih dari master Payroll.", 400);
        bagian = selectedSection;
      }
      const { data: registered, error } = await admin.rpc("radja_access_register_employee", {
        p_id: id,
        p_name: name,
        p_bagian: bagian,
        p_kelompok_form: kelompok,
        p_auth_email: authEmail,
        p_pin: pin,
        ...(lookupHash ? { p_pin_lookup_hash: lookupHash } : {}),
      });
      if (error || !Array.isArray(registered) || !registered[0]) {
        const dbMessage = `${error?.message ?? ""} ${error?.details ?? ""}`;
        if (dbMessage.includes("PIN_ALREADY_EXISTS")) return fail(DUPLICATE_PIN_MESSAGE, 409);
        return fail("PIN atau ID pendaftaran sudah terdaftar.", 409);
      }
      const status = registered[0].status;
      return response({ ok: true, project, account_id: registered[0].id, status, message: status === "pending" ? "Registration is awaiting approval." : "Registration already exists." }, status === "pending" ? 202 : 200);
    }

    if (action === "maintenance") {
      if (project !== "inventory") return fail("Maintenance is available from Inventory only", 404);
      if (!await requireOwner(req, anon)) return fail("Owner authorization required", 401);
      const operation = text(body.operation, 40);
      const rpcName = operation === "sync-sequences"
        ? "fix_id_sequences"
        : operation === "reset-linked-claims"
          ? "rp_reset_linked_claims"
          : null;
      if (!rpcName) return fail("Invalid maintenance operation", 400);
      const { data, error } = await admin.rpc(rpcName);
      if (error) {
        console.error("maintenance operation failed", error.name ?? "DatabaseError");
        return fail("Maintenance operation failed", 500);
      }
      return response({ ok: true, operation, deleted: operation === "reset-linked-claims" ? data : undefined });
    }

    if (["list-employees", "edit-employee", "approve-employee", "reset-employee-pin"].includes(action)) {
      if (!await requireOwner(req, anon)) return fail("Owner authorization required", 401);
      if (action === "list-employees") {
        const { data, error } = await admin.from(TABLE).select("id,name,bagian,kelompok_form,role,status,employee_id,created_at,updated_at").order("created_at", { ascending: false }).limit(500);
        if (error) return fail("Could not load employees", 500);
        return response({ employees: data ?? [] });
      }
      const id = text(body.id, 36);
      if (!id || !UUID_RE.test(id)) return fail("Invalid account ID");
      if (action === "reset-employee-pin") {
        const pin = body.pin;
        if (typeof pin !== "string" || !/^\d{6}$/.test(pin)) return fail("PIN harus tepat 6 digit angka.");
        const { data: account, error: getError } = await readAccount(admin, id);
        if (getError) return fail("Could not load employee account", 500);
        if (!account) return fail("Akun pegawai tidak ditemukan.", 404);
        if (account.role !== "employee") return fail("Hanya akun pegawai yang dapat direset PIN-nya.", 400);
        const lookupHash = await pinLookupHash(pin);
        const resetPayload = {
          p_id: id,
          p_pin: pin,
          ...(lookupHash ? { p_pin_lookup_hash: lookupHash } : {}),
        };
        const { data: status, error: resetError } = await admin.rpc("radja_access_reset_employee_pin", resetPayload);
        if (resetError) return fail("Could not reset employee PIN", 500);
        if (status === "duplicate") return fail(DUPLICATE_PIN_MESSAGE, 409);
        if (status === "not_found") return fail("Akun pegawai tidak ditemukan.", 404);
        if (status === "invalid") return fail("PIN harus tepat 6 digit angka.", 400);
        if (status !== "updated") return fail("Could not reset employee PIN", 500);
        try {
          await ensureAuthUser(admin, account as Account, pin);
        } catch {
          return fail("PIN registry telah diperbarui, tetapi sinkronisasi Auth gagal. Jangan berikan PIN ini; pilih PIN baru lalu ulangi reset.", 500);
        }
        return response({ status: "updated", id });
      }
      if (action === "approve-employee") {
        const { data: row, error: getError } = await readAccount(admin, id);
        if (getError || !row) return fail("Account not found", 404);
        if (row.role !== "employee") return fail("Only employee accounts can be approved", 400);
        if (row.status === "rejected") return fail("Akun yang sudah dinonaktifkan tidak dapat disetujui kembali.", 409);
        if (project === "payroll") await syncPayrollEmployeeMaster(admin, row as Account);
        if (row.status === "active") return response({ status: "active", id, message: "Account is already approved." });
        const { data, error } = await admin.from(TABLE).update({ status: "active", updated_at: new Date().toISOString() }).eq("id", id).eq("status", "pending").select("id,status").maybeSingle();
        if (error) return fail("Could not approve account", 500);
        return response({ status: data?.status ?? "active", id, message: "Account approved." });
      }
      const updates: Record<string, unknown> = {};
      if (body.name !== undefined) { const v = text(body.name, 120); if (!v) return fail("Invalid name"); updates.name = normalizeName(v); }
      if (body.bagian !== undefined) { const v = optionalText(body.bagian, 120); if (v === undefined) return fail("Invalid bagian"); updates.bagian = v; }
      if (body.kelompok_form !== undefined) { const v = optionalText(body.kelompok_form, 120); if (v === undefined) return fail("Invalid kelompok_form"); updates.kelompok_form = v; }
      if (body.role !== undefined || body.status !== undefined || body.employee_id !== undefined) return fail("Role, status, and employee identity cannot be edited through this action", 400);
      if (Object.keys(updates).length === 0) return fail("No editable fields supplied");
      updates.updated_at = new Date().toISOString();
      const { data, error } = await admin.from(TABLE).update(updates).eq("id", id).eq("role", "employee").select("id,name,bagian,kelompok_form,role,status,employee_id,updated_at").maybeSingle();
      if (error) return fail("Could not update account", 500);
      if (!data) return fail("Account not found", 404);
      if (project === "payroll" && data.status === "active") await syncPayrollEmployeeMaster(admin, data as Account);
      return response({ account: data });
    }
    return fail("Unknown action");
  } catch (error) {
    // Never log request bodies, credentials, or exception messages that could contain credentials.
    console.error("radja-access request failed", error instanceof Error ? error.name : "unknown error");
    return fail("Access service temporarily unavailable", 500);
  }
});
