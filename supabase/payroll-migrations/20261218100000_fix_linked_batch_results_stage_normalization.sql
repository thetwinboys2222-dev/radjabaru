begin;

-- Normalize the employee's Payroll section into a stable production stage.
-- POSIX character classes avoid SQL-string/backslash escaping differences.
create or replace function public.rp_get_linked_batch_results()
returns table (
  production_batch_id text,
  production_batch_code text,
  production_stage text,
  good_qty integer,
  reject_qty integer
)
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  with linked_inputs as (
    select
      data,
      data->>'production_batch_id' as batch_id,
      nullif(data->>'production_batch_code', '') as batch_code,
      lower(trim(
        regexp_replace(
          regexp_replace(
            regexp_replace(
              coalesce(data->>'bagian', ''),
              '^(tim|bagian)[[:space:]]+',
              '',
              'i'
            ),
            'over[[:space:]]*deck',
            'overdek',
            'gi'
          ),
          'over[[:space:]]*dek',
          'overdek',
          'gi'
        )
      )) as stage
    from public.payroll_input
    where public.rls_app_role() in ('employee', 'owner')
      and lower(coalesce(data->>'production_stage', '')) = 'linked'
      and coalesce(data->>'production_batch_id', '') <> ''
  )
  select
    batch_id,
    max(batch_code),
    stage,
    sum(
      case
        when coalesce(data->>'production_good_qty', '') ~ '^[0-9]+$'
          then (data->>'production_good_qty')::integer
        when coalesce(data->>'qty', '') ~ '^[0-9]+$'
          then (data->>'qty')::integer
        else 0
      end
    )::integer,
    sum(
      case
        when coalesce(data->>'production_reject_qty', '') ~ '^[0-9]+$'
          then (data->>'production_reject_qty')::integer
        else 0
      end
    )::integer
  from linked_inputs
  group by batch_id, stage;
$$;

revoke all on function public.rp_get_linked_batch_results() from public, anon;
grant execute on function public.rp_get_linked_batch_results() to authenticated;

commit;
