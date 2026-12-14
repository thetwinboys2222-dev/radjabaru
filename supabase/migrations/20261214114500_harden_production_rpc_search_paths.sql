-- Harden SECURITY DEFINER production RPC search paths.
-- No grants and no business rows are changed.
-- Rollback: ALTER FUNCTION each signature SET search_path = public;
begin;

alter function public.rp_create_cutting_production(
  text, text, text, text, integer, text, text, text, jsonb
) set search_path = pg_catalog, public, pg_temp;

alter function public.rp_record_jahit_production(
  bigint, integer, integer, text
) set search_path = pg_catalog, public, pg_temp;

alter function public.rp_record_packing_production(
  bigint, integer, jsonb, boolean, text, text, text, text
) set search_path = pg_catalog, public, pg_temp;

commit;
