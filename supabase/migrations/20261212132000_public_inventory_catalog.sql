-- Public read-only catalog used by Payroll's cross-project lookup.
-- Do not grant anon access to the base brand/model tables: model contains
-- internal fields such as harga_modal and is protected by RLS.
begin;

create or replace view public.radja_public_brand_catalog
with (security_barrier = true)
as
select b.id, b.nama
from public.brand b;

create or replace view public.radja_public_model_catalog
with (security_barrier = true)
as
select m.id, m.brand_id, m.brand_nama, m.nama, m.harga
from public.model m;

revoke all on public.radja_public_brand_catalog from public, anon, authenticated;
revoke all on public.radja_public_model_catalog from public, anon, authenticated;
grant select on public.radja_public_brand_catalog to anon;
grant select on public.radja_public_model_catalog to anon;

drop view if exists public.radja_public_model_catalog;
-- Recreate model view after grants are cleared above, preserving the exact
-- safe projection and making the migration repeatable on existing databases.
create view public.radja_public_model_catalog
with (security_barrier = true)
as
select m.id, m.brand_id, m.brand_nama, m.nama, m.harga
from public.model m;
revoke all on public.radja_public_model_catalog from public, anon, authenticated;
grant select on public.radja_public_model_catalog to anon;

commit;
