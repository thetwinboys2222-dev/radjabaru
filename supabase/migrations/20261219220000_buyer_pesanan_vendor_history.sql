-- Pesanan may show BANG FARID invoices to Buyer without exposing Inventory cost columns.
create or replace function public.rp_list_pesanan_vendor_history()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if public.rls_app_role() not in ('owner', 'buyer') then
    raise exception 'PESANAN_HISTORY_ACCESS_REQUIRED';
  end if;

  return (
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', t.id,
          'vendor', t.vendor,
          'brand', t.brand,
          'model', t.model,
          'harga', t.harga,
          'status', t.status,
          'order_code', t.order_code,
          'tanggal', t.tanggal,
          'jam', t.jam,
          'created_at', t.created_at,
          'transaksi_item', coalesce(
            (
              select jsonb_agg(
                jsonb_build_object(
                  'id', ti.id,
                  'transaksi_id', ti.transaksi_id,
                  'warna', ti.warna,
                  'ukuran', ti.ukuran,
                  'qty', ti.qty
                )
                order by ti.id
              )
              from public.transaksi_item ti
              where ti.transaksi_id = t.id
            ),
            '[]'::jsonb
          )
        )
        order by t.created_at desc nulls last, t.id desc
      ),
      '[]'::jsonb
    )
    from (
      select id, vendor, brand, model, harga, status, order_code, tanggal, jam, created_at
      from public.transaksi
      where vendor = 'BANG FARID'
      order by created_at desc nulls last, id desc
      limit 2000
    ) t
  );
end;
$$;

revoke all on function public.rp_list_pesanan_vendor_history() from public, anon;
grant execute on function public.rp_list_pesanan_vendor_history() to authenticated;
