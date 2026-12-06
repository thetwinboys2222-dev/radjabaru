-- Data Payroll production memakai ID string, bukan sequence bigint.
DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'payroll_master',
    'payroll_harga',
    'payroll_input',
    'payroll_pinjaman',
    'payroll_bayar',
    'tambahan'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN id DROP IDENTITY IF EXISTS', table_name);
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN id TYPE text USING id::text', table_name);
  END LOOP;
END $$;
