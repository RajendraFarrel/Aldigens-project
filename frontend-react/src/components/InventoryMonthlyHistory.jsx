import React, { useMemo, useState } from 'react';
import {
  Calendar, ChevronRight, FileText, History, List, Printer,
} from 'lucide-react';
import {
  fmtDateTime, fmtQty, sumQtyByUnit,
  printAldigensDocument, makeReportNumber, getCurrentUserName,
} from '../utils/printAldigensDocument';

/**
 * Helper tanggal & bulan Bahasa Indonesia — meniru pola modul Sales
 * (SalesReceipt.jsx / SalesOrder.jsx). Tidak pernah memakai konversi UTC
 * sehingga tanggal tidak bergeser.
 */
export const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

/** Tanggal bersih 'YYYY-MM-DD' dari elemen transaksi (tanpa UTC shift). */
export const extractCleanDate = (item) => {
  const raw = String(
    item?.transaction_time || item?.date || item?.created_at || ''
  ).trim();
  if (!raw) return '';
  const m = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1];
  return raw.includes('T') ? raw.split('T')[0] : raw.slice(0, 10);
};

/** 'YYYY-MM-DD...' -> { year, month, key: 'YYYY-MM' } atau null. */
export const extractYearMonth = (value) => {
  const m = String(value || '').match(/^(\d{4})-(\d{2})/);
  if (!m) return null;
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  return { year: Number(m[1]), month, key: `${m[1]}-${m[2]}` };
};

/** 'YYYY-MM' -> 'Oktober 2026'. */
export const formatMonthLabel = (ymKey) => {
  const parsed = extractYearMonth(ymKey);
  if (!parsed) return ymKey;
  return `${MONTHS_ID[parsed.month - 1]} ${parsed.year}`;
};

/* Warna & label per jenis mutasi — selaras dengan halaman InventoryTransactions. */
const TYPE_BADGE = {
  MASUK: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300',
  KELUAR: 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300',
  TRANSFER: 'bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300',
  ADJUSTMENT: 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200',
};
const badgeFor = (type) => TYPE_BADGE[type] || 'bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200';

const typeLabel = (t) => {
  if (t?.transaction_type !== 'TRANSFER') return t?.transaction_type || '-';
  return t.transfer_direction === 'IN'
    ? 'TRANSFER (MASUK)'
    : t.transfer_direction === 'OUT'
      ? 'TRANSFER (KELUAR)'
      : 'TRANSFER';
};

/** Ringkasan qty per satuan untuk baris-baris satu jenis mutasi (campur satuan aman). */
const qtySummary = (rows, type) =>
  sumQtyByUnit(
    rows.filter((r) => r.transaction_type === type),
    (r) => r.quantity,
    (r) => r.product?.unit || '-'
  ).map((s) => s.value).join(', ') || '0';

/**
 * Tab/mode switcher + tampilan "History Per Bulan" untuk modul Inventory.
 * Additive: halaman pemanggil tetap mengurus daftar & filter existing.
 */
export default function InventoryMonthlyHistory({
  transactions = [],
  monthFilter = 'ALL',
  onMonthFilterChange = () => { },
  activeTab = 'list',
  onTabChange = () => { },
  listTitle = 'Riwayat Transaksi',
  listCount = 0,
  children,
}) {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;

  const [selectedHistoryYear, setSelectedHistoryYear] = useState(currentYear);
  const [expandedHistoryMonthKey, setExpandedHistoryMonthKey] = useState(null);

  /* Opsi dropdown bulan dari data transaksi yang sudah diambil. */
  const availableMonthOptions = useMemo(() => {
    const set = new Set();
    transactions.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) set.add(ym.key);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [transactions]);

  const filteredTransactions = useMemo(() => {
    if (monthFilter === 'ALL') return transactions;
    return transactions.filter((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      return ym?.key === monthFilter;
    });
  }, [transactions, monthFilter]);

  /* Pemilih tahun: tahun berjalan + tahun lain yang ada datanya. */
  const availableYears = useMemo(() => {
    const years = new Set([currentYear]);
    transactions.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) years.add(ym.year);
    });
    return Array.from(years).sort((a, b) => b - a);
  }, [transactions, currentYear]);

  /* Rekap bulan menurun dari bulan berjalan/maksimal bulan di tahun tersebut ke Januari. */
  const monthlyHistoryRecords = useMemo(() => {
    const maxMonth = selectedHistoryYear === currentYear ? currentMonth : 12;
    const grouped = new Map();

    transactions.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (!ym || ym.year !== selectedHistoryYear) return;
      if (!grouped.has(ym.key)) grouped.set(ym.key, []);
      grouped.get(ym.key).push(item);
    });

    const records = [];
    for (let m = maxMonth; m >= 1; m -= 1) {
      const key = `${selectedHistoryYear}-${String(m).padStart(2, '0')}`;
      const list = grouped.get(key) || [];

      records.push({
        key,
        month: m,
        year: selectedHistoryYear,
        label: `${MONTHS_ID[m - 1]} ${selectedHistoryYear}`,
        isPastMonth: selectedHistoryYear < currentYear || m < currentMonth,
        items: list,
        totalTransactions: list.length,
        totalMasuk: list.filter((t) => t.transaction_type === 'MASUK').length,
        totalKeluar: list.filter((t) => t.transaction_type === 'KELUAR').length,
        totalTransfer: list.filter((t) => t.transaction_type === 'TRANSFER').length,
        qtyMasuk: qtySummary(list, 'MASUK'),
        qtyKeluar: qtySummary(list, 'KELUAR'),
        qtyTransfer: qtySummary(list, 'TRANSFER'),
      });
    }
    return records;
  }, [transactions, selectedHistoryYear, currentYear, currentMonth]);

  /* Cetak PDF rincian satu bulan dari mode History Per Bulan. */
  const printMonthDetail = (rec) => {
    const rows = rec.items;
    printAldigensDocument({
      title: 'LAPORAN RIWAYAT TRANSAKSI INVENTORY PER BULAN',
      reportNumber: makeReportNumber('TRX'),
      printedAt: new Date(),
      printedBy: getCurrentUserName(),
      periodLabel: rec.label,
      metadataLeft: [
        { label: 'Periode Bulan', value: rec.label, strong: true },
        { label: 'Total Transaksi', value: `${rec.totalTransactions}`, strong: true },
      ],
      metadataRight: [
        { label: 'Transaksi Masuk', value: `${rec.totalMasuk}` },
        { label: 'Transaksi Keluar', value: `${rec.totalKeluar}` },
      ],
      infoBox: [
        { label: 'Periode', value: rec.label },
        { label: 'Dasar Tanggal', value: 'Waktu transaksi (transaction_time), bukan tanggal cetak.' },
      ],
      sections: [
        {
          title: `DETAIL TRANSAKSI — ${rec.label.toUpperCase()}`,
          columns: [
            { header: 'No.', width: '4%', align: 'center', value: (r) => r._no },
            { header: 'Tanggal / Waktu', width: '10%', value: (r) => fmtDateTime(r.transaction_time) },
            { header: 'Jenis', width: '9%', value: (r) => r._typeLabel },
            { header: 'Part Number', width: '10%', value: (r) => r.product?.part_number },
            { header: 'Kode Produk', width: '9%', value: (r) => r.product?.product_code },
            { header: 'Nama Produk', width: '18%', value: (r) => r.product?.name },
            { header: 'Qty', width: '6%', align: 'right', value: (r) => fmtQty(r.quantity) },
            { header: 'Satuan', width: '6%', align: 'center', value: (r) => r.product?.unit },
            { header: 'Warehouse', width: '9%', value: (r) => r.warehouse?.name },
            { header: 'Lokasi', width: '7%', value: (r) => r.location?.code || 'Umum' },
            { header: 'Dokumen', width: '9%', value: (r) => r.reference_number || r.reference_type },
            { header: 'Petugas', width: '9%', value: (r) => r.user_name },
          ],
          rows: rows.map((r, idx) => ({ ...r, _no: idx + 1, _typeLabel: typeLabel(r) })),
          emptyMessage: 'Tidak ada transaksi pada bulan ini.',
        },
      ],
      notes: [
        `Total ${rec.totalTransactions} transaksi pada bulan ${rec.label}.`,
        `MASUK: ${rec.totalMasuk} | KELUAR: ${rec.totalKeluar} | TRANSFER: ${rec.totalTransfer}`,
        'TRANSFER dihitung sebagai perpindahan (bukan barang masuk + barang keluar).',
        'Total kuantitas dipisahkan per satuan, tidak dijumlahkan lintas satuan.',
      ],
      summary: [
        { label: 'Total Transaksi', value: `${rec.totalTransactions}`, total: true },
        ...sumQtyByUnit(rows.filter((r) => r.transaction_type === 'MASUK'), (r) => r.quantity, (r) => r.product?.unit || '-')
          .map((s) => ({ label: `MASUK ${s.label}`, value: s.value })),
        ...sumQtyByUnit(rows.filter((r) => r.transaction_type === 'KELUAR'), (r) => r.quantity, (r) => r.product?.unit || '-')
          .map((s) => ({ label: `KELUAR ${s.label}`, value: s.value })),
        ...sumQtyByUnit(rows.filter((r) => r.transaction_type === 'TRANSFER'), (r) => r.quantity, (r) => r.product?.unit || '-')
          .map((s) => ({ label: `TRANSFER ${s.label}`, value: s.value })),
      ],
      signatories: [
        { label: 'Dibuat Oleh', name: getCurrentUserName(), role: 'Administrator Inventory' },
        { label: 'Diperiksa Oleh', name: '........................', role: 'Kepala Gudang' },
      ],
      landscape: true,
    });
  };

  return (
    <div className="space-y-5">
      {/* Switcher Tab — pola sama dengan SalesReceipt.jsx / SalesOrder.jsx */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 border-b border-gray-200 dark:border-slate-700 pb-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onTabChange('list')}
            className={`px-4 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 transition cursor-pointer ${activeTab === 'list'
                ? 'bg-blue-600 text-white shadow'
                : 'bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
          >
            <List className="h-4 w-4" />
            <span>{listTitle}</span>
            <span className="ml-1 px-2 py-0.5 text-xs rounded-full bg-black/20">
              {listCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              onTabChange('history');
              setExpandedHistoryMonthKey(null);
            }}
            className={`px-4 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 transition cursor-pointer ${activeTab === 'history'
                ? 'bg-indigo-600 text-white shadow'
                : 'bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
          >
            <History className="h-4 w-4" />
            <span>History Per Bulan</span>
          </button>
        </div>

        {activeTab === 'list' && (
          <div className="flex items-center gap-2">
            <Calendar className="h-4 w-4 text-slate-400" />
            <select
              value={monthFilter}
              onChange={(e) => onMonthFilterChange(e.target.value)}
              className="px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-lg text-sm cursor-pointer"
            >
              <option value="ALL">Semua Bulan</option>
              {availableMonthOptions.map((ymKey) => (
                <option key={ymKey} value={ymKey}>
                  {formatMonthLabel(ymKey)}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {activeTab === 'list' ? (
        /* Daftar existing: tabel, filter periode, filter jenis, pagination dari halaman */
        children(filteredTransactions)
      ) : (
        /* ---------- TAB 2: HISTORY PER BULAN ---------- */
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Catatan History Transaksi Inventory Per Bulan
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Rekap mutasi stok otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk membuka rinciannya.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase">Tahun:</span>
              <select
                value={selectedHistoryYear}
                onChange={(e) => {
                  setSelectedHistoryYear(Number(e.target.value));
                  setExpandedHistoryMonthKey(null);
                }}
                className="px-3 py-1.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-white rounded-lg text-sm font-semibold cursor-pointer"
              >
                {availableYears.map((yr) => (
                  <option key={yr} value={yr}>{yr}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto border border-gray-200 dark:border-slate-700 rounded-xl">
            <table className="min-w-full divide-y divide-gray-200 dark:divide-slate-700">
              <thead className="bg-gray-50 dark:bg-slate-900">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Periode Bulan</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Jumlah Transaksi</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Mutasi MASUK</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Mutasi KELUAR</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Mutasi TRANSFER</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Catatan / Detail</th>
                </tr>
              </thead>
              <tbody className="bg-white dark:bg-slate-800 divide-y divide-gray-200 dark:divide-slate-700">
                {monthlyHistoryRecords.map((rec) => {
                  const isSelected = expandedHistoryMonthKey === rec.key;
                  return (
                    <React.Fragment key={rec.key}>
                      <tr
                        onClick={() => setExpandedHistoryMonthKey(isSelected ? null : rec.key)}
                        className={`transition cursor-pointer ${isSelected
                            ? 'bg-indigo-50/70 dark:bg-indigo-950/50'
                            : 'hover:bg-gray-50 dark:hover:bg-slate-700/40'
                          }`}
                      >
                        <td className="px-6 py-3.5 whitespace-nowrap text-sm font-semibold text-slate-900 dark:text-white">
                          <div className="flex items-center gap-2">
                            <Calendar className="h-4 w-4 text-blue-500 dark:text-blue-400" />
                            <span>{rec.label}</span>
                            {rec.isPastMonth ? (
                              <span className="px-2 py-0.5 text-[10px] rounded bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                                Arsip Bulan Lalu
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 text-[10px] rounded bg-blue-500/20 text-blue-600 dark:text-blue-300 border border-blue-500/30">
                                Bulan Berjalan
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-bold text-slate-800 dark:text-slate-200">
                          {rec.totalTransactions} Transaksi
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-xs">
                          <span className="font-semibold text-emerald-600 dark:text-emerald-400">{rec.totalMasuk} trx</span>
                          <span className="block text-slate-500 dark:text-slate-400">Qty: {rec.qtyMasuk}</span>
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-xs">
                          <span className="font-semibold text-rose-600 dark:text-rose-400">{rec.totalKeluar} trx</span>
                          <span className="block text-slate-500 dark:text-slate-400">Qty: {rec.qtyKeluar}</span>
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-xs">
                          <span className="font-semibold text-blue-600 dark:text-blue-400">{rec.totalTransfer} trx</span>
                          <span className="block text-slate-500 dark:text-slate-400">Qty: {rec.qtyTransfer}</span>
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setExpandedHistoryMonthKey(isSelected ? null : rec.key);
                              }}
                              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30 transition cursor-pointer"
                            >
                              <FileText className="h-3.5 w-3.5" />
                              <span>{isSelected ? 'Tutup Rincian' : 'Lihat Rincian'}</span>
                              <ChevronRight className={`h-3.5 w-3.5 transition-transform ${isSelected ? 'rotate-90' : ''}`} />
                            </button>
                            {rec.totalTransactions > 0 && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  printMonthDetail(rec);
                                }}
                                title={`Cetak PDF ${rec.label}`}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-rose-500/15 hover:bg-rose-500/25 text-rose-700 dark:text-rose-300 border border-rose-500/30 transition cursor-pointer"
                              >
                                <Printer className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>

                      {isSelected && (
                        <tr>
                          <td colSpan={6} className="p-4 bg-slate-50 dark:bg-slate-950/80 border-t border-indigo-500/30">
                            <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
                              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
                                <div>
                                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                                    Rincian Transaksi Inventory — {rec.label}
                                  </h3>
                                  <p className="text-xs text-slate-500 dark:text-slate-400">
                                    Total {rec.totalTransactions} transaksi • MASUK: {rec.totalMasuk} trx ({rec.qtyMasuk}) • KELUAR: {rec.totalKeluar} trx ({rec.qtyKeluar}) • TRANSFER: {rec.totalTransfer} trx ({rec.qtyTransfer})
                                  </p>
                                </div>
                                <div className="flex items-center gap-2">
                                  {rec.totalTransactions > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => printMonthDetail(rec)}
                                      className="inline-flex items-center gap-1 text-xs font-semibold text-rose-600 dark:text-rose-300 hover:underline cursor-pointer"
                                    >
                                      <Printer className="h-3.5 w-3.5" /> Cetak PDF Bulan Ini
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setExpandedHistoryMonthKey(null)}
                                    className="text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white px-2.5 py-1 rounded bg-slate-200 dark:bg-slate-800 cursor-pointer"
                                  >
                                    Tutup
                                  </button>
                                </div>
                              </div>

                              {rec.items.length === 0 ? (
                                <p className="text-sm text-slate-500 dark:text-slate-400 py-4 text-center">
                                  Tidak ada transaksi inventory pada bulan {rec.label}.
                                </p>
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                                    <thead>
                                      <tr className="text-left text-xs uppercase text-slate-500 dark:text-slate-400">
                                        <th className="py-2 px-3">Waktu</th>
                                        <th className="py-2 px-3">Jenis</th>
                                        <th className="py-2 px-3">Produk</th>
                                        <th className="py-2 px-3">Part Number</th>
                                        <th className="py-2 px-3 text-right">Qty</th>
                                        <th className="py-2 px-3 text-left">Warehouse / Lokasi</th>
                                        <th className="py-2 px-3">Dokumen</th>
                                        <th className="py-2 px-3">Petugas</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                      {rec.items.map((item, i) => (
                                        <tr
                                          key={item.id || i}
                                          className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                                        >
                                          <td className="py-2 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                            {fmtDateTime(item.transaction_time)}
                                          </td>
                                          <td className="py-2 px-3 whitespace-nowrap">
                                            <span className={`inline-flex items-center text-[11px] font-bold px-2 py-0.5 rounded-full ${badgeFor(item.transaction_type)}`}>
                                              {typeLabel(item)}
                                            </span>
                                          </td>
                                          <td className="py-2 px-3 text-slate-800 dark:text-white font-medium">
                                            {item.product?.name || '-'}
                                            <span className="block text-[11px] text-slate-400 font-mono">
                                              {item.product?.product_code}
                                            </span>
                                          </td>
                                          <td className="py-2 px-3 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                            {item.product?.part_number || '-'}
                                          </td>
                                          <td className="py-2 px-3 text-right font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                                            {fmtQty(item.quantity)} {item.product?.unit || ''}
                                          </td>
                                          <td className="py-2 px-3 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                            {item.warehouse ? `${item.warehouse.code} / ${item.location?.code || 'Umum'}` : '-'}
                                          </td>
                                          <td className="py-2 px-3 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                            {item.reference_number || item.reference_type || '-'}
                                          </td>
                                          <td className="py-2 px-3 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                            {item.user_name || '-'}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
