-- Per-brand visibility for the Pesanan catalogue.
-- Existing brands that are currently eligible for Pesanan remain enabled.
-- Brands added later have no row and therefore default to hidden until Owner opts in.
-- This table never modifies Inventory stock or per-model pesanan_produk_meta.

create table if not exists public.pesanan_brand_meta (
  brand_id bigint primary key references public.brand(id) on delete cascade,
  aktif boolean not null default false,
  updated_at timestamptz not null default now()
);

-- Preserve the current Pesanan exclusion list; seed every other existing brand as enabled.
-- ON CONFLICT protects any explicit Owner choice if this migration is rerun manually.
insert into public.pesanan_brand_meta (brand_id, aktif)
select b.id, true
from public.brand b
where upper(trim(coalesce(b.nama, ''))) not in (
  'BM',
  'DAP KIDS',
  'DUPLEK',
  'DUPLEX',
  'PESANAN',
  'POLOSAN ANAK',
  'ZOLAQU'
)
on conflict (brand_id) do nothing;

alter table public.pesanan_brand_meta enable row level security;
revoke all on public.pesanan_brand_meta from public, anon, authenticated;
grant select, insert, update on public.pesanan_brand_meta to authenticated;

drop policy if exists rls_owner_all on public.pesanan_brand_meta;
create policy rls_owner_all on public.pesanan_brand_meta
  for all to authenticated
  using (public.rls_app_role() = 'owner')
  with check (public.rls_app_role() = 'owner');

drop policy if exists rls_pesanan_brand_meta_read on public.pesanan_brand_meta;
create policy rls_pesanan_brand_meta_read on public.pesanan_brand_meta
  for select to authenticated
  using (public.rls_app_role() in ('buyer', 'employee'));

-- Buyer can only see brands enabled for Pesanan. Owner/employee catalogue access is unchanged.
drop policy if exists rls_buyer_catalog_read on public.brand;
create policy rls_buyer_catalog_read on public.brand
  for select to authenticated
  using (
    public.rls_app_role() = 'buyer'
    and exists (
      select 1
      from public.pesanan_brand_meta pbm
      where pbm.brand_id = brand.id
        and pbm.aktif is true
    )
  );

-- SECURITY DEFINER is deliberate: public.model contains harga_modal and remains owner-only
-- under base-table RLS. This safe projection exposes only buyer fields, and enforces role and
-- active-brand checks here; SECURITY INVOKER would block buyer reads or require unsafe grants.
-- Enforce the same filter in the safe model catalogue view, not just in browser rendering.
create or replace view public.radja_model_catalog with (security_barrier = true) as
select m.id, m.brand_id, m.brand_nama, m.nama, m.harga
from public.model m
where public.rls_app_role() in ('owner', 'employee')
   or (
     public.rls_app_role() = 'buyer'
     and exists (
       select 1
       from public.pesanan_brand_meta pbm
       where pbm.brand_id = m.brand_id
         and pbm.aktif is true
     )
   );

revoke all on public.radja_model_catalog from public, anon, authenticated;
grant select on public.radja_model_catalog to authenticated;

do $$
begin
  begin
    alter publication supabase_realtime add table public.pesanan_brand_meta;
  exception when duplicate_object then
    null;
  end;
end $$;
