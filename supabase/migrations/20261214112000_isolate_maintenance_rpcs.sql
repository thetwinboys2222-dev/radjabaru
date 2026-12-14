-- Maintenance RPCs are now called only by the Owner-authenticated radja-access
-- Edge Function using service_role. Browser clients must not execute them directly.
-- No business rows are changed by this migration.
--
-- Rollback: restore EXECUTE to authenticated only after the Edge Function and
-- frontend path are reverted and re-tested:
--   grant execute on function public.fix_id_sequences() to authenticated;
--   grant execute on function public.rp_reset_linked_claims() to authenticated;

revoke execute on function public.fix_id_sequences() from authenticated, anon, public;
revoke execute on function public.rp_reset_linked_claims() from authenticated, anon, public;
