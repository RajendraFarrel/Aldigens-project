import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, PlayCircle, Layers, Calendar, FileText, Hash, Warehouse, Wrench } from 'lucide-react';
import { getBoms, getProductions, getWarehouses } from '../services/api';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';

const WO_STORAGE_KEY = 'aldigens_wo';
const WO_ALT_STORAGE_KEY = 'aldigens_work_orders';
const PROD_STORAGE_KEY = 'aldigens_production_output';
const PROD_CACHE_KEY = 'aldigens_productions_cache';
const BOM_CACHE_KEY = 'aldigens_bom_list';
const WAREHOUSE_CACHE_KEY = 'aldigens_warehouses_cache';

const readCache = (key) => {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const writeCache = (key, data) => {
  try {
    if (Array.isArray(data)) {
      localStorage.setItem(key, JSON.stringify(data));
    }
  } catch {
    // abaikan jika kuota penuh
  }
};

const deduplicateByKey = (list, keySelector) => {
  const seen = new Set();
  return list.filter((item, idx) => {
    const k = keySelector(item) ?? `idx-${idx}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

const readMergedWorkOrders = () => {
  const listA = readCache(WO_STORAGE_KEY);
  const listB = readCache(WO_ALT_STORAGE_KEY);
  return deduplicateByKey([...listA, ...listB], (w) => w.woNo || w.document_number || w.id);
};

const normalizeApiProd = (item) => ({
  id: item.id,
  document_number: item.document_number,
  production_date: item.production_date,
  ref_wo: item.ref_wo || '-',
  bom_number: item.bom?.document_number || '-',
  product_name: item.bom?.product?.name || '-',
  quantity: item.quantity,
  status: item.status === 'COMPLETED' ? 'Selesai' : item.status || 'Selesai',
});

const normalizeLocalProd = (item) => ({
  id: item.id,
  document_number: item.prodNo || item.document_number,
  production_date: item.date || item.production_date,
  ref_wo: item.refWO || '-',
  bom_number: item.refBOM || '-',
  product_name: item.productName || '-',
  quantity: item.actualQty ?? item.quantity ?? 1,
  status: item.status || 'Selesai',
});

const mergeProductionRows = (localRaw, apiRaw) => {
  const localProd = deduplicateByKey(
    localRaw.map(normalizeLocalProd),
    (item) => item.document_number || item.id
  );
  const apiProd = deduplicateByKey(
    apiRaw.map(normalizeApiProd),
    (item) => item.document_number || item.id
  );

  return deduplicateByKey(
    [
      ...localProd,
      ...apiProd.filter((a) => !localProd.some((l) => l.document_number === a.document_number)),
    ],
    (item) => `${item.document_number || ''}-${item.id || ''}`
  );
};

const buildInitialRows = () =>
  mergeProductionRows(readCache(PROD_STORAGE_KEY), readCache(PROD_CACHE_KEY));

const formatQty = (value) => {
  const num = Number(value);
  if (!Number.isFinite(num)) return value ?? 0;
  return new Intl.NumberFormat('id-ID', {
    maximumFractionDigits: 3,
    useGrouping: false,
  }).format(num);
};

const formatDate = (value) => {
  if (!value) return '-';
  return String(value).slice(0, 10);
};

export default function Production() {
  const [rows, setRows] = useState(buildInitialRows);
  const [boms, setBoms] = useState(() => deduplicateByKey(readCache(BOM_CACHE_KEY), (b) => b.id || b.document_number));
  const [workOrders, setWorkOrders] = useState(readMergedWorkOrders);
  const [warehouses, setWarehouses] = useState(() => deduplicateByKey(readCache(WAREHOUSE_CACHE_KEY), (w) => w.id || w.code));
  const [syncing, setSyncing] = useState(false);

  const [form, setForm] = useState({
    document_number: `PROD-${new Date().toISOString().slice(0, 7).replace('-', '')}-${Math.floor(100 + Math.random() * 900)}`,
    ref_wo: '',
    bom_id: '',
    production_date: new Date().toISOString().slice(0, 10),
    quantity: 1,
    warehouse_id: '',
    notes: '',
  });
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const pagination = usePagination(rows, 10);

  const load = useCallback(async () => {
    setSyncing(true);
    setWorkOrders(readMergedWorkOrders());

    try {
      const [bomRes, prodRes, whRes] = await Promise.allSettled([
        getBoms(),
        getProductions(),
        getWarehouses(),
      ]);

      if (bomRes.status === 'fulfilled') {
        const bomData = bomRes.value?.data?.data || bomRes.value?.data || [];
        if (Array.isArray(bomData)) {
          const uniqueBoms = deduplicateByKey(bomData, (b) => b.id || b.document_number);
          setBoms(uniqueBoms);
          writeCache(BOM_CACHE_KEY, uniqueBoms);
        }
      }

      if (prodRes.status === 'fulfilled') {
        const rawApiProd = prodRes.value?.data?.data || prodRes.value?.data || [];
        if (Array.isArray(rawApiProd)) {
          writeCache(PROD_CACHE_KEY, rawApiProd);
          setRows(mergeProductionRows(readCache(PROD_STORAGE_KEY), rawApiProd));
        }
      } else {
        setRows(buildInitialRows());
      }

      if (whRes.status === 'fulfilled') {
        const whData = whRes.value?.data?.data || whRes.value?.data || [];
        if (Array.isArray(whData)) {
          const uniqueWh = deduplicateByKey(whData, (w) => w.id || w.code);
          setWarehouses(uniqueWh);
          writeCache(WAREHOUSE_CACHE_KEY, uniqueWh);
        }
      }
    } catch {
      setError('');
    } finally {
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleWoChange = (e) => {
    const selectedWoNo = e.target.value;
    const wo = workOrders.find((w) => (w.woNo || w.document_number) === selectedWoNo);
    if (wo) {
      const matchedBom = boms.find((b) => String(b.document_number) === String(wo.refBOM));
      setForm((prev) => ({
        ...prev,
        ref_wo: selectedWoNo,
        bom_id: matchedBom ? String(matchedBom.id) : prev.bom_id,
        quantity: Number(wo.targetQty || wo.quantity || 1),
        notes: prev.notes || `Hasil perakitan ${wo.product || selectedWoNo}`,
      }));
    } else {
      setForm((prev) => ({ ...prev, ref_wo: '' }));
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setMessage('');

    const selectedBom = boms.find((b) => String(b.id) === String(form.bom_id));
    const selectedWo = workOrders.find((w) => (w.woNo || w.document_number) === form.ref_wo);

    const newRecord = {
      id: `${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
      prodNo: form.document_number,
      date: form.production_date,
      refWO: form.ref_wo || '-',
      refBOM: selectedBom?.document_number || selectedWo?.refBOM || '-',
      productName: selectedWo?.product || selectedBom?.product?.name || 'Produk Manufaktur',
      actualQty: Number(form.quantity),
      warehouse_id: form.warehouse_id || null,
      notes: form.notes,
      status: 'Selesai',
    };

    const existing = readCache(PROD_STORAGE_KEY);
    const updatedLocal = deduplicateByKey(
      [newRecord, ...existing],
      (item) => item.prodNo || item.document_number || item.id
    );
    writeCache(PROD_STORAGE_KEY, updatedLocal);

    setRows((prev) =>
      deduplicateByKey(
        [normalizeLocalProd(newRecord), ...prev],
        (item) => `${item.document_number || ''}-${item.id || ''}`
      )
    );

    setMessage(
      `Catatan eksekusi produksi ${form.document_number} (${formatQty(form.quantity)} Unit) berhasil disimpan. Lanjutkan ke Product Result untuk menyetor stok barang jadi ke Inventory.`
    );
    setForm({
      document_number: `PROD-${new Date().toISOString().slice(0, 7).replace('-', '')}-${Math.floor(100 + Math.random() * 900)}`,
      ref_wo: '',
      bom_id: '',
      production_date: new Date().toISOString().slice(0, 10),
      quantity: 1,
      warehouse_id: '',
      notes: '',
    });
    load();
  };

  return (
    <div className="p-6 max-w-7xl mx-auto w-full space-y-6">
      <div className="flex justify-between items-center bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm">
        <div>
          <h2 className="text-2xl font-bold text-slate-800 dark:text-slate-100">Eksekusi Produksi</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Pencatatan progres perakitan &amp; hasil QC workshop (mutasi stok diproses di Material Release &amp; Product Result).
          </p>
        </div>
        <button
          onClick={load}
          className="p-2.5 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 transition text-slate-600 dark:text-slate-300 cursor-pointer shadow-sm"
          title="Refresh Data"
        >
          <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-400 text-sm border border-rose-200 dark:border-rose-900/50">
          {error}
        </div>
      )}
      {message && (
        <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400 text-sm border border-emerald-200 dark:border-emerald-900/50">
          {message}
        </div>
      )}

      <form
        onSubmit={submit}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-4"
      >
        <h3 className="text-sm font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-2 mb-4">
          <Layers className="h-4 w-4 text-blue-500" /> Formulir Laporan Hasil Perakitan
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5 flex items-center gap-1.5">
              <Hash className="w-3.5 h-3.5 text-slate-400" /> Nomor Dokumen
            </label>
            <input
              required
              value={form.document_number}
              onChange={(e) => setForm({ ...form, document_number: e.target.value })}
              placeholder="Nomor produksi..."
              className="w-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-blue-500 dark:text-white font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5 flex items-center gap-1.5">
              <Wrench className="w-3.5 h-3.5 text-slate-400" /> Referensi Work Order (WO)
            </label>
            <select
              value={form.ref_wo}
              onChange={handleWoChange}
              className="w-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-blue-500 dark:text-white"
            >
              <option value="">-- Pilih Work Order (Opsional) --</option>
              {workOrders.map((wo, idx) => {
                const woCode = wo.woNo || wo.document_number;
                return (
                  <option key={`${wo.id || woCode}-${idx}`} value={woCode}>
                    {woCode} — {wo.product} ({wo.targetQty || wo.quantity || 1} Unit)
                  </option>
                );
              })}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5 flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 text-slate-400" /> Referensi BOM
            </label>
            <select
              required={!form.ref_wo}
              value={form.bom_id}
              onChange={(e) => setForm({ ...form, bom_id: e.target.value })}
              className="w-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-blue-500 dark:text-white"
            >
              <option value="">-- Pilih Formula BOM --</option>
              {boms.map((b, idx) => (
                <option key={`${b.id || b.document_number}-${idx}`} value={b.id}>
                  {b.document_number} — {b.product?.name || 'Produk Manufaktur'}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-400" /> Tanggal Produksi
            </label>
            <input
              required
              type="date"
              value={form.production_date}
              onChange={(e) => setForm({ ...form, production_date: e.target.value })}
              className="w-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-blue-500 dark:text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
              Kuantitas Hasil Jadi
            </label>
            <input
              required
              min="1"
              type="number"
              step="1"
              value={form.quantity}
              onChange={(e) => setForm({ ...form, quantity: e.target.value })}
              placeholder="Jumlah produk jadi..."
              className="w-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-blue-500 dark:text-white font-bold"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5 flex items-center gap-1.5">
              <Warehouse className="w-3.5 h-3.5 text-slate-400" /> Lokasi Workshop / Gudang
            </label>
            <select
              value={form.warehouse_id}
              onChange={(e) => setForm({ ...form, warehouse_id: e.target.value })}
              className="w-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-blue-500 dark:text-white"
            >
              <option value="">Warehouse Utama</option>
              {warehouses.map((w, idx) => (
                <option key={`${w.id || w.code}-${idx}`} value={w.id}>
                  {w.code} — {w.name}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
              Catatan Produksi &amp; QC
            </label>
            <input
              type="text"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Catatan hasil perakitan / quality control (opsional)..."
              className="w-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-blue-500 dark:text-white"
            />
          </div>
        </div>

        <div className="pt-2 flex justify-end">
          <button
            type="submit"
            className="px-6 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 transition text-white text-sm font-semibold shadow-lg shadow-blue-500/25 cursor-pointer flex items-center gap-2"
          >
            <PlayCircle className="w-4 h-4" /> Simpan Catatan Produksi
          </button>
        </div>
      </form>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 text-xs uppercase font-semibold text-slate-500">
              <tr>
                <th className="p-4 font-semibold">Nomor Dokumen</th>
                <th className="p-4 font-semibold">Tanggal</th>
                <th className="p-4 font-semibold">Ref. WO / BOM</th>
                <th className="p-4 font-semibold">Produk</th>
                <th className="p-4 font-semibold">Qty Hasil</th>
                <th className="p-4 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
              {pagination.totalItems === 0 ? (
                <tr>
                  <td colSpan="6" className="p-10 text-center text-slate-400">
                    Belum ada data riwayat produksi.
                  </td>
                </tr>
              ) : (
                pagination.paginatedItems.map((r, idx) => (
                  <tr
                    key={`${r.document_number || r.id || 'prod'}-${idx}`}
                    className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition"
                  >
                    <td className="p-4 font-mono font-medium text-blue-600 dark:text-blue-400">
                      {r.document_number}
                    </td>
                    <td className="p-4 text-slate-600 dark:text-slate-400">{formatDate(r.production_date)}</td>
                    <td className="p-4 text-slate-600 dark:text-slate-400 font-mono text-xs">
                      {r.ref_wo !== '-' ? `${r.ref_wo} / ` : ''}
                      {r.bom_number}
                    </td>
                    <td className="p-4 font-medium text-slate-800 dark:text-slate-200">{r.product_name}</td>
                    <td className="p-4 font-semibold text-slate-800 dark:text-slate-100">
                      {formatQty(r.quantity)} Unit
                    </td>
                    <td className="p-4">
                      <span className="inline-flex px-3 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400">
                        {r.status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          currentPage={pagination.currentPage}
          totalItems={pagination.totalItems}
          pageSize={pagination.pageSize}
          onPageChange={pagination.setCurrentPage}
          onPageSizeChange={pagination.setPageSize}
        />
      </div>
    </div>
  );
}