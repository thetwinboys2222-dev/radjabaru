create or replace function public.rp_validate_production_batch()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.cutting_total < 0 then
    raise exception 'CUTTING_TOTAL_NEGATIVE';
  end if;
  if new.jahit_baik < 0 or new.jahit_retur < 0 then
    raise exception 'JAHIT_QTY_NEGATIVE';
  end if;
  if new.jahit_baik + new.jahit_retur > new.cutting_total then
    raise exception 'JAHIT_QTY_EXCEEDED:%:%', new.cutting_total - new.jahit_retur, new.cutting_total;
  end if;
  if new.packing_total is not null and (new.packing_total < 0 or new.packing_total > new.cutting_total - new.jahit_retur) then
    raise exception 'PACKING_QTY_EXCEEDED:%:%', new.cutting_total - new.jahit_retur, new.cutting_total;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_validate_production_batch on public.produksi_batch;
create trigger trg_validate_production_batch
before insert or update on public.produksi_batch
for each row execute function public.rp_validate_production_batch();

create or replace function public.rp_validate_production_jahit_log()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_cutting integer;
  v_used integer;
begin
  if new.qty_baik < 0 or new.qty_retur < 0 then
    raise exception 'JAHIT_LOG_QTY_NEGATIVE';
  end if;
  select cutting_total into v_cutting from public.produksi_batch where id = new.batch_id;
  if not found then raise exception 'BATCH_NOT_FOUND'; end if;
  select coalesce(sum(qty_baik + qty_retur), 0)::integer into v_used
  from public.produksi_jahit_log
  where batch_id = new.batch_id and id <> coalesce(new.id, 0);
  if v_used + new.qty_baik + new.qty_retur > v_cutting then
    raise exception 'JAHIT_LOG_QTY_EXCEEDED:%:%', v_cutting - v_used, v_cutting;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_validate_production_jahit_log on public.produksi_jahit_log;
create trigger trg_validate_production_jahit_log
before insert or update on public.produksi_jahit_log
for each row execute function public.rp_validate_production_jahit_log();

create or replace function public.rp_validate_production_batch_item()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_cutting_total integer;
begin
  if new.qty_cutting <= 0 then raise exception 'CUTTING_ITEM_QTY_INVALID'; end if;
  if new.retur_jahit < 0 or new.retur_packing < 0 then raise exception 'PACKING_RETURN_QTY_NEGATIVE'; end if;
  if new.retur_jahit + new.retur_packing > new.qty_cutting then
    raise exception 'PACKING_RETURN_QTY_EXCEEDED:%', new.qty_cutting;
  end if;
  if new.qty_final is not null then
    if new.qty_final < 0 or new.qty_final + new.retur_jahit + new.retur_packing <> new.qty_cutting then
      raise exception 'PACKING_ITEM_TOTAL_MISMATCH:%:%', new.qty_final, new.qty_cutting;
    end if;
  end if;
  select cutting_total into v_cutting_total from public.produksi_batch where id = new.batch_id;
  if not found then raise exception 'BATCH_NOT_FOUND'; end if;
  if (select coalesce(sum(qty_cutting), 0) from public.produksi_batch_item where batch_id = new.batch_id and id <> coalesce(new.id, 0)) + new.qty_cutting > v_cutting_total then
    raise exception 'CUTTING_ITEM_TOTAL_EXCEEDED:%', v_cutting_total;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_validate_production_batch_item on public.produksi_batch_item;
create trigger trg_validate_production_batch_item
before insert or update on public.produksi_batch_item
for each row execute function public.rp_validate_production_batch_item();

grant execute on function public.rp_validate_production_batch() to anon, authenticated;
grant execute on function public.rp_validate_production_jahit_log() to anon, authenticated;
grant execute on function public.rp_validate_production_batch_item() to anon, authenticated;
