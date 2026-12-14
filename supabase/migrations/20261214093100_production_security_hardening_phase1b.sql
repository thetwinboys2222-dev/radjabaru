-- Production security hardening — phase 1b
-- Corrects PUBLIC inheritance for privileged RPCs.

begin;

revoke execute on function public.rp_create_cutting_production(text, text, text, text, integer, text, text, text, jsonb) from public, anon;
revoke execute on function public.rp_record_jahit_production(bigint, integer, integer, text) from public, anon;
revoke execute on function public.rp_record_packing_production(bigint, integer, jsonb, boolean, text, text, text, text) from public, anon;
revoke execute on function public.radja_pesanan_stock_summary() from public, anon;
revoke execute on function public.rls_app_role() from public, anon;

commit;
