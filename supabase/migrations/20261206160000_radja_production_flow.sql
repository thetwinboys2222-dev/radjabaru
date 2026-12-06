-- RADJA: alur Cutting -> Jahit -> Packing
-- Cutting menjadi sumber stok awal. Jahit tidak mengubah stok.
-- Packing melakukan koreksi final melalui riwayat_input mode retur.

create table if not exists public.produksi_batch (
  id bigint generated always as identity primary key,
  batch_code text unique not null,
  brand text not null,
  model text not null,
  warna text not null default 'UMUM',
  status text not null default 'cutting',
  cutting_total integer not null default 0 check (cutting_total >= 0),
  jahit_baik integer not null default 0 check (jahit_baik >= 0),
  jahit_retur integer not null default 0 check (jahit_retur >= 0),
  packing_total integer,
  catatan text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.produksi_batch_item (
  id bigint generated always as identity primary key,
  batch_id bigint not null references public.produksi_batch(id) on delete cascade,
  ukuran text not null,
  qty_cutting integer not null check (qty_cutting > 0),
  qty_final integer,
  retur_jahit integer not null default 0 check (retur_jahit >= 0),
  retur_packing integer not null default 0 check (retur_packing >= 0),
  catatan text,
  unique(batch_id, ukuran)
);

create table if not exists public.produksi_jahit_log (
  id bigint generated always as identity primary key,
  batch_id bigint not null references public.produksi_batch(id) on delete cascade,
  qty_baik integer not null default 0 check (qty_baik >= 0),
  qty_retur integer not null default 0 check (qty_retur >= 0),
  keterangan text,
  created_at timestamptz not null default now()
);

alter table public.produksi_batch enable row level security;
alter table public.produksi_batch_item enable row level security;
alter table public.produksi_jahit_log enable row level security;
drop policy if exists "produksi batch all" on public.produksi_batch;
drop policy if exists "produksi batch item all" on public.produksi_batch_item;
drop policy if exists "produksi jahit all" on public.produksi_jahit_log;
create policy "produksi batch all" on public.produksi_batch for all using (true) with check (true);
create policy "produksi batch item all" on public.produksi_batch_item for all using (true) with check (true);
create policy "produksi jahit all" on public.produksi_jahit_log for all using (true) with check (true);

do $$
begin
  begin alter publication supabase_realtime add table public.produksi_batch; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.produksi_batch_item; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.produksi_jahit_log; exception when duplicate_object then null; end;
end $$;
