-- RADJA: hapus harga payroll lama berbasis pekerjaan.
-- Harga baru menggunakan data.model dari variasi Inventory.
-- Data tambahan payroll tetap dipertahankan.

do $$
begin
  if to_regclass('public.payroll_harga') is not null then
    delete from public.payroll_harga
    where coalesce(data->>'type', '') not in ('tambahan', 'tambahan_item')
      and nullif(trim(data->>'model'), '') is null;
  end if;
end $$;
