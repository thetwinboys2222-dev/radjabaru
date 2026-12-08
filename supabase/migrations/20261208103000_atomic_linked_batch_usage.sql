-- Atomic reservation for work performed by batch-linked sections
-- (Overdek, Obras, Sablon, Bordir, Finishing).

alter table public.produksi_batch
  add column if not exists linked_used integer not null default 0;

alter table public.produksi_batch
  drop constraint if exists produksi_batch_linked_used_check;
alter table public.produksi_batch
  add constraint produksi_batch_linked_used_check check (linked_used >= 0);

create table if not exists public.produksi_batch_linked_claim (
  request_id text primary key,
  batch_id bigint not null references public.produksi_batch(id) on delete cascade,
  qty integer not null check (qty > 0),
  created_at timestamptz not null default now()
);

alter table public.produksi_batch_linked_claim enable row level security;
drop policy if exists "produksi linked claim all" on public.produksi_batch_linked_claim;
create policy "produksi linked claim all"
  on public.produksi_batch_linked_claim for all using (true) with check (true);

create or replace function public.rp_reserve_linked_batch(
  p_request_id text,
  p_batch_id bigint,
  p_qty integer,
  p_known_used integer default 0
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
  v_used integer;
begin
  if coalesce(p_request_id, '') = '' or p_qty <= 0 then
    raise exception 'INVALID_BATCH_RESERVATION';
  end if;

  -- The row lock makes two phones reserving the same batch serialize here.
  select * into v_batch
  from public.produksi_batch
  where id = p_batch_id
  for update;

  if not found then
    raise exception 'BATCH_NOT_FOUND';
  end if;

  -- Idempotent retry: the same payroll request must never consume twice.
  select * into v_claim
  from public.produksi_batch_linked_claim
  where request_id = p_request_id;
  if found then
    if v_claim.batch_id <> p_batch_id or v_claim.qty <> p_qty then
      raise exception 'RESERVATION_REQUEST_REUSED';
    end if;
    return query select true, greatest(0, v_batch.cutting_total - v_batch.linked_used);
    return;
  end if;

  -- p_known_used seeds batches created before this migration. After the first
  -- reservation, linked_used is the authoritative server-side counter.
  v_used := greatest(coalesce(v_batch.linked_used, 0), greatest(coalesce(p_known_used, 0), 0));
  if v_used + p_qty > v_batch.cutting_total then
    raise exception 'BATCH_QTY_EXCEEDED:%:%', v_batch.cutting_total - v_used, v_batch.cutting_total;
  end if;

  update public.produksi_batch
  set linked_used = v_used + p_qty,
      updated_at = now()
  where id = p_batch_id;

  insert into public.produksi_batch_linked_claim(request_id, batch_id, qty)
  values (p_request_id, p_batch_id, p_qty);

  return query select true, greatest(0, v_batch.cutting_total - v_used - p_qty);
end;
$$;

create or replace function public.rp_release_linked_batch(
  p_request_id text,
  p_batch_id bigint
)
returns boolean
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_claim public.produksi_batch_linked_claim%rowtype;
begin
  select * into v_claim
  from public.produksi_batch_linked_claim
  where request_id = p_request_id and batch_id = p_batch_id
  for update;
  if not found then return false; end if;

  delete from public.produksi_batch_linked_claim where request_id = p_request_id;
  update public.produksi_batch
  set linked_used = greatest(0, linked_used - v_claim.qty), updated_at = now()
  where id = p_batch_id;
  return true;
end;
$$;

grant execute on function public.rp_reserve_linked_batch(text, bigint, integer, integer) to anon, authenticated;
grant execute on function public.rp_release_linked_batch(text, bigint) to anon, authenticated;
