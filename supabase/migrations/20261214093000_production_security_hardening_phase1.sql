-- Production security hardening — phase 1
-- Scope: remove anonymous execution from privileged RPCs and cover existing FKs.
-- No business rows are changed.

begin;

-- These RPCs mutate production/inventory state and must never be callable by anon.
revoke execute on function public.rp_create_cutting_production(text, text, text, text, integer, text, text, text, jsonb) from anon;
revoke execute on function public.rp_record_jahit_production(bigint, integer, integer, text) from anon;
revoke execute on function public.rp_record_packing_production(bigint, integer, jsonb, boolean, text, text, text, text) from anon;

-- This RPC exposes stock/order summaries and is intended for signed-in app roles only.
revoke execute on function public.radja_pesanan_stock_summary() from anon;

-- Role helpers are internal authorization helpers, not public API endpoints.
revoke execute on function public.rls_app_role() from anon;

-- Cover foreign keys identified by the database advisor.
create index if not exists model_brand_id_idx
  on public.model (brand_id);

create index if not exists pelunasan_transaksi_id_idx
  on public.pelunasan (transaksi_id);

create index if not exists produksi_jahit_log_batch_id_idx
  on public.produksi_jahit_log (batch_id);

create index if not exists riwayat_input_item_riwayat_input_id_idx
  on public.riwayat_input_item (riwayat_input_id);

create index if not exists transaksi_item_transaksi_id_idx
  on public.transaksi_item (transaksi_id);

commit;
