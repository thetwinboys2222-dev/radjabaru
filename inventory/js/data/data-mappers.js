/* Radja Production - database row -> application state mappers */
(function (global) {
    'use strict';

    function mapMasterData(target, rows) {
        const source = rows || {};
        target.vendor = (source.vendor || []).map((x) => ({
            id: x.id,
            nama: x.nama,
            telp: x.telp || '',
        }));
        target.brand = (source.brand || []).map((x) => ({
            id: x.id,
            nama: x.nama,
        }));
        target.model = (source.model || []).map((x) => ({
            id: x.id,
            brandId: x.brand_id,
            brandNama: x.brand?.nama || x.brand_nama || '',
            nama: x.nama,
            harga: x.harga || 0,
            hargaModal: x.harga_modal || 0,
        }));
        target.warna = (source.warna || []).map((x) => ({
            id: x.id,
            nama: x.nama,
            kode: x.kode,
        }));
        target.ukuran = (source.ukuran || []).map((x) => ({
            id: x.id,
            nama: x.nama,
        }));
        return target;
    }

    function mapInputHistory(headers, items) {
        const itemsByHeader = groupBy(items, 'riwayat_input_id');
        return [...(headers || [])]
            .sort((a, b) => b.id - a.id)
            .map((row) => ({
                id: row.id,
                mode: row.mode,
                sumber: row.sumber || '',
                brand: row.brand,
                model: row.model,
                keterangan: row.keterangan || '',
                tanggal: row.tanggal,
                jam: row.jam,
                items: (itemsByHeader.get(row.id) || []).map((item) => ({
                    id: item.id,
                    warna: item.warna,
                    ukuran: item.ukuran,
                    qty: item.qty,
                })),
            }));
    }

    function mapTransactions(headers, items) {
        const itemsByHeader = groupBy(items, 'transaksi_id');
        return [...(headers || [])]
            .sort((a, b) => b.id - a.id)
            .map((row) => ({
                id: row.id,
                vendor: row.vendor,
                brand: row.brand,
                model: row.model,
                harga: row.harga || 0,
                hargaModal: row.harga_modal || 0,
                status: row.status,
                orderCode: row.order_code || null,
                tanggal: row.tanggal,
                jam: row.jam,
                items: (itemsByHeader.get(row.id) || []).map((item) => ({
                    id: item.id,
                    warna: item.warna,
                    ukuran: item.ukuran,
                    qty: item.qty,
                    ssk: item.ssk,
                })),
            }));
    }

    function mapSettlements(rows) {
        return [...(rows || [])]
            .sort((a, b) => b.id - a.id)
            .map((row) => ({
                id: row.id,
                transaksi_id: row.transaksi_id,
                vendor: row.vendor,
                jumlah: row.jumlah || 0,
                keterangan: row.keterangan || '',
                tanggal: row.tanggal,
                jam: row.jam,
            }));
    }

    function mapPartialPayments(rows) {
        return [...(rows || [])]
            .sort((a, b) => b.id - a.id)
            .map((row) => ({
                id: row.id,
                vendor: row.vendor,
                jumlah_bayar: row.jumlah_bayar || 0,
                total_tagihan: row.total_tagihan || 0,
                sisa: row.sisa || 0,
                keterangan: row.keterangan || '',
                tanggal: row.tanggal,
                jam: row.jam,
            }));
    }

    function groupBy(rows, key) {
        return (rows || []).reduce((groups, row) => {
            const groupKey = row && row[key];
            if (!groups.has(groupKey)) groups.set(groupKey, []);
            groups.get(groupKey).push(row);
            return groups;
        }, new Map());
    }

    global.RPDataMappers = {
        mapMasterData,
        mapInputHistory,
        mapTransactions,
        mapSettlements,
        mapPartialPayments,
    };
})(window);
