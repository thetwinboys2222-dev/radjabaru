-- Pesanan product images are public for catalogue display, while mutations
-- are restricted to active Owner sessions issued by radja-access.
insert into storage.buckets (id, name, public)
values ('gambar-pesanan', 'gambar-pesanan', true)
on conflict (id) do update
set public = excluded.public;

drop policy if exists radja_pesanan_images_public_read on storage.objects;
create policy radja_pesanan_images_public_read
  on storage.objects
  for select
  to public
  using (bucket_id = 'gambar-pesanan');

drop policy if exists radja_pesanan_images_owner_insert on storage.objects;
create policy radja_pesanan_images_owner_insert
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'gambar-pesanan'
    and public.rls_app_role() = 'owner'
  );

drop policy if exists radja_pesanan_images_owner_update on storage.objects;
create policy radja_pesanan_images_owner_update
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'gambar-pesanan'
    and public.rls_app_role() = 'owner'
  )
  with check (
    bucket_id = 'gambar-pesanan'
    and public.rls_app_role() = 'owner'
  );

drop policy if exists radja_pesanan_images_owner_delete on storage.objects;
create policy radja_pesanan_images_owner_delete
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'gambar-pesanan'
    and public.rls_app_role() = 'owner'
  );
