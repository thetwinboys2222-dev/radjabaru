-- RPC yang dipakai aplikasi Inventory.
-- Semua fungsi hanya memakai tabel public dan dapat dipanggil oleh client publishable.

CREATE OR REPLACE FUNCTION public.rp_get_dashboard_totals()
RETURNS TABLE(masuk bigint, retur bigint, keluar bigint, total_model bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    COALESCE((SELECT SUM(rii.qty)::bigint FROM riwayat_input ri JOIN riwayat_input_item rii ON rii.riwayat_input_id = ri.id WHERE COALESCE(ri.mode, 'masuk') <> 'retur'), 0),
    COALESCE((SELECT SUM(rii.qty)::bigint FROM riwayat_input ri JOIN riwayat_input_item rii ON rii.riwayat_input_id = ri.id WHERE ri.mode = 'retur'), 0),
    COALESCE((SELECT SUM(ti.qty)::bigint FROM transaksi_item ti), 0),
    COALESCE((SELECT COUNT(*)::bigint FROM model), 0);
$$;

CREATE OR REPLACE FUNCTION public.rp_get_stock_by_variant()
RETURNS TABLE(brand text, model text, warna text, ukuran text, stok_bersih bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT brand, model, warna, ukuran, stok::bigint
  FROM v_stok_ringkas;
$$;

CREATE OR REPLACE FUNCTION public.rp_get_beban_total(p_dari text DEFAULT NULL, p_sampai text DEFAULT NULL)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(SUM(nominal), 0)::numeric
  FROM beban_operasional
  WHERE (p_dari IS NULL OR tanggal >= p_dari)
    AND (p_sampai IS NULL OR tanggal <= p_sampai);
$$;

CREATE OR REPLACE FUNCTION public.cleanup_transaksi_kosong(p_trx_id bigint)
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
  DELETE FROM transaksi t
  WHERE t.id = p_trx_id
    AND COALESCE(t.status, 'kredit') <> 'lunas'
    AND NOT EXISTS (
      SELECT 1 FROM transaksi_item ti WHERE ti.transaksi_id = t.id
    );
$$;

GRANT EXECUTE ON FUNCTION public.rp_get_dashboard_totals() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rp_get_stock_by_variant() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rp_get_beban_total(text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_transaksi_kosong(bigint) TO anon, authenticated;
