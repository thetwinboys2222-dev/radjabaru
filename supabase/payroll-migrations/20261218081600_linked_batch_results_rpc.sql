begin;

-- Pegawai hanya boleh membaca payroll_input miliknya sendiri. Batch picker tetap
-- membutuhkan hasil tahap sebelumnya dari pegawai lain, sehingga expose agregat
-- minimal per batch dan stage tanpa nama, harga, atau detail Payroll lain.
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
  select
    data->>'production_batch_id' as production_batch_id,
    max(nullif(data->>'production_batch_code', '')) as production_batch_code,
    lower(trim(
      regexp_replace(
        regexp_replace(
          regexp_replace(coalesce(data->>'bagian', ''), '^\\s*(tim|bagian)\\s+', '', 'i'),
          'over\\s*deck',
          'overdek',
          'gi'
        ),
        'over\\s*dek',
        'overdek',
        'gi'
      )
    )) as production_stage,
    sum(
      case
        when coalesce(data->>'production_good_qty', '') ~ '^[0-9]+$'
          then (data->>'production_good_qty')::integer
        when coalesce(data->>'qty', '') ~ '^[0-9]+$'
          then (data->>'qty')::integer
        else 0
      end
    )::integer as good_qty,
    sum(
      case
        when coalesce(data->>'production_reject_qty', '') ~ '^[0-9]+$'
          then (data->>'production_reject_qty')::integer
        else 0
      end
    )::integer as reject_qty
  from public.payroll_input
  where public.rls_app_role() in ('employee', 'owner')
    and lower(coalesce(data->>'production_stage', '')) = 'linked'
    and coalesce(data->>'production_batch_id', '') <> ''
  group by
    data->>'production_batch_id',
    lower(trim(
      regexp_replace(
        regexp_replace(
          regexp_replace(coalesce(data->>'bagian', ''), '^\\s*(tim|bagian)\\s+', '', 'i'),
          'over\\s*deck',
          'overdek',
          'gi'
        ),
        'over\\s*dek',
        'overdek',
        'gi'
      )
    ));
$$;

revoke all on function public.rp_get_linked_batch_results() from public, anon;
grant execute on function public.rp_get_linked_batch_results() to authenticated;

commit;
