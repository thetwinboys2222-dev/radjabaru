-- Harden the anonymous public catalog without exposing internal model fields.
-- The previous views were SECURITY DEFINER by default. These invoker views
-- enforce RLS and use column-level grants for the intentionally public catalog.
-- Rollback: restore the prior security-definer view definitions and grants from
-- 20261212132000_public_inventory_catalog.sql.
begin;

alter table public.brand enable row level security;
alter table public.model enable row level security;

revoke all on table public.brand from anon;
revoke all on table public.model from anon;
grant select (id, nama) on table public.brand to anon;
grant select (id, brand_id, brand_nama, nama, harga) on table public.model to anon;

drop policy if exists rls_public_brand_catalog_anon on public.brand;
create policy rls_public_brand_catalog_anon
  on public.brand
  for select
  to anon
  using (true);

drop policy if exists rls_public_model_catalog_anon on public.model;
create policy rls_public_model_catalog_anon
  on public.model
  for select
  to anon
  using (true);

create or replace view public.radja_public_brand_catalog
with (security_barrier = true, security_invoker = true)
as
select b.id, b.nama
from public.brand b;

create or replace view public.radja_public_model_catalog
with (security_barrier = true, security_invoker = true)
as
select m.id, m.brand_id, m.brand_nama, m.nama, m.harga
from public.model m;

revoke all on public.radja_public_brand_catalog from public, authenticated;
revoke all on public.radja_public_model_catalog from public, authenticated;
grant select on public.radja_public_brand_catalog to anon;
grant select on public.radja_public_model_catalog to anon;

-- The authenticated catalog is private and must not inherit an anonymous grant.
revoke all on public.radja_model_catalog from anon;

commit;
