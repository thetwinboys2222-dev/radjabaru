-- Replace the legacy allow-all order policies with role-scoped access.
-- The application role helper is provisioned by supabase/access/rls_inventory.sql,
-- which must run before migrations that reference it.
ALTER TABLE public.produksi_orders ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.produksi_orders FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.produksi_orders TO authenticated;

DROP POLICY IF EXISTS "ord insert" ON public.produksi_orders;
DROP POLICY IF EXISTS "ord read" ON public.produksi_orders;
DROP POLICY IF EXISTS "ord update" ON public.produksi_orders;
DROP POLICY IF EXISTS "ord delete" ON public.produksi_orders;
DROP POLICY IF EXISTS rls_owner_all ON public.produksi_orders;
DROP POLICY IF EXISTS rls_orders_buyer_select ON public.produksi_orders;
DROP POLICY IF EXISTS rls_orders_buyer_insert ON public.produksi_orders;

CREATE POLICY rls_owner_all ON public.produksi_orders
  FOR ALL TO authenticated
  USING (public.rls_app_role() = 'owner')
  WITH CHECK (public.rls_app_role() = 'owner');

CREATE POLICY rls_orders_buyer_select ON public.produksi_orders
  FOR SELECT TO authenticated
  USING (public.rls_app_role() = 'buyer');

CREATE POLICY rls_orders_buyer_insert ON public.produksi_orders
  FOR INSERT TO authenticated
  WITH CHECK (public.rls_app_role() = 'buyer');
