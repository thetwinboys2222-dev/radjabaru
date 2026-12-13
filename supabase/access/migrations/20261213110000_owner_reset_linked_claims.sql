-- Allow full Inventory reset to clear private production claims without exposing
-- direct table access. Apply only to the Inventory project using a trusted SQL role.
create or replace function public.rp_reset_linked_claims()
returns bigint
language plpgsql
volatile
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_deleted bigint;
begin
  if public.rls_app_role() is distinct from 'owner' then
    raise exception 'OWNER_REQUIRED';
  end if;

  delete from public.produksi_batch_linked_claim where request_id is not null;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.rp_reset_linked_claims() from public, anon, authenticated;
grant execute on function public.rp_reset_linked_claims() to authenticated;
