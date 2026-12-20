-- Inventory / Pesanan access hardening. Apply after supabase/access/schema.sql.
-- Fail closed if the trusted access-account registry has not been installed.
-- Identity contract: app_metadata.role and app_metadata.access_account_id are server-issued;
-- employee_id is retained as a compatibility check, never sourced from user_metadata.
begin;

do $$ begin
  if to_regclass('public.app_access_accounts') is null then
    raise exception 'Install supabase/access/schema.sql before rls_inventory.sql';
  end if;
end $$;

-- All authorization resolves against the active server-side account, not JWT claims alone.
create or replace function public.rls_app_role()
returns text language plpgsql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare v_id uuid; v_role text; v_status text;
begin
  if coalesce(auth.jwt()->'app_metadata'->>'access_account_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then return null; end if;
  v_id := (auth.jwt()->'app_metadata'->>'access_account_id')::uuid;
  select a.role,a.status into v_role,v_status from public.app_access_accounts a where a.id=v_id;
  if not found or v_status <> 'active' or v_role not in ('owner','buyer','employee')
     or auth.jwt()->'app_metadata'->>'role' is distinct from v_role then return null; end if;
  if v_role='employee' and (auth.jwt()->'app_metadata'->>'employee_id' is distinct from (select employee_id from public.app_access_accounts where id=v_id)) then return null; end if;
  return v_role;
end $$;

create or replace function public.rls_access_account_id()
returns uuid language plpgsql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare v_id uuid;
begin
  if public.rls_app_role() is null then return null; end if;
  v_id := (auth.jwt()->'app_metadata'->>'access_account_id')::uuid;
  return v_id;
end $$;

create or replace function public.rls_employee_id()
returns uuid language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$ select case when public.rls_app_role()='employee' then public.rls_access_account_id() else null end $$;

-- Exposes only safe profile attributes; never returns app_access_accounts or pin_hash.
create or replace function public.rls_employee_profile()
returns jsonb language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select jsonb_build_object('id',a.id,'name',a.name,'bagian',a.bagian,'kelompok_form',a.kelompok_form,'employee_id',a.employee_id)
  from public.app_access_accounts a
  where public.rls_app_role()='employee' and a.id=public.rls_access_account_id() and a.role='employee' and a.status='active'
  limit 1
$$;

revoke all on function public.rls_app_role() from public, anon;
revoke all on function public.rls_access_account_id() from public, anon;
revoke all on function public.rls_employee_id() from public, anon;
revoke all on function public.rls_employee_profile() from public, anon;
grant execute on function public.rls_app_role() to authenticated;
grant execute on function public.rls_access_account_id() to authenticated;
grant execute on function public.rls_employee_id() to authenticated;
grant execute on function public.rls_employee_profile() to authenticated;

-- Drop every policy on all affected extant tables, including unknown permissive legacy policies.
do $$
declare p record; t text;
begin
  foreach t in array array['app_access_accounts','pengaturan','vendor','brand','model','warn','warna','ukuran','riwayat_input','riwayat_input_item','produksi_batch','produksi_batch_item','produksi_jahit_log','produksi_batch_linked_claim','produksi_orders','transaksi','transaksi_item','pelunasan','bayar_sebagian','beban_operasional','pesanan_produk_meta','pesanan_brand_meta','radja_realtime_marker'] loop
    if to_regclass('public.'||t) is not null then
      for p in select policyname from pg_policies where schemaname='public' and tablename=t loop
        execute format('drop policy %I on public.%I',p.policyname,t);
      end loop;
    end if;
  end loop;
end $$;

-- Ownership markers. NULL legacy records remain owner-only; defaults are server-derived.
alter table public.riwayat_input add column if not exists actor_id uuid;
alter table public.riwayat_input alter column actor_id set default public.rls_access_account_id();
alter table public.riwayat_input_item add column if not exists actor_id uuid;
alter table public.riwayat_input_item alter column actor_id set default public.rls_access_account_id();
alter table public.produksi_batch add column if not exists created_by uuid;
alter table public.produksi_batch alter column created_by set default public.rls_access_account_id();
alter table public.produksi_batch_item add column if not exists actor_id uuid;
alter table public.produksi_batch_item alter column actor_id set default public.rls_access_account_id();
alter table public.produksi_batch_item add column if not exists packing_actor_id uuid;
alter table public.produksi_batch_item add column if not exists packing_locked_at timestamptz;
alter table public.produksi_jahit_log add column if not exists actor_id uuid;
alter table public.produksi_jahit_log alter column actor_id set default public.rls_access_account_id();
alter table public.produksi_batch_linked_claim add column if not exists actor_id uuid;
alter table public.produksi_batch_linked_claim alter column actor_id set default public.rls_access_account_id();

-- Replace caller-supplied ownership IDs with the trusted active account on INSERT.
create or replace function public.rls_stamp_inventory_actor()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
  if public.rls_app_role()='owner' then
    if tg_table_name='produksi_batch' then new.created_by:=public.rls_access_account_id(); else new.actor_id:=public.rls_access_account_id(); end if;
  elsif public.rls_app_role()='employee' then
    if tg_table_name='produksi_batch' then new.created_by:=public.rls_access_account_id(); else new.actor_id:=public.rls_access_account_id(); end if;
  end if;
  return new;
end $$;
revoke all on function public.rls_stamp_inventory_actor() from public,anon,authenticated;

do $$ declare t text; c text; begin
  foreach t in array array['riwayat_input','riwayat_input_item','produksi_batch','produksi_batch_item','produksi_jahit_log','produksi_batch_linked_claim'] loop
    c:=case when t='produksi_batch' then 'created_by' else 'actor_id' end;
    execute format('drop trigger if exists trg_rls_stamp_actor on public.%I',t);
    execute format('create trigger trg_rls_stamp_actor before insert on public.%I for each row execute function public.rls_stamp_inventory_actor()',t);
  end loop;
end $$;

-- Trusted stage predicates. Cutting, Jahit, and Packing authorizations are exclusive.
create or replace function public.rls_employee_stage(p_stage text)
returns boolean language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
  select public.rls_app_role()='employee' and case upper(p_stage)
    when 'CUTTING' then lower(coalesce(public.rls_employee_profile()->>'kelompok_form',''))='cutting'
    when 'JAHIT' then lower(coalesce(public.rls_employee_profile()->>'kelompok_form',''))='primary' and position('jahit' in lower(coalesce(public.rls_employee_profile()->>'bagian','')))>0
    when 'PACKING' then lower(coalesce(public.rls_employee_profile()->>'kelompok_form',''))='packing' and lower(coalesce(public.rls_employee_profile()->>'bagian',''))='packing'
    when 'LINKED' then lower(coalesce(public.rls_employee_profile()->>'kelompok_form','')) in ('primary','secondary')
    else false end
$$;
revoke all on function public.rls_employee_stage(text) from public,anon;
grant execute on function public.rls_employee_stage(text) to authenticated;

-- Guard updates by comparing every field outside the authorized stage's field set.
create or replace function public.rls_guard_batch_write()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare v_cut boolean:=public.rls_employee_stage('CUTTING'); v_jahit boolean:=public.rls_employee_stage('JAHIT'); v_pack boolean:=public.rls_employee_stage('PACKING');
begin
  if public.rls_app_role()='owner' then return new; end if;
  if public.rls_app_role()<>'employee' then raise exception 'FORBIDDEN'; end if;
  if tg_op='INSERT' then
    if not v_cut then raise exception 'CUTTING_STAGE_REQUIRED'; end if;
    new.created_by:=public.rls_access_account_id(); return new;
  end if;
  if v_cut then
    if old.created_by is distinct from public.rls_access_account_id() then raise exception 'NOT_BATCH_CREATOR'; end if;
    if (to_jsonb(new)-array['cutting_total','catatan','updated_at','created_by']) is distinct from (to_jsonb(old)-array['cutting_total','catatan','updated_at','created_by']) then raise exception 'CUTTING_FIELDS_ONLY'; end if;
    new.created_by:=old.created_by; return new;
  elsif v_jahit then
    if (to_jsonb(new)-array['status','jahit_baik','jahit_retur','updated_at']) is distinct from (to_jsonb(old)-array['status','jahit_baik','jahit_retur','updated_at']) then raise exception 'JAHIT_FIELDS_ONLY'; end if;
    if new.status not in ('jahit','cutting') or new.jahit_baik+new.jahit_retur>new.cutting_total then raise exception 'INVALID_JAHIT_TOTAL'; end if;
    return new;
  elsif v_pack then
    if (to_jsonb(new)-array['status','packing_total','updated_at']) is distinct from (to_jsonb(old)-array['status','packing_total','updated_at']) then raise exception 'PACKING_FIELDS_ONLY'; end if;
    if new.status not in ('packing','jahit') or coalesce(new.packing_total,0)>new.cutting_total then raise exception 'INVALID_PACKING_TOTAL'; end if;
    return new;
  end if;
  raise exception 'STAGE_NOT_AUTHORIZED';
end $$;
revoke all on function public.rls_guard_batch_write() from public,anon,authenticated;
drop trigger if exists trg_rls_guard_batch_write on public.produksi_batch;
create trigger trg_rls_guard_batch_write before insert or update on public.produksi_batch for each row execute function public.rls_guard_batch_write();

create or replace function public.rls_guard_batch_item_write()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare v_creator uuid;
begin
  if public.rls_app_role()='owner' then return new; end if;
  if tg_op='INSERT' and public.rls_employee_stage('CUTTING') then
    select created_by into v_creator from public.produksi_batch where id=new.batch_id;
    if v_creator is distinct from public.rls_access_account_id() then raise exception 'NOT_BATCH_CREATOR'; end if;
    new.actor_id:=public.rls_access_account_id(); return new;
  elsif tg_op='UPDATE' and public.rls_employee_stage('PACKING') then
    if old.packing_locked_at is not null then raise exception 'PACKING_ITEM_LOCKED:%', old.ukuran; end if;
    if (to_jsonb(new)-array['qty_final','retur_packing','packing_actor_id','packing_locked_at','actor_id']) is distinct from (to_jsonb(old)-array['qty_final','retur_packing','packing_actor_id','packing_locked_at','actor_id']) then raise exception 'PACKING_FIELDS_ONLY'; end if;
    new.actor_id:=old.actor_id; return new;
  end if;
  raise exception 'STAGE_NOT_AUTHORIZED';
end $$;
revoke all on function public.rls_guard_batch_item_write() from public,anon,authenticated;
drop trigger if exists trg_rls_guard_batch_item_write on public.produksi_batch_item;
create trigger trg_rls_guard_batch_item_write before insert or update on public.produksi_batch_item for each row execute function public.rls_guard_batch_item_write();

create or replace function public.rls_guard_jahit_log()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
  if public.rls_app_role()='owner' then return new; end if;
  if tg_op='INSERT' and public.rls_employee_stage('JAHIT') then new.actor_id:=public.rls_access_account_id(); return new; end if;
  if tg_op='UPDATE' and public.rls_employee_stage('JAHIT') and old.actor_id=public.rls_access_account_id() then
    if (to_jsonb(new)-array['qty_baik','qty_retur','keterangan','actor_id']) is distinct from (to_jsonb(old)-array['qty_baik','qty_retur','keterangan','actor_id']) then raise exception 'JAHIT_FIELDS_ONLY'; end if;
    new.actor_id:=old.actor_id; return new;
  end if;
  raise exception 'STAGE_NOT_AUTHORIZED';
end $$;
revoke all on function public.rls_guard_jahit_log() from public,anon,authenticated;
drop trigger if exists trg_rls_guard_jahit_log on public.produksi_jahit_log;
create trigger trg_rls_guard_jahit_log before insert or update on public.produksi_jahit_log for each row execute function public.rls_guard_jahit_log();

create or replace function public.rls_guard_riwayat()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare v_actor uuid; v_mode text; v_parent_id bigint;
begin
 if public.rls_app_role()='owner' then
   if tg_op='DELETE' then return old; end if;
   return new;
 end if;
 if tg_table_name='riwayat_input' then
   if tg_op='INSERT' and ((public.rls_employee_stage('CUTTING') and new.mode='masuk') or (public.rls_employee_stage('PACKING') and new.mode='retur')) then new.actor_id:=public.rls_access_account_id(); return new; end if;
   if tg_op='UPDATE' and old.actor_id=public.rls_access_account_id() and new.mode is not distinct from old.mode and ((public.rls_employee_stage('CUTTING') and old.mode='masuk') or (public.rls_employee_stage('PACKING') and old.mode='retur')) then new.actor_id:=old.actor_id; return new; end if;
   if tg_op='DELETE' and old.actor_id=public.rls_access_account_id() and ((public.rls_employee_stage('CUTTING') and old.mode='masuk') or (public.rls_employee_stage('PACKING') and old.mode='retur')) then return old; end if;
 else
   v_parent_id:=case when tg_op='DELETE' then old.riwayat_input_id else new.riwayat_input_id end;
   select actor_id,mode into v_actor,v_mode from public.riwayat_input where id=v_parent_id;
   if tg_op='INSERT' and v_actor=public.rls_access_account_id() and ((public.rls_employee_stage('CUTTING') and v_mode='masuk') or (public.rls_employee_stage('PACKING') and v_mode='retur')) then new.actor_id:=public.rls_access_account_id(); return new; end if;
   if tg_op='UPDATE' and old.actor_id=public.rls_access_account_id() and v_actor=public.rls_access_account_id() and ((public.rls_employee_stage('CUTTING') and v_mode='masuk') or (public.rls_employee_stage('PACKING') and v_mode='retur')) then new.actor_id:=old.actor_id; return new; end if;
   if tg_op='DELETE' and old.actor_id=public.rls_access_account_id() and v_actor=public.rls_access_account_id() and ((public.rls_employee_stage('CUTTING') and v_mode='masuk') or (public.rls_employee_stage('PACKING') and v_mode='retur')) then return old; end if;
 end if;
 raise exception 'HISTORY_OWNER_OR_STAGE_REQUIRED';
end $$;
revoke all on function public.rls_guard_riwayat() from public,anon,authenticated;
drop trigger if exists trg_rls_guard_riwayat on public.riwayat_input;
create trigger trg_rls_guard_riwayat before insert or update or delete on public.riwayat_input for each row execute function public.rls_guard_riwayat();
drop trigger if exists trg_rls_guard_riwayat on public.riwayat_input_item;
create trigger trg_rls_guard_riwayat before insert or update or delete on public.riwayat_input_item for each row execute function public.rls_guard_riwayat();

-- Grants and RLS are both required; no role receives direct access to private claims.
alter table public.app_access_accounts enable row level security;
revoke all on public.app_access_accounts from public,anon,authenticated;
do $$ declare t text; begin
  foreach t in array array['pengaturan','vendor','brand','model','warn','warna','ukuran','riwayat_input','riwayat_input_item','produksi_batch','produksi_batch_item','produksi_jahit_log','produksi_batch_linked_claim','produksi_orders','transaksi','transaksi_item','pelunasan','bayar_sebagian','beban_operasional','pesanan_produk_meta','pesanan_brand_meta'] loop
    if to_regclass('public.'||t) is not null then
      execute format('alter table public.%I enable row level security',t);
      execute format('revoke all on public.%I from public,anon,authenticated',t);
      execute format('grant select,insert,update,delete on public.%I to authenticated',t);
      execute format('create policy rls_owner_all on public.%I for all to authenticated using (public.rls_app_role()=''owner'') with check (public.rls_app_role()=''owner'')',t);
    end if;
  end loop;
end $$;

-- Safe lookups only. Buyer cannot read model's harga_modal or maintenance/config tables.
do $$ declare t text; begin
  foreach t in array array['brand','warna','ukuran'] loop
    if to_regclass('public.'||t) is not null then
      execute format('create policy rls_employee_catalog_read on public.%I for select to authenticated using (public.rls_app_role()=''employee'')',t);
      if t = 'brand' and to_regclass('public.pesanan_brand_meta') is not null then
        execute 'create policy rls_buyer_catalog_read on public.brand for select to authenticated using (public.rls_app_role()=''buyer'' and exists (select 1 from public.pesanan_brand_meta pbm where pbm.brand_id=brand.id and pbm.aktif is true))';
      else
        execute format('create policy rls_buyer_catalog_read on public.%I for select to authenticated using (public.rls_app_role()=''buyer'')',t);
      end if;
    end if;
  end loop;
end $$;
-- The catalog is a restricted projection and now honors base-table RLS through
-- security_invoker. Buyer and employee read policies below preserve the intended access.
do $$ begin
  if to_regclass('public.pesanan_brand_meta') is not null then
    execute $view$create or replace view public.radja_model_catalog with (security_barrier=true, security_invoker=true) as
      select m.id,m.brand_id,m.brand_nama,m.nama,m.harga from public.model m where public.rls_app_role() in ('owner','employee') or (public.rls_app_role()='buyer' and exists(select 1 from public.pesanan_brand_meta pbm where pbm.brand_id=m.brand_id and pbm.aktif is true))$view$;
  else
    execute $view$create or replace view public.radja_model_catalog with (security_barrier=true, security_invoker=true) as
      select id,brand_id,brand_nama,nama,harga from public.model where public.rls_app_role() in ('owner','buyer','employee')$view$;
  end if;
end $$;
revoke all on public.radja_model_catalog from public,anon,authenticated;
grant select on public.radja_model_catalog to authenticated;
-- Keep the Owner policy as the single owner policy; add least-privilege catalog reads
-- for Employee and Buyer so the invoker view can enforce the same role boundaries.
drop policy if exists rls_model_owner_all on public.model;
create policy rls_model_catalog_employee_read on public.model for select to authenticated using (public.rls_app_role()='employee');
create policy rls_model_catalog_buyer_read on public.model for select to authenticated using (public.rls_app_role()='buyer' and exists (select 1 from public.pesanan_brand_meta pbm where pbm.brand_id=model.brand_id and pbm.aktif is true));
grant select on public.model to authenticated;
grant insert,update,delete on public.model to authenticated;

-- Public catalog projections use invoker security. Anonymous access is limited
-- to the explicitly public catalog columns and does not expose harga_modal.
revoke all on public.brand from anon;
revoke all on public.model from anon;
grant select (id,nama) on public.brand to anon;
grant select (id,brand_id,brand_nama,nama,harga) on public.model to anon;
drop policy if exists rls_public_brand_catalog_anon on public.brand;
create policy rls_public_brand_catalog_anon on public.brand
  for select to anon using (true);
drop policy if exists rls_public_model_catalog_anon on public.model;
create policy rls_public_model_catalog_anon on public.model
  for select to anon using (true);
do $$ begin
  if to_regclass('public.brand') is not null then
    execute $view$create or replace view public.radja_public_brand_catalog with (security_barrier=true, security_invoker=true) as select b.id,b.nama from public.brand b$view$;
  end if;
  if to_regclass('public.model') is not null then
    execute $view$create or replace view public.radja_public_model_catalog with (security_barrier=true, security_invoker=true) as select m.id,m.brand_id,m.brand_nama,m.nama,m.harga from public.model m$view$;
  end if;
end $$;
revoke all on public.radja_public_brand_catalog from public,authenticated;
revoke all on public.radja_public_model_catalog from public,authenticated;
grant select on public.radja_public_brand_catalog to anon;
grant select on public.radja_public_model_catalog to anon;
revoke all on public.radja_model_catalog from anon;

-- Production batch is shared for cross-stage reads; writes are constrained both by policy and triggers.
create policy rls_batch_employee_read on public.produksi_batch for select to authenticated using (public.rls_app_role()='employee');
create policy rls_batch_cutting_insert on public.produksi_batch for insert to authenticated with check (public.rls_employee_stage('CUTTING') and created_by=public.rls_access_account_id());
create policy rls_batch_employee_update on public.produksi_batch for update to authenticated using (public.rls_employee_stage('CUTTING') or public.rls_employee_stage('JAHIT') or public.rls_employee_stage('PACKING')) with check (public.rls_employee_stage('CUTTING') or public.rls_employee_stage('JAHIT') or public.rls_employee_stage('PACKING'));
create policy rls_batch_cutting_delete on public.produksi_batch for delete to authenticated using (public.rls_employee_stage('CUTTING') and created_by=public.rls_access_account_id());
create policy rls_batch_item_employee_read on public.produksi_batch_item for select to authenticated using (public.rls_app_role()='employee');
create policy rls_batch_item_cutting_insert on public.produksi_batch_item for insert to authenticated with check (public.rls_employee_stage('CUTTING') and actor_id=public.rls_access_account_id() and exists(select 1 from public.produksi_batch b where b.id=batch_id and b.created_by=public.rls_access_account_id()));
create policy rls_batch_item_packing_update on public.produksi_batch_item for update to authenticated using (public.rls_employee_stage('PACKING')) with check (public.rls_employee_stage('PACKING'));
create policy rls_batch_item_cutting_delete on public.produksi_batch_item for delete to authenticated using (public.rls_employee_stage('CUTTING') and exists(select 1 from public.produksi_batch b where b.id=batch_id and b.created_by=public.rls_access_account_id()));
create policy rls_jahit_employee_read on public.produksi_jahit_log for select to authenticated using (public.rls_app_role()='employee');
create policy rls_jahit_insert on public.produksi_jahit_log for insert to authenticated with check (public.rls_employee_stage('JAHIT') and actor_id=public.rls_access_account_id());
create policy rls_jahit_update_own on public.produksi_jahit_log for update to authenticated using (public.rls_employee_stage('JAHIT') and actor_id=public.rls_access_account_id()) with check (public.rls_employee_stage('JAHIT') and actor_id=public.rls_access_account_id());
create policy rls_jahit_delete_own on public.produksi_jahit_log for delete to authenticated using (public.rls_employee_stage('JAHIT') and actor_id=public.rls_access_account_id());

-- Creator-private work/history records. Legacy NULL owners are visible only to Owner.
create policy rls_history_read_owner_or_actor on public.riwayat_input for select to authenticated using (public.rls_app_role()='owner' or (public.rls_app_role()='employee' and actor_id=public.rls_access_account_id()));
create policy rls_history_insert_actor on public.riwayat_input for insert to authenticated with check (public.rls_employee_stage('CUTTING') or public.rls_employee_stage('PACKING'));
create policy rls_history_update_actor on public.riwayat_input for update to authenticated using (actor_id=public.rls_access_account_id() and (public.rls_employee_stage('CUTTING') or public.rls_employee_stage('PACKING'))) with check (actor_id=public.rls_access_account_id() and (public.rls_employee_stage('CUTTING') or public.rls_employee_stage('PACKING')));
create policy rls_history_delete_actor on public.riwayat_input for delete to authenticated using (actor_id=public.rls_access_account_id() and (public.rls_employee_stage('CUTTING') or public.rls_employee_stage('PACKING')));
create policy rls_history_item_read_owner_or_actor on public.riwayat_input_item for select to authenticated using (public.rls_app_role()='owner' or (public.rls_app_role()='employee' and actor_id=public.rls_access_account_id()));
create policy rls_history_item_insert_actor on public.riwayat_input_item for insert to authenticated with check (public.rls_employee_stage('CUTTING') or public.rls_employee_stage('PACKING'));
create policy rls_history_item_update_actor on public.riwayat_input_item for update to authenticated using (actor_id=public.rls_access_account_id() and (public.rls_employee_stage('CUTTING') or public.rls_employee_stage('PACKING'))) with check (actor_id=public.rls_access_account_id() and (public.rls_employee_stage('CUTTING') or public.rls_employee_stage('PACKING')));
create policy rls_history_item_delete_actor on public.riwayat_input_item for delete to authenticated using (actor_id=public.rls_access_account_id() and (public.rls_employee_stage('CUTTING') or public.rls_employee_stage('PACKING')));

-- Claims have no table API at all. All access is via the validated RPCs below.
revoke all on public.produksi_batch_linked_claim from public,anon,authenticated;

-- Full reset may clear claims only through this narrow, Owner-validated RPC.
create or replace function public.rp_reset_linked_claims()
returns bigint language plpgsql volatile security definer
set search_path=pg_catalog,public,pg_temp as $$
declare v_deleted bigint; v_role text := public.rls_app_role();
begin
 if v_role is distinct from 'owner' then
   raise exception 'OWNER_REQUIRED';
 end if;
 delete from public.produksi_batch_linked_claim where request_id is not null;
 get diagnostics v_deleted = row_count;
 insert into public.radja_maintenance_audit_log (operation, actor_id, actor_role, outcome, detail)
 values ('rp_reset_linked_claims', public.rls_access_account_id(), v_role, 'allowed', 'deleted_rows='||v_deleted);
 return v_deleted;
end $$;
revoke all on function public.rp_reset_linked_claims() from public,anon,authenticated;
-- Called by the Owner-authenticated radja-access Edge Function with service_role.

-- Buyers may read/create orders only. Ownership is server-account validated; historical NULL ownership remains Owner-only.
do $$ begin
 if to_regclass('public.produksi_orders') is not null then
   execute 'alter table public.produksi_orders add column if not exists buyer_account_id uuid';
   execute 'create index if not exists produksi_orders_buyer_account_id_idx on public.produksi_orders (buyer_account_id, created_at desc)';
   execute 'drop policy if exists "ord insert" on public.produksi_orders';
   execute 'drop policy if exists "ord read" on public.produksi_orders';
   execute 'drop policy if exists "ord update" on public.produksi_orders';
   execute 'drop policy if exists "ord delete" on public.produksi_orders';
   execute 'drop policy if exists rls_orders_buyer_select on public.produksi_orders';
   execute 'drop policy if exists rls_orders_buyer_insert on public.produksi_orders';
   execute 'create policy rls_orders_buyer_select on public.produksi_orders for select to authenticated using (public.rls_app_role()=''buyer'' and buyer_account_id=public.rls_access_account_id())';
   execute 'create policy rls_orders_buyer_insert on public.produksi_orders for insert to authenticated with check (public.rls_app_role()=''buyer'' and buyer_account_id=public.rls_access_account_id())';
 end if;
end $$;

-- Product photos and merchandising metadata are visible in Pesanan; only Owner can edit.
create policy rls_pesanan_meta_buyer_read on public.pesanan_produk_meta for select to authenticated using (public.rls_app_role()='buyer');
do $$ begin
  if to_regclass('public.pesanan_brand_meta') is not null then
    execute 'create policy rls_pesanan_brand_meta_read on public.pesanan_brand_meta for select to authenticated using (public.rls_app_role() in (''buyer'',''employee''))';
  end if;
end $$;

-- Payroll linked-claim RPCs: never trust caller's known-used count; derive capacity under batch lock.
create or replace function public.rp_reserve_linked_batch(p_request_id text,p_batch_id bigint,p_qty integer,p_known_used integer default 0,p_production_stage text default null)
returns table(accepted boolean,remaining integer) language plpgsql volatile security definer set search_path=pg_catalog,public,pg_temp as $$
declare v_batch public.produksi_batch%rowtype; v_claim public.produksi_batch_linked_claim%rowtype; v_stage text; v_group_stages text[]; v_used integer; v_account uuid;
begin
 v_account:=public.rls_access_account_id();
 if public.rls_employee_stage('LINKED') is not true or v_account is null then raise exception 'ACTIVE_LINKED_EMPLOYEE_REQUIRED'; end if;
 v_stage:=upper(trim(coalesce(p_production_stage,'')));
 if coalesce(p_request_id,'')='' or p_qty is null or p_qty<=0 or v_stage not in ('JAHIT','OVERDEK','OBRAS','SABLON','BORDIR','FINISHING','BB','BUANG BENANG','STEAM','AKSESORIS','AKSESORI','QC') then raise exception 'INVALID_STAGE_OR_REQUEST'; end if;
 if not (lower(v_stage)=any(regexp_split_to_array(regexp_replace(lower(coalesce(public.rls_employee_profile()->>'bagian','')),'^(bagian|tim)\s+','','i'),'\s*\+\s*'))) then raise exception 'EMPLOYEE_STAGE_MISMATCH'; end if;
 if v_stage in ('JAHIT','OVERDEK','OBRAS') then
   if lower(public.rls_employee_profile()->>'kelompok_form')<>'primary' then raise exception 'PRIMARY_STAGE_REQUIRED'; end if;
   v_group_stages:=array['JAHIT','OVERDEK','OBRAS'];
 else
   if lower(public.rls_employee_profile()->>'kelompok_form')<>'secondary' then raise exception 'SECONDARY_STAGE_REQUIRED'; end if;
   v_group_stages:=array['SABLON','BORDIR','FINISHING','BB','BUANG BENANG','STEAM','AKSESORIS','AKSESORI','QC'];
 end if;
 select * into v_batch from public.produksi_batch where id=p_batch_id for update;
 if not found then raise exception 'BATCH_NOT_FOUND'; end if;
 select * into v_claim from public.produksi_batch_linked_claim where request_id=p_request_id for update;
 if found then
   if v_claim.actor_id<>v_account or v_claim.batch_id<>p_batch_id or v_claim.qty<>p_qty or upper(v_claim.production_stage)<>v_stage then raise exception 'RESERVATION_REQUEST_REUSED'; end if;
   select coalesce(sum(qty),0)::integer into v_used from public.produksi_batch_linked_claim where batch_id=p_batch_id and upper(production_stage)=any(v_group_stages);
   return query select true,greatest(0,v_batch.cutting_total-v_used); return;
 end if;
 select coalesce(sum(qty),0)::integer into v_used from public.produksi_batch_linked_claim where batch_id=p_batch_id and upper(production_stage)=any(v_group_stages);
 v_used:=greatest(v_used,greatest(coalesce(p_known_used,0),0));
 if v_used+p_qty>v_batch.cutting_total then raise exception 'BATCH_QTY_EXCEEDED:%:%',v_batch.cutting_total-v_used,v_batch.cutting_total; end if;
 insert into public.produksi_batch_linked_claim(request_id,batch_id,qty,production_stage,actor_id) values(p_request_id,p_batch_id,p_qty,v_stage,v_account);
 return query select true,greatest(0,v_batch.cutting_total-v_used-p_qty);
end $$;

create or replace function public.rp_release_linked_batch(p_request_id text,p_batch_id bigint)
returns boolean language plpgsql volatile security definer set search_path=pg_catalog,public,pg_temp as $$
declare v_owner boolean; v_account uuid; v_claim public.produksi_batch_linked_claim%rowtype;
begin
 v_owner:=public.rls_app_role()='owner'; v_account:=public.rls_access_account_id();
 if not v_owner and (public.rls_employee_stage('LINKED') is not true or v_account is null) then raise exception 'ACTIVE_LINKED_EMPLOYEE_REQUIRED'; end if;
 select * into v_claim from public.produksi_batch_linked_claim where request_id=p_request_id and batch_id=p_batch_id for update;
 if not found then return false; end if;
 if not v_owner and v_claim.actor_id is distinct from v_account then raise exception 'CLAIM_OWNER_REQUIRED'; end if;
 delete from public.produksi_batch_linked_claim where request_id=p_request_id and batch_id=p_batch_id;
 return true;
end $$;
revoke all on function public.rp_reserve_linked_batch(text,bigint,integer,integer,text) from public,anon;
revoke all on function public.rp_release_linked_batch(text,bigint) from public,anon;
grant execute on function public.rp_reserve_linked_batch(text,bigint,integer,integer,text) to authenticated;
grant execute on function public.rp_release_linked_batch(text,bigint) to authenticated;

-- Inventory stock summary: buyer/Owner only, aggregate fields only; never grant the raw view.
create or replace function public.radja_pesanan_stock_summary()
returns table(brand text,model text,warna text,ukuran text,stok integer,terjual integer)
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if public.rls_app_role() not in ('owner','buyer') then raise exception 'OWNER_OR_BUYER_REQUIRED'; end if;
 return query select v.brand,v.model,v.warna,v.ukuran,v.stok::integer,v.terjual::integer from public.v_stok_ringkas v;
end $$;
revoke all on function public.radja_pesanan_stock_summary() from public,anon;
grant execute on function public.radja_pesanan_stock_summary() to authenticated;
revoke all on public.v_stok_ringkas from public,anon,authenticated;

-- Keep existing Owner UI RPC contracts while moving each old SECURITY DEFINER body
-- behind a new Owner-validated wrapper. Internal functions are never callable by clients.
-- Maintenance attempts are recorded in a service-role-only audit table; no business
-- rows are created by this audit layer.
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
revoke all on public.radja_maintenance_audit_log from public,anon,authenticated;
grant select, insert on public.radja_maintenance_audit_log to service_role;
create index if not exists radja_maintenance_audit_log_created_at_idx
  on public.radja_maintenance_audit_log (created_at desc);

do $$ declare pair text[]; begin
 foreach pair slice 1 in array array[
   array['cleanup_transaksi_kosong(bigint)','radja_internal_cleanup_transaksi_kosong(bigint)'],
   array['fix_id_sequences()','radja_internal_fix_id_sequences()'],
   array['rp_get_beban_total(text,text)','radja_internal_rp_get_beban_total(text,text)'],
   array['rp_get_dashboard_totals()','radja_internal_rp_get_dashboard_totals()'],
   array['rp_get_stock_by_variant()','radja_internal_rp_get_stock_by_variant()']
 ] loop
   if to_regprocedure('public.'||pair[1]) is not null and to_regprocedure('public.'||pair[2]) is null then
     execute format('alter function public.%s rename to %I',pair[1],split_part(pair[2],'(',1));
   end if;
   if to_regprocedure('public.'||pair[2]) is not null then
     execute format('revoke all on function public.%s from public,anon,authenticated',pair[2]);
   end if;
 end loop;
 if to_regprocedure('public.rls_auto_enable()') is not null then
   revoke all on function public.rls_auto_enable() from public,anon,authenticated;
 end if;
end $$;

create or replace function public.cleanup_transaksi_kosong(p_trx_id bigint)
returns void language plpgsql volatile security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if public.rls_app_role()<>'owner' then raise exception 'OWNER_REQUIRED'; end if;
 perform public.radja_internal_cleanup_transaksi_kosong(p_trx_id);
end $$;
create or replace function public.fix_id_sequences()
returns void language plpgsql volatile security definer set search_path=pg_catalog,public,pg_temp as $$
declare v_role text := public.rls_app_role();
begin
 if v_role is distinct from 'owner' then
   raise exception 'OWNER_REQUIRED';
 end if;
 perform public.radja_internal_fix_id_sequences();
 insert into public.radja_maintenance_audit_log (operation, actor_id, actor_role, outcome)
 values ('fix_id_sequences', public.rls_access_account_id(), v_role, 'allowed');
end $$;
create or replace function public.rp_get_beban_total(p_dari text default null,p_sampai text default null)
returns numeric language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if public.rls_app_role()<>'owner' then raise exception 'OWNER_REQUIRED'; end if;
 return public.radja_internal_rp_get_beban_total(p_dari,p_sampai);
end $$;
create or replace function public.rp_get_dashboard_totals()
returns table(masuk bigint,retur bigint,keluar bigint,total_model bigint)
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if public.rls_app_role()<>'owner' then raise exception 'OWNER_REQUIRED'; end if;
 return query select * from public.radja_internal_rp_get_dashboard_totals();
end $$;
create or replace function public.rp_get_stock_by_variant()
returns table(brand text,model text,warna text,ukuran text,stok_bersih bigint)
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if public.rls_app_role()<>'owner' then raise exception 'OWNER_REQUIRED'; end if;
 return query select * from public.radja_internal_rp_get_stock_by_variant();
end $$;

revoke all on function public.cleanup_transaksi_kosong(bigint),public.fix_id_sequences(),public.rp_get_beban_total(text,text),public.rp_get_dashboard_totals(),public.rp_get_stock_by_variant() from public,anon,authenticated;
grant execute on function public.cleanup_transaksi_kosong(bigint),public.rp_get_beban_total(text,text),public.rp_get_dashboard_totals(),public.rp_get_stock_by_variant() to authenticated;


-- BEGIN RADJA VERSION-ONLY REALTIME MARKER
create table if not exists public.radja_realtime_marker (
  marker_id smallint primary key default 1 check (marker_id = 1),
  version bigint not null default 1 check (version > 0),
  updated_at timestamptz not null default clock_timestamp()
);

insert into public.radja_realtime_marker (marker_id, version)
values (1, 1)
on conflict (marker_id) do nothing;

alter table public.radja_realtime_marker enable row level security;
revoke all on public.radja_realtime_marker from public, anon, authenticated;
grant select on public.radja_realtime_marker to authenticated;
drop policy if exists rls_realtime_marker_signal_read on public.radja_realtime_marker;
create policy rls_realtime_marker_signal_read on public.radja_realtime_marker
  for select to authenticated
  using (
    marker_id = 1
    and public.rls_app_role() in ('owner', 'buyer', 'employee')
  );

create or replace function public.bump_radja_realtime_marker()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  update public.radja_realtime_marker
     set version = version + 1,
         updated_at = clock_timestamp()
   where marker_id = 1;
  return null;
end;
$$;
revoke all on function public.bump_radja_realtime_marker() from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array[
    'brand', 'model', 'warna', 'ukuran',
    'riwayat_input', 'riwayat_input_item',
    'pesanan_produk_meta', 'pesanan_brand_meta',
    'transaksi', 'transaksi_item', 'produksi_orders'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists rp_version_marker_%I on public.%I', t, t);
      execute format(
        'create trigger rp_version_marker_%I after insert or update or delete on public.%I for each statement execute function public.bump_radja_realtime_marker()',
        t, t
      );
    end if;
  end loop;
end;
$$;

do $$
begin
  begin
    alter publication supabase_realtime add table public.radja_realtime_marker;
  exception when duplicate_object then
    null;
  end;
end;
$$;
-- END RADJA VERSION-ONLY REALTIME MARKER

commit;
