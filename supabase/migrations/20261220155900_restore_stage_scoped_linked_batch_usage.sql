begin;

-- Each linked production stage reserves its own quantity. Downstream capacity
-- is derived from completed stage results in Payroll, not by combining claims
-- across all stages in the same form group.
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
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_batch public.produksi_batch%rowtype;
  v_claim public.produksi_batch_linked_claim%rowtype;
  v_stage text;
  v_used integer;
  v_account uuid;
begin
  v_account := public.rls_access_account_id();
  if public.rls_employee_stage('LINKED') is not true or v_account is null then
    raise exception 'ACTIVE_LINKED_EMPLOYEE_REQUIRED';
  end if;

  v_stage := upper(trim(coalesce(p_production_stage, '')));
  if coalesce(p_request_id, '') = ''
    or p_qty is null
    or p_qty <= 0
    or v_stage not in (
      'JAHIT', 'OVERDEK', 'OBRAS', 'SABLON', 'BORDIR', 'FINISHING',
      'BB', 'BUANG BENANG', 'STEAM', 'AKSESORIS', 'AKSESORI', 'QC'
    )
  then
    raise exception 'INVALID_STAGE_OR_REQUEST';
  end if;

  if not (
    lower(v_stage) = any(
      regexp_split_to_array(
        regexp_replace(
          lower(coalesce(public.rls_employee_profile()->>'bagian', '')),
          '^(bagian|tim)\s+',
          '',
          'i'
        ),
        '\s*\+\s*'
      )
    )
  ) then
    raise exception 'EMPLOYEE_STAGE_MISMATCH';
  end if;

  if v_stage in ('JAHIT', 'OVERDEK', 'OBRAS')
    and lower(public.rls_employee_profile()->>'kelompok_form') <> 'primary'
  then
    raise exception 'PRIMARY_STAGE_REQUIRED';
  end if;

  if v_stage in (
    'SABLON', 'BORDIR', 'FINISHING', 'BB', 'BUANG BENANG', 'STEAM',
    'AKSESORIS', 'AKSESORI', 'QC'
  )
    and lower(public.rls_employee_profile()->>'kelompok_form') <> 'secondary'
  then
    raise exception 'SECONDARY_STAGE_REQUIRED';
  end if;

  select * into v_batch
  from public.produksi_batch
  where id = p_batch_id
  for update;
  if not found then raise exception 'BATCH_NOT_FOUND'; end if;

  select * into v_claim
  from public.produksi_batch_linked_claim
  where request_id = p_request_id
  for update;
  if found then
    if v_claim.actor_id <> v_account
      or v_claim.batch_id <> p_batch_id
      or v_claim.qty <> p_qty
      or upper(trim(v_claim.production_stage)) <> v_stage
    then
      raise exception 'RESERVATION_REQUEST_REUSED';
    end if;
    select coalesce(sum(qty), 0)::integer into v_used
    from public.produksi_batch_linked_claim
    where batch_id = p_batch_id
      and upper(trim(production_stage)) = v_stage;
    return query select true, greatest(0, v_batch.cutting_total - v_used);
    return;
  end if;

  select coalesce(sum(qty), 0)::integer into v_used
  from public.produksi_batch_linked_claim
  where batch_id = p_batch_id
    and upper(trim(production_stage)) = v_stage;
  v_used := greatest(v_used, greatest(coalesce(p_known_used, 0), 0));
  if v_used + p_qty > v_batch.cutting_total then
    raise exception 'BATCH_QTY_EXCEEDED:%:%', v_batch.cutting_total - v_used, v_batch.cutting_total;
  end if;

  insert into public.produksi_batch_linked_claim(
    request_id, batch_id, qty, production_stage, actor_id
  ) values (
    p_request_id, p_batch_id, p_qty, v_stage, v_account
  );
  return query select true, greatest(0, v_batch.cutting_total - v_used - p_qty);
end;
$$;

revoke all on function public.rp_reserve_linked_batch(text, bigint, integer, integer, text) from public, anon;
grant execute on function public.rp_reserve_linked_batch(text, bigint, integer, integer, text) to authenticated;

commit;
