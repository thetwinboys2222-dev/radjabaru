-- Pemakaian hasil Cutting harus terpisah per proses/bagian.
-- Contoh: 300 Overdek dan 300 Obras pada batch Cutting 300 adalah dua
-- pemakaian yang sah karena keduanya mengerjakan proses yang berbeda.

alter table public.produksi_batch_linked_claim
  add column if not exists production_stage text not null default 'UNKNOWN';

create index if not exists produksi_batch_linked_claim_stage_idx
  on public.produksi_batch_linked_claim(batch_id, production_stage);

drop function if exists public.rp_reserve_linked_batch(text, bigint, integer, integer);

create or replace function public.rp_reserve_linked_batch(
  p_request_id text,
  p_batch_id bigint,
  p_qty integer,
  p_known_used integer default 0,
  p_production_stage text default null
)
returns table(accepted boolean, remaining integer)
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_batch public.produksi_batch%rowtype;
  v_claim public.produksi_batch_linked_claim%rowtype;
  v_stage text := upper(trim(coalesce(p_production_stage, 'UNKNOWN')));
  v_used integer;
begin
  if coalesce(p_request_id, '') = '' or p_qty <= 0 or v_stage = 'UNKNOWN' then
    raise exception 'INVALID_BATCH_RESERVATION';
  end if;

  select * into v_batch
  from public.produksi_batch
  where id = p_batch_id
  for update;

  if not found then raise exception 'BATCH_NOT_FOUND'; end if;

  select * into v_claim
  from public.produksi_batch_linked_claim
  where request_id = p_request_id;
  if found then
    if v_claim.batch_id <> p_batch_id or v_claim.qty <> p_qty
       or upper(trim(coalesce(v_claim.production_stage, 'UNKNOWN'))) <> v_stage then
      raise exception 'RESERVATION_REQUEST_REUSED';
    end if;
    select coalesce(sum(qty), 0)::integer into v_used
    from public.produksi_batch_linked_claim
    where batch_id = p_batch_id and upper(trim(production_stage)) = v_stage;
    return query select true, greatest(0, v_batch.cutting_total - v_used);
    return;
  end if;

  -- Legacy claims tanpa stage tetap dihitung sebagai UNKNOWN saja. Dengan
  -- demikian claim lama tidak mengurangi kuota proses seperti Overdek/Obras.
  select coalesce(sum(qty), 0)::integer into v_used
  from public.produksi_batch_linked_claim
  where batch_id = p_batch_id and upper(trim(coalesce(production_stage, 'UNKNOWN'))) = v_stage;
  if v_stage = 'UNKNOWN' then
    v_used := greatest(v_used, greatest(coalesce(p_known_used, 0), 0));
  end if;

  if v_used + p_qty > v_batch.cutting_total then
    raise exception 'BATCH_QTY_EXCEEDED:%:%', v_batch.cutting_total - v_used, v_batch.cutting_total;
  end if;

  insert into public.produksi_batch_linked_claim(request_id, batch_id, qty, production_stage)
  values (p_request_id, p_batch_id, p_qty, v_stage);

  return query select true, greatest(0, v_batch.cutting_total - v_used - p_qty);
end;
$$;

grant execute on function public.rp_reserve_linked_batch(text, bigint, integer, integer, text) to anon, authenticated;
