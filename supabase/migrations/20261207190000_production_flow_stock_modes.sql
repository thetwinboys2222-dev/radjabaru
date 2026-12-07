-- Flow produksi: CUTTING menambah stok, PACKING memakai stok detail.
-- RETUR tetap diperlakukan sebagai pengurangan stok untuk kompatibilitas data lama.

create or replace view public.v_stok_ringkas as
with masuk as (
  select upper(trim(ri.brand)) brand, upper(trim(ri.model)) model,
         upper(trim(rii.warna)) warna, upper(trim(rii.ukuran)) ukuran,
         case when ri.mode in ('retur', 'packing') then -rii.qty else rii.qty end as qty_signed,
         0 as qty_keluar
  from riwayat_input ri join riwayat_input_item rii on rii.riwayat_input_id = ri.id
),
keluar as (
  select upper(trim(t.brand)) brand, upper(trim(t.model)) model,
         upper(trim(ti.warna)) warna, upper(trim(ti.ukuran)) ukuran,
         -ti.qty as qty_signed, ti.qty as qty_keluar
  from transaksi t join transaksi_item ti on ti.transaksi_id = t.id
),
gab as (select * from masuk union all select * from keluar)
select brand, model, warna, ukuran,
       sum(qty_signed)::int as stok,
       sum(qty_keluar)::int as terjual
from gab group by brand, model, warna, ukuran;

create or replace function public.rp_get_dashboard_totals()
returns table(masuk bigint, retur bigint, keluar bigint, total_model bigint)
language sql stable security definer set search_path = public
as $$
  select
    coalesce((select sum(rii.qty)::bigint from riwayat_input ri join riwayat_input_item rii on rii.riwayat_input_id = ri.id where coalesce(ri.mode, 'masuk') not in ('retur', 'packing')), 0),
    coalesce((select sum(rii.qty)::bigint from riwayat_input ri join riwayat_input_item rii on rii.riwayat_input_id = ri.id where ri.mode in ('retur', 'packing')), 0),
    coalesce((select sum(ti.qty)::bigint from transaksi_item ti), 0),
    coalesce((select count(*)::bigint from model), 0);
$$;

grant select on public.v_stok_ringkas to anon, authenticated;
grant execute on function public.rp_get_dashboard_totals() to anon, authenticated;
