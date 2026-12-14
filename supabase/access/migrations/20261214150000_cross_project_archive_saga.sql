-- RADJA cross-project employee archive saga.
-- Apply to BOTH Inventory and Payroll projects before deploying the matching Edge Function.
-- Business history is never deleted; snapshots are retained for compensation/audit.

create table if not exists public.radja_archive_operations (
  operation_id uuid primary key,
  account_id uuid not null,
  initiated_by uuid,
  status text not null check (status in ('pending', 'committed', 'compensating', 'failed', 'needs_recovery')),
  last_error text,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  committed_at timestamptz
);

create unique index if not exists radja_archive_operations_open_account_idx
  on public.radja_archive_operations(account_id)
  where status in ('pending', 'compensating', 'needs_recovery');

create table if not exists public.radja_archive_snapshots (
  operation_id uuid not null references public.radja_archive_operations(operation_id) on delete cascade,
  project text not null check (project in ('payroll', 'inventory')),
  account_row jsonb not null,
  payroll_master_rows jsonb not null default '[]'::jsonb,
  auth_user_id uuid,
  auth_banned_until text,
  created_at timestamptz not null default clock_timestamp(),
  primary key (operation_id, project)
);

alter table public.radja_archive_operations enable row level security;
alter table public.radja_archive_snapshots enable row level security;
revoke all on public.radja_archive_operations, public.radja_archive_snapshots from public, anon, authenticated;
grant all on public.radja_archive_operations, public.radja_archive_snapshots to service_role;

create index if not exists radja_archive_operations_updated_at_idx
  on public.radja_archive_operations(updated_at desc);

comment on table public.radja_archive_operations is
  'Durable cross-project archive saga ledger; service-role only.';
comment on table public.radja_archive_snapshots is
  'Compensation snapshots for cross-project employee archive; service-role only.';
