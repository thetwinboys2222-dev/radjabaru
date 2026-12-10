-- Include pengaturan so a full Inventory reset restarts every identity sequence at 1.
-- This migration changes only the sequence helper; it does not alter table policies or RLS.
CREATE OR REPLACE FUNCTION public.fix_id_sequences()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
BEGIN
    PERFORM pg_catalog.setval(pg_catalog.pg_get_serial_sequence('public.vendor', 'id')::regclass, COALESCE((SELECT MAX(id) FROM public.vendor), 1), EXISTS (SELECT 1 FROM public.vendor));
    PERFORM pg_catalog.setval(pg_catalog.pg_get_serial_sequence('public.brand', 'id')::regclass, COALESCE((SELECT MAX(id) FROM public.brand), 1), EXISTS (SELECT 1 FROM public.brand));
    PERFORM pg_catalog.setval(pg_catalog.pg_get_serial_sequence('public.warna', 'id')::regclass, COALESCE((SELECT MAX(id) FROM public.warna), 1), EXISTS (SELECT 1 FROM public.warna));
    PERFORM pg_catalog.setval(pg_catalog.pg_get_serial_sequence('public.ukuran', 'id')::regclass, COALESCE((SELECT MAX(id) FROM public.ukuran), 1), EXISTS (SELECT 1 FROM public.ukuran));
    PERFORM pg_catalog.setval(pg_catalog.pg_get_serial_sequence('public.model', 'id')::regclass, COALESCE((SELECT MAX(id) FROM public.model), 1), EXISTS (SELECT 1 FROM public.model));
    PERFORM pg_catalog.setval(pg_catalog.pg_get_serial_sequence('public.riwayat_input', 'id')::regclass, COALESCE((SELECT MAX(id) FROM public.riwayat_input), 1), EXISTS (SELECT 1 FROM public.riwayat_input));
    PERFORM pg_catalog.setval(pg_catalog.pg_get_serial_sequence('public.riwayat_input_item', 'id')::regclass, COALESCE((SELECT MAX(id) FROM public.riwayat_input_item), 1), EXISTS (SELECT 1 FROM public.riwayat_input_item));
    PERFORM pg_catalog.setval(pg_catalog.pg_get_serial_sequence('public.transaksi', 'id')::regclass, COALESCE((SELECT MAX(id) FROM public.transaksi), 1), EXISTS (SELECT 1 FROM public.transaksi));
    PERFORM pg_catalog.setval(pg_catalog.pg_get_serial_sequence('public.transaksi_item', 'id')::regclass, COALESCE((SELECT MAX(id) FROM public.transaksi_item), 1), EXISTS (SELECT 1 FROM public.transaksi_item));
    PERFORM pg_catalog.setval(pg_catalog.pg_get_serial_sequence('public.pelunasan', 'id')::regclass, COALESCE((SELECT MAX(id) FROM public.pelunasan), 1), EXISTS (SELECT 1 FROM public.pelunasan));
    PERFORM pg_catalog.setval(pg_catalog.pg_get_serial_sequence('public.bayar_sebagian', 'id')::regclass, COALESCE((SELECT MAX(id) FROM public.bayar_sebagian), 1), EXISTS (SELECT 1 FROM public.bayar_sebagian));
    PERFORM pg_catalog.setval(pg_catalog.pg_get_serial_sequence('public.beban_operasional', 'id')::regclass, COALESCE((SELECT MAX(id) FROM public.beban_operasional), 1), EXISTS (SELECT 1 FROM public.beban_operasional));
    PERFORM pg_catalog.setval(pg_catalog.pg_get_serial_sequence('public.produksi_orders', 'id')::regclass, COALESCE((SELECT MAX(id) FROM public.produksi_orders), 1), EXISTS (SELECT 1 FROM public.produksi_orders));
    PERFORM pg_catalog.setval(pg_catalog.pg_get_serial_sequence('public.produksi_batch', 'id')::regclass, COALESCE((SELECT MAX(id) FROM public.produksi_batch), 1), EXISTS (SELECT 1 FROM public.produksi_batch));
    PERFORM pg_catalog.setval(pg_catalog.pg_get_serial_sequence('public.produksi_batch_item', 'id')::regclass, COALESCE((SELECT MAX(id) FROM public.produksi_batch_item), 1), EXISTS (SELECT 1 FROM public.produksi_batch_item));
    PERFORM pg_catalog.setval(pg_catalog.pg_get_serial_sequence('public.produksi_jahit_log', 'id')::regclass, COALESCE((SELECT MAX(id) FROM public.produksi_jahit_log), 1), EXISTS (SELECT 1 FROM public.produksi_jahit_log));
    PERFORM pg_catalog.setval(pg_catalog.pg_get_serial_sequence('public.pengaturan', 'id')::regclass, COALESCE((SELECT MAX(id) FROM public.pengaturan), 1), EXISTS (SELECT 1 FROM public.pengaturan));
END;
$fn$;

GRANT EXECUTE ON FUNCTION public.fix_id_sequences() TO anon, authenticated;
