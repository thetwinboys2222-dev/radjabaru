-- Konfirmasi pesanan Inventory harus atomic:
-- 1) lock order dan validasi payload/stok;
-- 2) produksi_orders.items tetap menjadi sumber resmi;
-- 3) transaksi/transaksi_item adalah proyeksi stok yang disinkronkan;
-- 4) stage=1 hanya ditulis setelah semua proyeksi berhasil.
-- PostgreSQL otomatis me-rollback seluruh langkah jika satu langkah gagal.

create or replace function public.rp_confirm_pesanan_inventory(
  p_order_code text,
  p_items jsonb
)
returns table(order_id bigint, order_code text, stage integer, transaction_count integer)
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_order public.produksi_orders%rowtype;
  v_item jsonb;
  v_group record;
  v_header public.transaksi%rowtype;
  v_model public.model%rowtype;
  v_changed integer;
  v_transaction_count integer := 0;
  v_available integer;
  v_current_order_qty integer;
begin
  if public.rls_app_role() <> 'owner' then
    raise exception 'ORDER_CONFIRM_OWNER_ONLY';
  end if;
  if nullif(trim(coalesce(p_order_code, '')), '') is null
     or jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' then
    raise exception 'ORDER_CONFIRM_PAYLOAD_INVALID';
  end if;

  select * into v_order
  from public.produksi_orders
  where order_code = p_order_code
  for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if v_order.stage <> 0 then raise exception 'ORDER_ALREADY_CONFIRMED'; end if;

  create temporary table _rp_confirm_items(
    brand text not null,
    model text not null,
    warna text not null,
    ukuran text not null,
    qty integer not null check (qty > 0),
    primary key (brand, model, warna, ukuran)
  ) on commit drop;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    insert into _rp_confirm_items(brand, model, warna, ukuran, qty)
    values (
      coalesce(nullif(trim(v_item->>'brand'), ''), nullif(trim(v_item->>'brand_name'), ''), nullif(trim(v_item->>'brandName'), '')),
      coalesce(nullif(trim(v_item->>'name'), ''), nullif(trim(v_item->>'nama'), ''), nullif(trim(v_item->>'productName'), ''), nullif(trim(v_item->>'model'), '')),
      coalesce(nullif(trim(v_item->>'warna'), ''), nullif(trim(v_item->>'color'), '')),
      coalesce(nullif(trim(v_item->>'ukuran'), ''), nullif(trim(v_item->>'size'), '')),
      greatest(0, coalesce((v_item->>'qty')::integer, 0))
    )
    on conflict (brand, model, warna, ukuran)
    do update set qty = _rp_confirm_items.qty + excluded.qty;
  end loop;

  if exists (select 1 from _rp_confirm_items where brand is null or model is null or warna is null or ukuran is null) then
    raise exception 'ORDER_CONFIRM_ITEM_INVALID';
  end if;

  -- v_stok_ringkas sudah menghitung semua transaksi keluar. Tambahkan kembali
  -- transaksi order ini agar edit order tidak menghukum dirinya sendiri.
  for v_group in select * from _rp_confirm_items
  loop
    select coalesce(stok, 0) into v_available
    from public.v_stok_ringkas
    where brand = upper(trim(v_group.brand))
      and model = upper(trim(v_group.model))
      and warna = upper(trim(v_group.warna))
      and ukuran = upper(trim(v_group.ukuran));
    v_available := coalesce(v_available, 0);

    select coalesce(sum(ti.qty), 0)::integer into v_current_order_qty
    from public.transaksi t
    join public.transaksi_item ti on ti.transaksi_id = t.id
    where t.order_code = p_order_code
      and upper(trim(t.brand)) = upper(trim(v_group.brand))
      and upper(trim(t.model)) = upper(trim(v_group.model))
      and upper(trim(ti.warna)) = upper(trim(v_group.warna))
      and upper(trim(ti.ukuran)) = upper(trim(v_group.ukuran));

    if v_group.qty > v_available + v_current_order_qty then
      raise exception 'ORDER_STOCK_INSUFFICIENT:%:%:%:%:%', v_group.brand, v_group.model, v_group.warna, v_group.ukuran, v_available + v_current_order_qty;
    end if;
  end loop;

  -- Sumber resmi order disimpan apa adanya setelah payload lolos validasi.
  update public.produksi_orders
  set items = p_items
  where id = v_order.id;
  get diagnostics v_changed = row_count;
  if v_changed <> 1 then raise exception 'ORDER_UPDATE_FAILED'; end if;

  for v_group in
    select brand, model, sum(qty)::integer as total_qty
    from _rp_confirm_items
    group by brand, model
  loop
    select * into v_header
    from public.transaksi
    where order_code = p_order_code
      and brand = v_group.brand
      and model = v_group.model
    order by id
    limit 1
    for update;

    if not found then
      select m.* into v_model
      from public.model m
      where upper(trim(coalesce(m.nama, ''))) = upper(trim(v_group.model))
        and upper(trim(coalesce(m.brand_nama, ''))) = upper(trim(v_group.brand))
      order by m.id
      limit 1;

      insert into public.transaksi(vendor, brand, model, harga, harga_modal, status, order_code, tanggal, jam)
      values ('BANG FARID', v_group.brand, v_group.model, coalesce(v_model.harga, 0), coalesce(v_model.harga_modal, 0), 'credit', p_order_code, to_char(now(), 'DD Mon YYYY'), to_char(now(), 'HH24:MI'))
      returning * into v_header;
    else
      update public.transaksi
      set status = coalesce(status, 'credit'), vendor = coalesce(vendor, 'BANG FARID')
      where id = v_header.id;
    end if;

    delete from public.transaksi_item where transaksi_id = v_header.id;
    insert into public.transaksi_item(transaksi_id, warna, ukuran, qty, ssk)
    select v_header.id, warna, ukuran, qty, '-'
    from _rp_confirm_items
    where brand = v_group.brand and model = v_group.model;

    v_transaction_count := v_transaction_count + 1;
  end loop;

  -- Hapus proyeksi header/item yang sudah tidak ada setelah edit order.
  delete from public.transaksi t
  where t.order_code = p_order_code
    and not exists (
      select 1 from _rp_confirm_items i
      where i.brand = t.brand and i.model = t.model
    );

  update public.produksi_orders
  set stage = 1
  where id = v_order.id and stage = 0;
  get diagnostics v_changed = row_count;
  if v_changed <> 1 then raise exception 'ORDER_STAGE_UPDATE_FAILED'; end if;

  return query select v_order.id, p_order_code, 1, v_transaction_count;
end;
$$;

revoke all on function public.rp_confirm_pesanan_inventory(text, jsonb) from public, anon;
grant execute on function public.rp_confirm_pesanan_inventory(text, jsonb) to authenticated;
