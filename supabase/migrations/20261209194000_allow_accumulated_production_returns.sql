-- Packing menerima hasil baik lebih kecil dari Cutting karena retur dari
-- Jahit/Overdek/Obras/kelompok lanjutan sudah terakumulasi sebelum Packing.
-- Koreksi stok tetap dilakukan satu kali oleh Packing berdasarkan selisih
-- Cutting detail dengan hasil baik final.
create or replace function public.rp_validate_production_batch_item()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_cutting_total integer;
begin
  if new.qty_cutting <= 0 then
    raise exception 'CUTTING_ITEM_QTY_INVALID';
  end if;
  if new.retur_jahit < 0 or new.retur_packing < 0 then
    raise exception 'PACKING_RETURN_QTY_NEGATIVE';
  end if;
  if new.retur_jahit + new.retur_packing > new.qty_cutting then
    raise exception 'PACKING_RETURN_QTY_EXCEEDED:%', new.qty_cutting;
  end if;
  if new.qty_final is not null then
    if new.qty_final < 0 or new.qty_final + new.retur_jahit + new.retur_packing > new.qty_cutting then
      raise exception 'PACKING_ITEM_TOTAL_EXCEEDED:%:%', new.qty_final, new.qty_cutting;
    end if;
  end if;
  select cutting_total into v_cutting_total
  from public.produksi_batch
  where id = new.batch_id;
  if not found then
    raise exception 'BATCH_NOT_FOUND';
  end if;
  if (
    select coalesce(sum(qty_cutting), 0)
    from public.produksi_batch_item
    where batch_id = new.batch_id and id <> coalesce(new.id, 0)
  ) + new.qty_cutting > v_cutting_total then
    raise exception 'CUTTING_ITEM_TOTAL_EXCEEDED:%', v_cutting_total;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_validate_production_batch_item on public.produksi_batch_item;
create trigger trg_validate_production_batch_item
before insert or update on public.produksi_batch_item
for each row execute function public.rp_validate_production_batch_item();
