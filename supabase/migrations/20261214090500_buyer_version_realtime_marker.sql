begin;

-- BEGIN RADJA VERSION-ONLY REALTIME MARKER
create table if not exists public.radja_realtime_marker (
  marker_id smallint primary key default 1 check (marker_id = 1),
  version bigint not null default 1 check (version > 0),
  updated_at timestamptz not null default clock_timestamp()
);

insert into public.radja_realtime_marker (marker_id, version)
values (1, 1)
on conflict (marker_id) do nothing;

alter table public.radja_realtime_marker enable row level security;
revoke all on public.radja_realtime_marker from public, anon, authenticated;
grant select on public.radja_realtime_marker to authenticated;
drop policy if exists rls_realtime_marker_signal_read on public.radja_realtime_marker;
create policy rls_realtime_marker_signal_read on public.radja_realtime_marker
  for select to authenticated
  using (
    marker_id = 1
    and public.rls_app_role() in ('owner', 'buyer', 'employee')
  );

create or replace function public.bump_radja_realtime_marker()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  update public.radja_realtime_marker
     set version = version + 1,
         updated_at = clock_timestamp()
   where marker_id = 1;
  return null;
end;
$$;
revoke all on function public.bump_radja_realtime_marker() from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array[
    'brand', 'model', 'warna', 'ukuran',
    'riwayat_input', 'riwayat_input_item',
    'pesanan_produk_meta', 'pesanan_brand_meta',
    'transaksi', 'transaksi_item', 'produksi_orders'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists rp_version_marker_%I on public.%I', t, t);
      execute format(
        'create trigger rp_version_marker_%I after insert or update or delete on public.%I for each statement execute function public.bump_radja_realtime_marker()',
        t, t
      );
    end if;
  end loop;
end;
$$;

do $$
begin
  begin
    alter publication supabase_realtime add table public.radja_realtime_marker;
  exception when duplicate_object then
    null;
  end;
end;
$$;
-- END RADJA VERSION-ONLY REALTIME MARKER

commit;
