-- Pesanan Buyer ownership hardening.
-- This migration intentionally leaves historical buyer_account_id values NULL.
-- Legacy rows remain visible only to Owner after the policies below are installed.
begin;

do $$
begin
  if to_regclass('public.produksi_orders') is null then
    raise exception 'produksi_orders is required';
  end if;
  if to_regclass('public.app_access_accounts') is null then
    raise exception 'app_access_accounts is required';
  end if;
  if to_regprocedure('public.rls_app_role()') is null
     or to_regprocedure('public.rls_access_account_id()') is null then
    raise exception 'access helpers must be installed before buyer ownership migration';
  end if;
  if to_regclass('public.v_stok_ringkas') is null then
    raise exception 'v_stok_ringkas is required for checkout variant validation';
  end if;
end $$;

alter table public.produksi_orders
  add column if not exists buyer_account_id uuid;

alter table public.produksi_orders
  drop constraint if exists produksi_orders_buyer_account_id_fkey;

alter table public.produksi_orders
  add constraint produksi_orders_buyer_account_id_fkey
  foreign key (buyer_account_id)
  references public.app_access_accounts(id)
  on delete restrict;

create index if not exists produksi_orders_buyer_account_id_idx
  on public.produksi_orders (buyer_account_id, created_at desc);

create or replace function public.validate_pesanan_order_payload()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_role text;
  v_item jsonb;
  v_model_id bigint;
  v_qty integer;
  v_brand text;
  v_name text;
  v_color text;
  v_size text;
  v_price numeric;
  v_model public.model%rowtype;
begin
  v_role := public.rls_app_role();
  if v_role is null then
    raise exception 'ACTIVE_ACCESS_ACCOUNT_REQUIRED';
  end if;

  -- Never trust a caller-supplied ownership value. Buyer ownership is stamped
  -- from the validated server-side access account.
  if v_role = 'buyer' then
    new.buyer_account_id := public.rls_access_account_id();
  elsif v_role <> 'owner' then
    raise exception 'OWNER_OR_BUYER_REQUIRED';
  end if;

  if jsonb_typeof(new.items) is distinct from 'array' then
    raise exception 'ORDER_ITEMS_MUST_BE_ARRAY';
  end if;

  for v_item in select value from jsonb_array_elements(new.items)
  loop
    if jsonb_typeof(v_item) is distinct from 'object'
       or coalesce(v_item->>'pid', '') !~ '^[0-9]+$'
       or coalesce(v_item->>'brand', '') = ''
       or coalesce(v_item->>'name', '') = ''
       or coalesce(v_item->>'color', '') = ''
       or coalesce(v_item->>'size', '') = ''
       or coalesce(v_item->>'qty', '') !~ '^[1-9][0-9]*$'
       or jsonb_typeof(v_item->'est') is distinct from 'array'
       or jsonb_array_length(v_item->'est') < 1
       or coalesce(v_item->'est'->>0, '') !~ '^[0-9]+(\.[0-9]+)?$' then
      raise exception 'INVALID_ORDER_ITEM';
    end if;

    v_model_id := (v_item->>'pid')::bigint;
    v_qty := (v_item->>'qty')::integer;
    v_brand := upper(trim(v_item->>'brand'));
    v_name := upper(trim(v_item->>'name'));
    v_color := upper(trim(v_item->>'color'));
    v_size := upper(trim(v_item->>'size'));
    v_price := (v_item->'est'->>0)::numeric;

    select * into v_model
      from public.model m
     where m.id = v_model_id;
    if not found then
      raise exception 'ORDER_MODEL_NOT_FOUND:%', v_model_id;
    end if;

    if upper(trim(coalesce(v_model.brand_nama, ''))) is distinct from v_brand
       or upper(trim(coalesce(v_model.nama, ''))) is distinct from v_name
       or v_model.harga::numeric is distinct from v_price then
      raise exception 'ORDER_CATALOG_PRICE_MISMATCH:%', v_model_id;
    end if;

    if not exists (
      select 1 from public.pesanan_brand_meta pbm
       where pbm.brand_id = v_model.brand_id
         and pbm.aktif is true
    ) then
      raise exception 'ORDER_BRAND_NOT_AVAILABLE:%', v_model_id;
    end if;

    if not exists (
      select 1 from public.warna w
       where upper(trim(w.nama)) = v_color
    ) or not exists (
      select 1 from public.ukuran u
       where upper(trim(u.nama)) = v_size
    ) then
      raise exception 'ORDER_VARIANT_LOOKUP_NOT_FOUND:%', v_model_id;
    end if;

    -- The checkout UI only offers stocked model/color/size combinations. Repeat
    -- that invariant in the database so a forged JSON payload cannot bypass it.
    if not exists (
      select 1
        from public.v_stok_ringkas s
       where upper(trim(s.brand)) = v_brand
         and upper(trim(s.model)) = v_name
         and upper(trim(s.warna)) = v_color
         and upper(trim(s.ukuran)) = v_size
    ) then
      raise exception 'ORDER_VARIANT_NOT_AVAILABLE:%:%:%', v_name, v_color, v_size;
    end if;

    if v_qty <= 0 then
      raise exception 'ORDER_QTY_INVALID';
    end if;
  end loop;

  return new;
end;
$$;

revoke all on function public.validate_pesanan_order_payload() from public, anon, authenticated;
drop trigger if exists trg_validate_pesanan_order_payload on public.produksi_orders;
create trigger trg_validate_pesanan_order_payload
before insert or update of items, buyer_account_id on public.produksi_orders
for each row execute function public.validate_pesanan_order_payload();

alter table public.produksi_orders enable row level security;
revoke all on table public.produksi_orders from public, anon, authenticated;
grant select, insert, update, delete on table public.produksi_orders to authenticated;

drop policy if exists "ord insert" on public.produksi_orders;
drop policy if exists "ord read" on public.produksi_orders;
drop policy if exists "ord update" on public.produksi_orders;
drop policy if exists "ord delete" on public.produksi_orders;
drop policy if exists rls_owner_all on public.produksi_orders;
drop policy if exists rls_orders_buyer_select on public.produksi_orders;
drop policy if exists rls_orders_buyer_insert on public.produksi_orders;

create policy rls_owner_all on public.produksi_orders
  for all to authenticated
  using (public.rls_app_role() = 'owner')
  with check (public.rls_app_role() = 'owner');

create policy rls_orders_buyer_select on public.produksi_orders
  for select to authenticated
  using (
    public.rls_app_role() = 'buyer'
    and buyer_account_id = public.rls_access_account_id()
  );

create policy rls_orders_buyer_insert on public.produksi_orders
  for insert to authenticated
  with check (
    public.rls_app_role() = 'buyer'
    and buyer_account_id = public.rls_access_account_id()
  );

commit;
