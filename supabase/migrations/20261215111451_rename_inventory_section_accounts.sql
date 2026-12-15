-- Keep employee account profiles in Inventory aligned with Payroll section renames.
-- This is a separate transaction because the applications use separate Supabase projects.
create or replace function public.rename_inventory_section_accounts(
  p_old_name text,
  p_new_name text
) returns integer
language plpgsql
volatile
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_old text := upper(btrim(coalesce(p_old_name, '')));
  v_new text := upper(btrim(coalesce(p_new_name, '')));
  v_updated integer := 0;
begin
  if public.rls_app_role() is distinct from 'owner' then
    raise exception using errcode = '42501', message = 'OWNER_REQUIRED';
  end if;
  if v_old = '' or v_new = '' or char_length(v_old) > 120 or char_length(v_new) > 120
     or v_new like '%<%' or v_new like '%>%' or v_new like '%&%' or v_new like '%`%'
     or strpos(v_new, chr(92)) > 0 then
    raise exception using errcode = '22023', message = 'INVALID_SECTION_NAME';
  end if;
  if v_old = v_new then
    raise exception using errcode = '22023', message = 'SECTION_NAME_UNCHANGED';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('inventory-section-account-rename', 0));

  if exists (
    select 1
      from public.app_access_accounts
     where role = 'employee'
       and upper(btrim(coalesce(bagian, ''))) = v_new
       and upper(btrim(coalesce(bagian, ''))) <> v_old
  ) then
    raise exception using errcode = '23505', message = 'SECTION_NAME_ALREADY_EXISTS';
  end if;

  update public.app_access_accounts
     set bagian = v_new,
         updated_at = now()
   where role = 'employee'
     and upper(btrim(coalesce(bagian, ''))) = v_old;
  get diagnostics v_updated = row_count;
  return v_updated;
end;
$$;

revoke all on function public.rename_inventory_section_accounts(text, text) from public, anon;
grant execute on function public.rename_inventory_section_accounts(text, text) to authenticated;
