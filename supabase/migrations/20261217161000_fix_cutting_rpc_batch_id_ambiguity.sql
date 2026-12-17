-- Fix: the RPC output column batch_id conflicted with produksi_batch_item.batch_id.
-- Qualify the table column so saving Cutting cannot fail with an ambiguous reference.

create or replace function public.rp_create_cutting_production(
  p_batch_code text,
  p_brand text,
  p_model text,
  p_warna text,
  p_cutting_total integer,
  p_catatan text,
  p_history_date text,
  p_history_time text,
  p_items jsonb
)
returns table(batch_id bigint, batch_code text)
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_batch public.produksi_batch%rowtype;
  v_history public.riwayat_input%rowtype;
  v_item record;
begin
  if public.rls_app_role() <> 'owner' and not public.rls_employee_stage('CUTTING') then
    raise exception 'PRODUCTION_STAGE_FORBIDDEN';
  end if;
  if nullif(trim(coalesce(p_batch_code, '')), '') is null
     or nullif(trim(coalesce(p_brand, '')), '') is null
     or nullif(trim(coalesce(p_model, '')), '') is null
     or nullif(trim(coalesce(p_warna, '')), '') is null
     or coalesce(p_cutting_total, 0) <= 0
     or jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_items, '[]'::jsonb)) = 0 then
    raise exception 'CUTTING_PAYLOAD_INVALID';
  end if;

  insert into public.produksi_batch(
    batch_code, brand, model, warna, status, cutting_total, catatan
  ) values (
    p_batch_code, p_brand, p_model, p_warna, 'cutting', p_cutting_total, p_catatan
  ) returning * into v_batch;

  insert into public.produksi_batch_item(batch_id, ukuran, qty_cutting)
  select v_batch.id, x.ukuran, x.qty
  from jsonb_to_recordset(p_items) as x(ukuran text, qty integer);

  if (select coalesce(sum(pbi.qty_cutting), 0)
      from public.produksi_batch_item as pbi
      where pbi.batch_id = v_batch.id) <> p_cutting_total then
    raise exception 'CUTTING_ITEM_TOTAL_MISMATCH';
  end if;

  insert into public.riwayat_input(
    mode, brand, model, keterangan, tanggal, jam
  ) values (
    'masuk', p_brand, p_model,
    'CUTTING ' || p_batch_code || ' | ' || coalesce(p_catatan, ''),
    p_history_date, p_history_time
  ) returning * into v_history;

  insert into public.riwayat_input_item(riwayat_input_id, warna, ukuran, qty)
  select v_history.id, p_warna, x.ukuran, x.qty
  from jsonb_to_recordset(p_items) as x(ukuran text, qty integer);

  return query select v_batch.id, v_batch.batch_code;
end;
$$;

grant execute on function public.rp_create_cutting_production(text, text, text, text, integer, text, text, text, jsonb) to authenticated;
