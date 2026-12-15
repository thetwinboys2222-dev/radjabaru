-- RADJA: cegah stok varian menjadi negatif di level database.
-- Penguncian advisory membuat dua perangkat yang menyimpan varian sama
-- secara bersamaan tetap tervalidasi secara serial.

create or replace function public.rp_inventory_delta(p_mode text, p_qty integer)
returns integer
language sql
immutable
set search_path = public, pg_catalog
as $$
  select case
    when coalesce(p_mode, 'masuk') in ('retur', 'packing')
      then -greatest(coalesce(p_qty, 0), 0)
    else greatest(coalesce(p_qty, 0), 0)
  end;
$$;

create or replace function public.rp_assert_riwayat_input_item_stock()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_brand text;
  v_model text;
  v_mode text;
  v_old_brand text;
  v_old_model text;
  v_old_mode text;
  v_old_warna text;
  v_old_ukuran text;
  v_old_qty integer;
  v_key text;
  v_stock numeric;
  v_new_delta integer;
  v_old_delta integer;
begin
  if coalesce(new.qty, 0) < 0 then
    raise exception 'Qty tidak boleh negatif.' using errcode = '23514';
  end if;

  select i.brand, i.model, coalesce(i.mode, 'masuk')
    into v_brand, v_model, v_mode
    from public.riwayat_input i
   where i.id = new.riwayat_input_id;

  if v_brand is null or v_model is null then
    raise exception 'Header input stok tidak ditemukan.' using errcode = '23503';
  end if;

  v_new_delta := public.rp_inventory_delta(v_mode, new.qty);
  if v_new_delta >= 0 and tg_op = 'INSERT' then
    return new;
  end if;

  v_key := upper(trim(coalesce(v_brand, ''))) || '||' ||
           upper(trim(coalesce(v_model, ''))) || '||' ||
           upper(trim(coalesce(new.warna, ''))) || '||' ||
           upper(trim(coalesce(new.ukuran, '')));
  perform pg_advisory_xact_lock(hashtextextended(v_key, 0));

  select coalesce(sum(public.rp_inventory_delta(i.mode, ii.qty)), 0)
    into v_stock
    from public.riwayat_input_item ii
    join public.riwayat_input i on i.id = ii.riwayat_input_id
   where upper(trim(coalesce(i.brand, ''))) = upper(trim(coalesce(v_brand, '')))
     and upper(trim(coalesce(i.model, ''))) = upper(trim(coalesce(v_model, '')))
     and upper(trim(coalesce(ii.warna, ''))) = upper(trim(coalesce(new.warna, '')))
     and upper(trim(coalesce(ii.ukuran, ''))) = upper(trim(coalesce(new.ukuran, '')));

  v_stock := v_stock + coalesce((
    select sum(-coalesce(ti.qty, 0))
      from public.transaksi_item ti
      join public.transaksi t on t.id = ti.transaksi_id
     where upper(trim(coalesce(t.brand, ''))) = upper(trim(coalesce(v_brand, '')))
       and upper(trim(coalesce(t.model, ''))) = upper(trim(coalesce(v_model, '')))
       and upper(trim(coalesce(ti.warna, ''))) = upper(trim(coalesce(new.warna, '')))
       and upper(trim(coalesce(ti.ukuran, ''))) = upper(trim(coalesce(new.ukuran, '')))
  ), 0);

  if tg_op = 'UPDATE' then
    select i.brand, i.model, coalesce(i.mode, 'masuk'), ii.warna, ii.ukuran, ii.qty
      into v_old_brand, v_old_model, v_old_mode, v_old_warna, v_old_ukuran, v_old_qty
      from public.riwayat_input_item ii
      join public.riwayat_input i on i.id = ii.riwayat_input_id
     where ii.id = old.id;
    if upper(trim(coalesce(v_old_brand, ''))) = upper(trim(coalesce(v_brand, '')))
       and upper(trim(coalesce(v_old_model, ''))) = upper(trim(coalesce(v_model, '')))
       and upper(trim(coalesce(v_old_warna, ''))) = upper(trim(coalesce(new.warna, '')))
       and upper(trim(coalesce(v_old_ukuran, ''))) = upper(trim(coalesce(new.ukuran, ''))) then
      v_old_delta := public.rp_inventory_delta(v_old_mode, v_old_qty);
      v_stock := v_stock - v_old_delta;
    end if;
  end if;

  if v_stock + v_new_delta < 0 then
    raise exception 'Stok tidak cukup untuk %/%/%: stok tersisa %, pengurangan %.',
      v_model, new.warna, new.ukuran, v_stock, abs(v_new_delta)
      using errcode = '23514';
  end if;

  return new;
end;
$$;

create or replace function public.rp_assert_transaksi_item_stock()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_brand text;
  v_model text;
  v_old_brand text;
  v_old_model text;
  v_old_warna text;
  v_old_ukuran text;
  v_old_qty integer;
  v_key text;
  v_stock numeric;
  v_new_delta integer;
begin
  if coalesce(new.qty, 0) < 0 then
    raise exception 'Qty tidak boleh negatif.' using errcode = '23514';
  end if;

  select t.brand, t.model
    into v_brand, v_model
    from public.transaksi t
   where t.id = new.transaksi_id;

  if v_brand is null or v_model is null then
    raise exception 'Header transaksi tidak ditemukan.' using errcode = '23503';
  end if;

  v_new_delta := -greatest(coalesce(new.qty, 0), 0);
  v_key := upper(trim(coalesce(v_brand, ''))) || '||' ||
           upper(trim(coalesce(v_model, ''))) || '||' ||
           upper(trim(coalesce(new.warna, ''))) || '||' ||
           upper(trim(coalesce(new.ukuran, '')));
  perform pg_advisory_xact_lock(hashtextextended(v_key, 0));

  select coalesce(sum(public.rp_inventory_delta(i.mode, ii.qty)), 0)
    into v_stock
    from public.riwayat_input_item ii
    join public.riwayat_input i on i.id = ii.riwayat_input_id
   where upper(trim(coalesce(i.brand, ''))) = upper(trim(coalesce(v_brand, '')))
     and upper(trim(coalesce(i.model, ''))) = upper(trim(coalesce(v_model, '')))
     and upper(trim(coalesce(ii.warna, ''))) = upper(trim(coalesce(new.warna, '')))
     and upper(trim(coalesce(ii.ukuran, ''))) = upper(trim(coalesce(new.ukuran, '')));

  v_stock := v_stock + coalesce((
    select sum(-coalesce(ti.qty, 0))
      from public.transaksi_item ti
      join public.transaksi t on t.id = ti.transaksi_id
     where upper(trim(coalesce(t.brand, ''))) = upper(trim(coalesce(v_brand, '')))
       and upper(trim(coalesce(t.model, ''))) = upper(trim(coalesce(v_model, '')))
       and upper(trim(coalesce(ti.warna, ''))) = upper(trim(coalesce(new.warna, '')))
       and upper(trim(coalesce(ti.ukuran, ''))) = upper(trim(coalesce(new.ukuran, '')))
  ), 0);

  if tg_op = 'UPDATE' then
    select t.brand, t.model, ti.warna, ti.ukuran, ti.qty
      into v_old_brand, v_old_model, v_old_warna, v_old_ukuran, v_old_qty
      from public.transaksi_item ti
      join public.transaksi t on t.id = ti.transaksi_id
     where ti.id = old.id;
    if upper(trim(coalesce(v_old_brand, ''))) = upper(trim(coalesce(v_brand, '')))
       and upper(trim(coalesce(v_old_model, ''))) = upper(trim(coalesce(v_model, '')))
       and upper(trim(coalesce(v_old_warna, ''))) = upper(trim(coalesce(new.warna, '')))
       and upper(trim(coalesce(v_old_ukuran, ''))) = upper(trim(coalesce(new.ukuran, ''))) then
      v_stock := v_stock + coalesce(v_old_qty, 0);
    end if;
  end if;

  if v_stock + v_new_delta < 0 then
    raise exception 'Stok tidak cukup untuk %/%/%: stok tersisa %, transaksi %.',
      v_model, new.warna, new.ukuran, v_stock, new.qty
      using errcode = '23514';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_prevent_negative_riwayat_input_item on public.riwayat_input_item;
create trigger trg_prevent_negative_riwayat_input_item
before insert or update on public.riwayat_input_item
for each row execute function public.rp_assert_riwayat_input_item_stock();

drop trigger if exists trg_prevent_negative_transaksi_item on public.transaksi_item;
create trigger trg_prevent_negative_transaksi_item
before insert or update on public.transaksi_item
for each row execute function public.rp_assert_transaksi_item_stock();

revoke all on function public.rp_inventory_delta(text, integer) from public, anon, authenticated;
revoke all on function public.rp_assert_riwayat_input_item_stock() from public, anon, authenticated;
revoke all on function public.rp_assert_transaksi_item_stock() from public, anon, authenticated;
