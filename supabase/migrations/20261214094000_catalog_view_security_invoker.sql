-- Production security hardening — phase 2
-- Scope: make the authenticated model catalog honor base-table RLS.
-- Public catalog views are intentionally unchanged in this phase.

begin;

-- The two Owner ALL policies on model were semantically identical.
drop policy if exists rls_model_owner_all on public.model;

-- Preserve the existing catalog behavior for signed-in Employee and Buyer roles
-- while allowing the view to run with the caller's RLS context.
drop policy if exists rls_model_catalog_employee_read on public.model;
create policy rls_model_catalog_employee_read
  on public.model
  for select
  to authenticated
  using (public.rls_app_role() = 'employee');

drop policy if exists rls_model_catalog_buyer_read on public.model;
create policy rls_model_catalog_buyer_read
  on public.model
  for select
  to authenticated
  using (
    public.rls_app_role() = 'buyer'
    and exists (
      select 1
      from public.pesanan_brand_meta pbm
      where pbm.brand_id = model.brand_id
        and pbm.aktif is true
    )
  );

-- The view remains a restricted projection, but no longer bypasses base-table RLS.
alter view public.radja_model_catalog
  set (security_invoker = true);

commit;
