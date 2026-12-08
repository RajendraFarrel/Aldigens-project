import { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Search, Plus, ArrowLeft, Save, Trash2, CheckCircle2,
  Package, PackageCheck, Clock, RefreshCw,
} from 'lucide-react';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';
import api from '../services/api';
import { swalToast } from '../utils/swal';

const PRODUCT_RESULT_STORAGE_KEY = 'aldigens_product_result';
const WO_STORAGE_KEY = 'aldigens_wo';
const WO_ALT_STORAGE_KEY = 'aldigens_work_orders';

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

const normalizeApiResult = (item) => ({
  id: item.id,
  prNo: item.pr_no || item.prNo || item.document_number,
  refWO: item.ref_wo || item.refWO || '-',
  date: String(item.date || item.created_at || '').slice(0, 10),
  product_id: item.product_id || null,
  product: item.product_name || item.product?.name || item.product || '-',
  qtyIn: Number(item.qty_in ?? item.qtyIn ?? item.quantity ?? 1),
  unit: item.unit || 'Unit',
  status: item.status === 'APPROVED' ? 'Disetujui' : item.status || 'Disetujui',
});

export default function ProductResult() {
  const [searchTerm, setSearchTerm] = useState('');
  const [viewMode, setViewMode] = useState('list');
  const [formError, setFormError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const [productResults, setProductResults] = useState(() =>
    deduplicateByKey(readCache(PRODUCT_RESULT_STORAGE_KEY), (r) => r.prNo || r.id)
  );

  const [workOrders, setWorkOrders] = useState(readMergedWorkOrders);

  const fetchResults = useCallback(async () => {
    setSyncing(true);
    setWorkOrders(readMergedWorkOrders());
    try {
      const res = await api.get('/product-results');
      const rawApi = res.data?.data || res.data || [];
      if (Array.isArray(rawApi)) {
        const apiList = rawApi.map(normalizeApiResult);
        const localList = readCache(PRODUCT_RESULT_STORAGE_KEY);
        const merged = deduplicateByKey(
          [
            ...localList,
            ...apiList.filter((a) => !localList.some((l) => l.prNo === a.prNo)),
          ],
          (r) => r.prNo || r.id
        );
        setProductResults(merged);
        writeCache(PRODUCT_RESULT_STORAGE_KEY, merged);
      }
    } catch {
      // tetap gunakan cache lokal jika endpoint GET belum tersedia
    } finally {
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    fetchResults();
  }, [fetchResults]);

  const [formData, setFormData] = useState({
    prNo: `PRST-${new Date().toISOString().slice(0, 7).replace('-', '')}-${Math.floor(100 + Math.random() * 900)}`,
    refWO: '',
    date: new Date().toISOString().split('T')[0],
    product_id: '',
    part_number: '',
    product: '',
    qtyIn: 1,
    unit: 'Unit',
    status: 'Disetujui',
  });

  const filteredResult = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return productResults;
    return productResults.filter(
      (item) =>
        String(item.prNo || '').toLowerCase().includes(q) ||
        String(item.refWO || '').toLowerCase().includes(q) ||
        String(item.product || '').toLowerCase().includes(q)
    );
  }, [productResults, searchTerm]);

  const pagination = usePagination(filteredResult, 10);

  const getStatusBadge = (status) => {
    switch (status) {
      case 'Disetujui':
        return 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30';
      default:
        return 'bg-amber-500/15 text-amber-300 border border-amber-500/30';
    }
  };

  const handleOpenForm = () => {
    setFormError(null);
    setWorkOrders(readMergedWorkOrders());
    setFormData({
      prNo: `PRST-${new Date().toISOString().slice(0, 7).replace('-', '')}-${Math.floor(100 + Math.random() * 900)}`,
      refWO: '',
      date: new Date().toISOString().split('T')[0],
      product_id: '',
      part_number: '',
      product: '',
      qtyIn: 1,
      unit: 'Unit',
      status: 'Disetujui',
    });
    setViewMode('form');
  };

  const handleWoChange = (e) => {
    const selectedWoNo = e.target.value;
    const wo = workOrders.find((w) => (w.woNo || w.document_number) === selectedWoNo);
    setFormError(null);

    if (wo) {
      const realName = wo.product || wo.model_bracket || wo.items?.[0]?.description || '';
      const rawPid = wo.product_id ?? wo.items?.[0]?.product_id ?? null;
      setFormData((prev) => ({
        ...prev,
        refWO: selectedWoNo,
        product_id: Number(rawPid) > 0 ? Number(rawPid) : '',
        part_number: wo.part_number || wo.items?.[0]?.part_number || '',
        product: realName,
        qtyIn: Number(wo.targetQty || wo.quantity || wo.items?.[0]?.target_qty || 1),
        unit: wo.unit || 'Unit',
      }));
    } else {
      setFormData((prev) => ({
        ...prev,
        refWO: '',
        product_id: '',
        part_number: '',
        product: '',
        qtyIn: 1,
      }));
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (saving) return;
    setFormError(null);

    if (!formData.refWO) {
      setFormError('Pilih referensi Work Order terlebih dahulu!');
      return;
    }

    const cleanPayload = {
      ...formData,
      product_id: Number(formData.product_id) > 0 ? Number(formData.product_id) : null,
      part_number: formData.part_number || null,
      qtyIn: Math.max(1, Number(formData.qtyIn || 1)),
    };

    setSaving(true);
    try {
      const response = await api.post('/product-results', cleanPayload);

      // Tandai Work Order terkait menjadi Selesai saat disetujui masuk gudang
      if (cleanPayload.status === 'Disetujui') {
        const updatedWO = workOrders.map((w) =>
          (w.woNo || w.document_number) === cleanPayload.refWO
            ? { ...w, status: 'Selesai', finish_date: cleanPayload.date }
            : w
        );
        setWorkOrders(updatedWO);
        writeCache(WO_STORAGE_KEY, updatedWO);
      }

      const savedRecord = {
        id: response.data?.data?.id || `${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
        ...cleanPayload,
      };
      const updated = deduplicateByKey([savedRecord, ...productResults], (r) => r.prNo || r.id);
      setProductResults(updated);
      writeCache(PRODUCT_RESULT_STORAGE_KEY, updated);

      if (typeof swalToast === 'function') {
        swalToast(
          response.data?.message || `Hasil produksi ${cleanPayload.product} berhasil masuk ke Inventory!`,
          'success'
        );
      }
      setViewMode('list');
    } catch (error) {
      const firstValidation = Object.values(error.response?.data?.errors || {}).flat()[0];
      setFormError(
        firstValidation ||
          error.response?.data?.message ||
          error.message ||
          'Gagal menyimpan hasil produksi.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Hapus data hasil produksi ini?')) return;
    if (Number.isInteger(Number(id))) {
      await api.delete(`/product-results/${id}`).catch(() => {});
    }
    const updated = productResults.filter((item) => item.id !== id);
    setProductResults(updated);
    writeCache(PRODUCT_RESULT_STORAGE_KEY, updated);
  };

  if (viewMode === 'form') {
    return (
      <div className="p-4 md:p-8 w-full max-w-full">
        <div className="bg-slate-900 rounded-2xl border border-slate-800 p-8 space-y-6">
          <div className="flex items-center justify-between pb-5 border-b border-slate-800">
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className="p-2.5 bg-slate-800 hover:bg-slate-700 rounded-xl transition cursor-pointer text-slate-300"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
              <div>
                <h2 className="text-xl font-bold text-white">Catat Hasil Produksi (Product Result)</h2>
                <p className="text-sm text-slate-400">
                  Setor barang jadi hasil rakitan ke gudang Inventory berdasarkan Work Order.
                </p>
              </div>
            </div>
            <span className="px-3.5 py-1.5 bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 rounded-xl text-xs font-mono font-bold">
              {formData.prNo}
            </span>
          </div>

          <form onSubmit={handleSave} className="space-y-6">
            {formError && (
              <div className="p-4 bg-rose-500/15 border border-rose-500/30 rounded-xl text-rose-300 text-sm">
                {formError}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 bg-slate-950 p-6 rounded-2xl border border-slate-800">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                  Pilih Work Order (WO) *
                </label>
                <select
                  required
                  value={formData.refWO}
                  onChange={handleWoChange}
                  className="w-full px-4 py-3 bg-slate-900 border border-slate-800 rounded-xl text-sm text-white outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
                >
                  <option value="">-- Pilih Referensi WO ({workOrders.length}) --</option>
                  {workOrders.map((wo, idx) => {
                    const woCode = wo.woNo || wo.document_number;
                    return (
                      <option key={`${wo.id || woCode}-${idx}`} value={woCode}>
                        {woCode} — {wo.product || 'Produk WO'} ({wo.targetQty || wo.quantity || 1} Unit)
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                  Tanggal Setor *
                </label>
                <input
                  required
                  type="date"
                  value={formData.date}
                  onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                  className="w-full px-4 py-3 bg-slate-900 border border-slate-800 rounded-xl text-sm text-white outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                  Nama Produk Jadi (Otomatis dari WO) *
                </label>
                <input
                  required
                  type="text"
                  value={formData.product}
                  onChange={(e) => setFormData({ ...formData, product: e.target.value })}
                  className="w-full px-4 py-3 bg-slate-900 border border-slate-800 rounded-xl text-sm text-white font-semibold outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                    Qty Masuk *
                  </label>
                  <input
                    required
                    type="number"
                    min="1"
                    value={formData.qtyIn}
                    onChange={(e) => setFormData({ ...formData, qtyIn: Number(e.target.value) })}
                    className="w-full px-4 py-3 bg-slate-900 border border-slate-800 rounded-xl text-sm text-white font-bold outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                    Satuan
                  </label>
                  <input
                    type="text"
                    value={formData.unit}
                    onChange={(e) => setFormData({ ...formData, unit: e.target.value })}
                    className="w-full px-4 py-3 bg-slate-900 border border-slate-800 rounded-xl text-sm text-white outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                  Status Dokumen
                </label>
                <select
                  value={formData.status}
                  onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                  className="w-full px-4 py-3 bg-slate-900 border border-slate-800 rounded-xl text-sm text-white outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
                >
                  <option value="Disetujui">Disetujui (Tambah Stok Gudang &amp; Selesaikan WO)</option>
                  <option value="Draft">Draft (Belum Update Stok)</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-4 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className="px-6 py-2.5 text-slate-300 hover:bg-slate-800 rounded-xl font-medium transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex items-center gap-2 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-slate-950 px-6 py-2.5 rounded-xl font-bold shadow-lg shadow-emerald-500/20 transition cursor-pointer"
              >
                <Save className="h-4 w-4" /> {saving ? 'Menyimpan...' : 'Simpan Hasil Produksi'}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  const approvedUnits = productResults
    .filter((r) => r.status === 'Disetujui')
    .reduce((sum, r) => sum + Number(r.qtyIn || 0), 0);

  return (
    <div className="p-4 md:p-8 w-full max-w-full space-y-6">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-slate-900 p-6 rounded-2xl border border-slate-800 shadow-sm">
        <div className="flex items-center gap-4">
          <div className="bg-emerald-500/20 border border-emerald-500/30 p-3 rounded-xl shadow">
            <PackageCheck className="h-6 w-6 text-emerald-400" />
          </div>
          <div>
            <h1 className="text-2xl font-extrabold text-white tracking-tight">Product Result</h1>
            <p className="text-sm text-slate-400 mt-1">
              Serah terima hasil produksi barang jadi ke gudang Inventory.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={fetchResults}
            className="p-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 transition cursor-pointer"
            title="Muat ulang"
          >
            <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={handleOpenForm}
            className="flex items-center gap-2 bg-emerald-500 hover:bg-emerald-600 text-slate-950 px-5 py-2.5 rounded-xl font-bold shadow-lg shadow-emerald-500/20 transition cursor-pointer"
          >
            <Plus className="w-5 h-5" />
            <span>Catat Hasil Produksi</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex items-center justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-slate-400">Total Produk Jadi Masuk</p>
            <p className="text-xl font-extrabold text-emerald-400 mt-1">{approvedUnits} Unit</p>
            <p className="text-xs text-slate-500 mt-1">Tercatat masuk ke Inventory</p>
          </div>
          <div className="p-3 bg-emerald-500/15 text-emerald-400 rounded-xl">
            <PackageCheck className="w-6 h-6" />
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex items-center justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-slate-400">Total Dokumen Serah Terima</p>
            <p className="text-xl font-extrabold text-sky-400 mt-1">{productResults.length} Dokumen</p>
            <p className="text-xs text-slate-500 mt-1">Riwayat penyelesaian produksi</p>
          </div>
          <div className="p-3 bg-sky-500/15 text-sky-400 rounded-xl">
            <Clock className="w-6 h-6" />
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col justify-center">
          <label className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
            Cari Hasil Produksi / WO / Produk
          </label>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
            <input
              type="text"
              placeholder="No. PRST, No. WO, atau Nama Produk..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-10 pr-4 py-2.5 text-sm text-slate-100 outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>
        </div>
      </div>

      <div className="bg-slate-900 rounded-2xl border border-slate-800 overflow-hidden w-full">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-950 text-slate-400 text-[11px] uppercase tracking-wider border-b border-slate-800">
                <th className="p-5 font-bold">Tanggal</th>
                <th className="p-5 font-bold">No. Hasil Produksi</th>
                <th className="p-5 font-bold">Ref. WO</th>
                <th className="p-5 font-bold">Produk Jadi</th>
                <th className="p-5 font-bold">Qty Masuk</th>
                <th className="p-5 font-bold">Status</th>
                <th className="p-5 font-bold text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800 text-sm">
              {pagination.totalItems === 0 ? (
                <tr>
                  <td colSpan={7} className="p-16 text-center text-slate-500">
                    Tidak ada data hasil produksi.
                  </td>
                </tr>
              ) : (
                pagination.paginatedItems.map((item, idx) => (
                  <tr
                    key={`${item.prNo || item.id || 'prst'}-${idx}`}
                    className="hover:bg-slate-800/50 transition"
                  >
                    <td className="p-5 text-slate-300">{item.date}</td>
                    <td className="p-5 font-mono font-bold text-emerald-400">
                      <Package className="h-4 w-4 inline mr-2 text-slate-400" />
                      {item.prNo}
                    </td>
                    <td className="p-5 font-mono text-sky-400">{item.refWO}</td>
                    <td className="p-5 font-semibold text-white">{item.product}</td>
                    <td className="p-5 text-slate-300">
                      {item.qtyIn} {item.unit || 'Unit'}
                    </td>
                    <td className="p-5">
                      <span
                        className={`px-3 py-1 rounded-full text-xs font-bold inline-flex items-center gap-1 ${getStatusBadge(
                          item.status
                        )}`}
                      >
                        {item.status === 'Disetujui' && <CheckCircle2 className="h-3.5 w-3.5" />}
                        {item.status}
                      </span>
                    </td>
                    <td className="p-5 text-center">
                      <button
                        onClick={() => handleDelete(item.id)}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-600 text-rose-400 hover:text-white transition cursor-pointer"
                        title="Hapus"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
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