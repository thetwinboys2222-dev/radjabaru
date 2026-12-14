-- Audit maintenance RPC attempts without exposing audit data through the API.
-- This migration does not create, update, delete, or reset business rows.
--
-- Rollback plan (run as a trusted migration, after validating no audit retention
-- dependency exists):
--   CREATE OR REPLACE FUNCTION public.fix_id_sequences() ... restore the
--   pre-migration Owner guard and PERFORM public.radja_internal_fix_id_sequences();
--   CREATE OR REPLACE FUNCTION public.rp_reset_linked_claims() ... restore the
--   pre-migration Owner guard and delete body;
--   DROP TABLE public.radja_maintenance_audit_log;
-- The exact pre-migration function bodies are preserved in git history and in
-- the preceding production migration/access schema files.

create table if not exists public.radja_maintenance_audit_log (
  id bigint generated always as identity primary key,
  operation text not null check (operation in ('fix_id_sequences', 'rp_reset_linked_claims')),
  actor_id uuid,
  actor_role text,
  outcome text not null check (outcome = 'allowed'),
  detail text,
  created_at timestamptz not null default clock_timestamp()
);

alter table public.radja_maintenance_audit_log enable row level security;
revoke all on public.radja_maintenance_audit_log from public, anon, authenticated;
grant select, insert on public.radja_maintenance_audit_log to service_role;

create index if not exists radja_maintenance_audit_log_created_at_idx
  on public.radja_maintenance_audit_log (created_at desc);

create or replace function public.fix_id_sequences()
returns void
language plpgsql
volatile
security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  v_role text := public.rls_app_role();
begin
  if v_role is distinct from 'owner' then
    raise exception 'OWNER_REQUIRED';
  end if;

  perform public.radja_internal_fix_id_sequences();

  insert into public.radja_maintenance_audit_log (operation, actor_id, actor_role, outcome)
  values ('fix_id_sequences', public.rls_access_account_id(), v_role, 'allowed');
end;
$function$;

create or replace function public.rp_reset_linked_claims()
returns bigint
language plpgsql
volatile
security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  v_deleted bigint;
  v_role text := public.rls_app_role();
begin
  if v_role is distinct from 'owner' then
    raise exception 'OWNER_REQUIRED';
  end if;

  delete from public.produksi_batch_linked_claim where request_id is not null;
  get diagnostics v_deleted = row_count;

  insert into public.radja_maintenance_audit_log (operation, actor_id, actor_role, outcome, detail)
  values ('rp_reset_linked_claims', public.rls_access_account_id(), v_role, 'allowed', 'deleted_rows=' || v_deleted);
  return v_deleted;
end;
$function$;

revoke all on function public.fix_id_sequences() from public, anon;
revoke all on function public.rp_reset_linked_claims() from public, anon;
grant execute on function public.fix_id_sequences() to authenticated;
grant execute on function public.rp_reset_linked_claims() to authenticated;

-- Verification queries are intentionally read-only and are not part of this migration:
--   select proname, prosecdef, proconfig from pg_proc ...;
--   select * from information_schema.role_routine_grants ...;
