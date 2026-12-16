import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Search, Plus, ArrowLeft, Save, Trash2, CheckCircle2,
  Package, PackageCheck, Clock, RefreshCw,
  Calendar, List, History, ChevronRight, FileText,
} from 'lucide-react';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';
import api from '../services/api';
import { swalToast } from '../utils/swal';

const PRODUCT_RESULT_STORAGE_KEY = 'aldigens_product_result';
const WO_STORAGE_KEY = 'aldigens_wo';
const WO_ALT_STORAGE_KEY = 'aldigens_work_orders';

const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

const isValidDbId = (id) => {
  const num = Number(id);
  return Number.isInteger(num) && num > 0 && num < 2147483647;
};

const extractCleanDate = (item) => {
  const raw = String(item?.date || item?.created_at || '');
  if (raw) {
    return raw.includes('T') ? raw.split('T')[0] : raw.slice(0, 10);
  }
  const prMatch = String(item?.prNo || item?.pr_no || item?.document_number || '').match(/PRST-(\d{4})(\d{2})-/i);
  if (prMatch) {
    return `${prMatch[1]}-${prMatch[2]}-01`;
  }
  return '';
};

const extractYearMonth = (value) => {
  const m = String(value || '').match(/^(\d{4})-(\d{2})/);
  if (!m) return null;
  return { year: Number(m[1]), month: Number(m[2]), key: `${m[1]}-${m[2]}` };
};

const formatMonthLabel = (ymKey) => {
  const parsed = extractYearMonth(ymKey);
  if (!parsed) return ymKey;
  return `${MONTHS_ID[parsed.month - 1]} ${parsed.year}`;
};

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

const resolveWoProductName = (wo) => {
  if (!wo) return '';
  if (typeof wo.product === 'object' && wo.product !== null) {
    return wo.product.name || wo.product.product_name || '';
  }
  return wo.product || wo.model_bracket || wo.items?.[0]?.description || wo.items?.[0]?.product?.name || '';
};

const readMergedWorkOrders = (apiList = []) => {
  const listA = readCache(WO_STORAGE_KEY);
  const listB = readCache(WO_ALT_STORAGE_KEY);
  return deduplicateByKey(
    [...listA, ...listB, ...(Array.isArray(apiList) ? apiList : [])],
    (w) => w.woNo || w.wo_no || w.document_number || w.id
  );
};

const sortNewestResults = (list = []) =>
  [...list].sort((a, b) => {
    const dateA = extractCleanDate(a);
    const dateB = extractCleanDate(b);
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    return Number(b?.id || 0) - Number(a?.id || 0);
  });

const normalizeApiResult = (item) => ({
  id: item.id,
  prNo: item.pr_no || item.prNo || item.document_number,
  refWO: item.ref_wo || item.refWO || '-',
  date: extractCleanDate(item),
  product_id: item.product_id || null,
  part_number: item.part_number || '',
  product:
    typeof item.product === 'object' && item.product !== null
      ? item.product.name || '-'
      : item.product_name || item.product || '-',
  qtyIn: Number(item.qty_in ?? item.qtyIn ?? item.quantity ?? 1),
  unit: item.unit || 'Unit',
  status: item.status === 'APPROVED' ? 'Disetujui' : item.status || 'Disetujui',
});

const newPrNumber = () =>
  `PRST-${new Date().toISOString().slice(0, 7).replace('-', '')}-${Math.floor(1000 + Math.random() * 9000)}`;

export default function ProductResult() {
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  const [searchTerm, setSearchTerm] = useState('');
  const [viewMode, setViewMode] = useState('list');
  const [formError, setFormError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);

  // Tab & Filter Bulan
  const [activeTab, setActiveTab] = useState('list'); // 'list' | 'history'
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [selectedHistoryYear, setSelectedHistoryYear] = useState(currentYear);
  const [expandedHistoryMonthKey, setExpandedHistoryMonthKey] = useState(null);

  const [productResults, setProductResults] = useState(() =>
    sortNewestResults(
      deduplicateByKey(readCache(PRODUCT_RESULT_STORAGE_KEY).map(normalizeApiResult), (r) => r.prNo || r.id)
    )
  );

  const [workOrders, setWorkOrders] = useState(() => readMergedWorkOrders());

  const markWorkOrderCompleted = useCallback((woNo, finishDate, currentList = null) => {
    if (!woNo || woNo === '-') return;
    const source = Array.isArray(currentList) ? currentList : readMergedWorkOrders();
    const updatedWO = source.map((w) =>
      (w.woNo || w.wo_no || w.document_number) === woNo
        ? { ...w, status: 'Selesai', finish_date: finishDate }
        : w
    );
    setWorkOrders(updatedWO);
    writeCache(WO_STORAGE_KEY, updatedWO);
  }, []);

  const fetchResults = useCallback(async () => {
    setSyncing(true);
    try {
      const [prRes, woRes] = await Promise.allSettled([
        api.get('/product-results'),
        api.get('/work-orders'),
      ]);

      const localList = readCache(PRODUCT_RESULT_STORAGE_KEY).map(normalizeApiResult);
      if (prRes.status === 'fulfilled') {
        const rawApi = prRes.value?.data?.data || prRes.value?.data || [];
        if (Array.isArray(rawApi)) {
          const apiList = rawApi.map(normalizeApiResult);
          const mergedMap = new Map();

          localList.forEach((item) => {
            const key = String(item.prNo || item.id).trim().toLowerCase();
            if (key) mergedMap.set(key, item);
          });
          apiList.forEach((item) => {
            const key = String(item.prNo || item.id).trim().toLowerCase();
            const prev = mergedMap.get(key);
            if (key) {
              mergedMap.set(key, {
                ...prev,
                ...item,
                product_id: item.product_id || prev?.product_id || null,
                part_number: item.part_number || prev?.part_number || '',
              });
            }
          });

          const merged = sortNewestResults(Array.from(mergedMap.values()));
          setProductResults(merged);
          writeCache(PRODUCT_RESULT_STORAGE_KEY, merged);
        }
      } else {
        setProductResults(sortNewestResults(localList));
      }

      const apiWo = woRes.status === 'fulfilled'
        ? (woRes.value?.data?.data || woRes.value?.data || [])
        : [];
      setWorkOrders(readMergedWorkOrders(apiWo));
    } finally {
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    fetchResults();
  }, [fetchResults]);

  const [formData, setFormData] = useState({
    prNo: newPrNumber(),
    refWO: '',
    date: new Date().toISOString().split('T')[0],
    product_id: '',
    part_number: '',
    product: '',
    qtyIn: 1,
    unit: 'Unit',
    status: 'Disetujui',
  });

  const availableMonthOptions = useMemo(() => {
    const set = new Set();
    productResults.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) set.add(ym.key);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [productResults]);

  const filteredResult = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return productResults.filter((item) => {
      if (monthFilter !== 'ALL') {
        const ym = extractYearMonth(extractCleanDate(item));
        if (ym?.key !== monthFilter) return false;
      }
      if (!q) return true;
      return (
        String(item.prNo || '').toLowerCase().includes(q) ||
        String(item.refWO || '').toLowerCase().includes(q) ||
        String(item.product || '').toLowerCase().includes(q)
      );
    });
  }, [productResults, searchTerm, monthFilter]);

  const pagination = usePagination(filteredResult, 10);

  // Rekap History Per Bulan (Januari s/d Bulan Berjalan)
  const availableYears = useMemo(() => {
    const years = new Set([currentYear]);
    productResults.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) years.add(ym.year);
    });
    return Array.from(years).sort((a, b) => b - a);
  }, [productResults, currentYear]);

  const monthlyHistoryRecords = useMemo(() => {
    const maxMonth = selectedHistoryYear === currentYear ? currentMonth : 12;
    const grouped = new Map();

    productResults.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (!ym || ym.year !== selectedHistoryYear) return;
      if (!grouped.has(ym.key)) grouped.set(ym.key, []);
      grouped.get(ym.key).push(item);
    });

    const records = [];
    for (let m = maxMonth; m >= 1; m -= 1) {
      const key = `${selectedHistoryYear}-${String(m).padStart(2, '0')}`;
      const list = grouped.get(key) || [];
      const approvedCount = list.filter((r) => r.status === 'Disetujui').length;
      const draftCount = list.length - approvedCount;
      const totalQtyIn = list.reduce((sum, r) => sum + Number(r.qtyIn || 0), 0);

      records.push({
        key,
        month: m,
        year: selectedHistoryYear,
        label: `${MONTHS_ID[m - 1]} ${selectedHistoryYear}`,
        isPastMonth: selectedHistoryYear < currentYear || m < currentMonth,
        items: list,
        totalDocs: list.length,
        approvedCount,
        draftCount,
        totalQtyIn,
      });
    }
    return records;
  }, [productResults, selectedHistoryYear, currentYear, currentMonth]);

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
    setWorkOrders((prev) => readMergedWorkOrders(prev));
    setFormData({
      prNo: newPrNumber(),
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
    const wo = workOrders.find((w) => (w.woNo || w.wo_no || w.document_number) === selectedWoNo);
    setFormError(null);

    if (wo) {
      const realName = resolveWoProductName(wo);
      const rawPid = wo.product_id ?? wo.product?.id ?? wo.items?.[0]?.product_id ?? null;
      setFormData((prev) => ({
        ...prev,
        refWO: selectedWoNo,
        product_id: Number(rawPid) > 0 ? Number(rawPid) : '',
        part_number: wo.part_number || wo.product?.part_number || wo.items?.[0]?.part_number || '',
        product: realName,
        qtyIn: Number(wo.targetQty || wo.target_qty || wo.quantity || wo.items?.[0]?.target_qty || 1),
        unit: wo.unit || wo.product?.unit || 'Unit',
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

    const qtyNum = Number(formData.qtyIn);
    if (!Number.isFinite(qtyNum) || qtyNum < 1) {
      setFormError('Qty Masuk minimal 1 unit!');
      return;
    }

    const cleanPayload = {
      ...formData,
      prNo: formData.prNo.trim(),
      product: formData.product.trim(),
      product_id: Number(formData.product_id) > 0 ? Number(formData.product_id) : null,
      part_number: formData.part_number?.trim() || null,
      qtyIn: Math.floor(qtyNum),
    };

    setSaving(true);
    try {
      const response = await api.post('/product-results', cleanPayload);

      // Tandai Work Order terkait menjadi Selesai saat disetujui masuk gudang
      if (cleanPayload.status === 'Disetujui') {
        markWorkOrderCompleted(cleanPayload.refWO, cleanPayload.date, workOrders);
      }

      const apiRecord = response.data?.data ? normalizeApiResult(response.data.data) : null;
      const savedRecord = {
        ...cleanPayload,
        id: apiRecord?.id || `${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
        product: apiRecord?.product || cleanPayload.product,
      };
      const updated = sortNewestResults(
        deduplicateByKey(
          [savedRecord, ...productResults.filter((r) => r.prNo !== savedRecord.prNo)],
          (r) => r.prNo || r.id
        )
      );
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

  const handleApproveDraft = async (item) => {
    if (saving) return;
    if (!window.confirm(`Setujui ${item.prNo} dan tambahkan ${item.qtyIn} ${item.unit || 'Unit'} ${item.product} ke stok Inventory?`)) {
      return;
    }

    setSaving(true);
    try {
      let updatedRecord = { ...item, status: 'Disetujui' };
      if (isValidDbId(item.id)) {
        const res = await api.put(`/product-results/${item.id}`, {
          status: 'Disetujui',
          product_id: Number(item.product_id) > 0 ? Number(item.product_id) : null,
          part_number: item.part_number || null,
        });
        if (res.data?.data) {
          updatedRecord = { ...updatedRecord, ...normalizeApiResult(res.data.data) };
        }
      } else {
        const res = await api.post('/product-results', updatedRecord);
        if (res.data?.data?.id) {
          updatedRecord.id = res.data.data.id;
        }
      }

      markWorkOrderCompleted(item.refWO, extractCleanDate(item), workOrders);

      const updatedList = productResults.map((pr) => (pr.id === item.id ? updatedRecord : pr));
      setProductResults(updatedList);
      writeCache(PRODUCT_RESULT_STORAGE_KEY, updatedList);

      if (typeof swalToast === 'function') {
        swalToast(`Hasil produksi ${item.product} disetujui & masuk ke stok Inventory!`, 'success');
      }
    } catch (error) {
      const msg = error.response?.data?.message || error.message || 'Gagal menyetujui hasil produksi.';
      if (typeof swalToast === 'function') {
        swalToast(msg, 'error');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (itemOrId) => {
    const target =
      typeof itemOrId === 'object' && itemOrId !== null
        ? itemOrId
        : productResults.find((r) => r.id === itemOrId);
    if (!target) return;

    if (target.status === 'Disetujui') {
      if (typeof swalToast === 'function') {
        swalToast("Dokumen berstatus 'Disetujui' tidak dapat dihapus karena stok sudah masuk ke Inventory.", 'error');
      }
      return;
    }

    if (!window.confirm(`Hapus draft hasil produksi ${target.prNo}?`)) return;

    try {
      if (isValidDbId(target.id)) {
        await api.delete(`/product-results/${target.id}`);
      }
      const updated = productResults.filter((item) => item.id !== target.id);
      setProductResults(updated);
      writeCache(PRODUCT_RESULT_STORAGE_KEY, updated);

      if (typeof swalToast === 'function') {
        swalToast('Draft Product Result berhasil dihapus.', 'success');
      }
    } catch (error) {
      if (typeof swalToast === 'function') {
        swalToast(error.response?.data?.message || 'Gagal menghapus data Product Result.', 'error');
      }
    }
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
                    const woCode = wo.woNo || wo.wo_no || wo.document_number;
                    const prodLabel = resolveWoProductName(wo) || 'Produk WO';
                    return (
                      <option key={`${wo.id || woCode}-${idx}`} value={woCode}>
                        {woCode} — {prodLabel} ({wo.targetQty || wo.target_qty || wo.quantity || 1} Unit)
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
                    step="1"
                    value={formData.qtyIn}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFormData({ ...formData, qtyIn: val === '' ? '' : Number(val) });
                    }}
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

      {/* Switcher Tab Daftar & History Per Bulan */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 bg-slate-900 p-4 rounded-2xl border border-slate-800 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('list')}
            className={`px-4 py-2 rounded-xl text-sm font-semibold flex items-center gap-2 transition cursor-pointer ${
              activeTab === 'list'
                ? 'bg-emerald-500 text-slate-950 shadow'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <List className="h-4 w-4" />
            <span>Daftar Hasil Produksi</span>
            <span className={`px-2 py-0.5 text-xs rounded-full ${activeTab === 'list' ? 'bg-black/20' : 'bg-slate-700'}`}>
              {productResults.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('history');
              setExpandedHistoryMonthKey(null);
            }}
            className={`px-4 py-2 rounded-xl text-sm font-semibold flex items-center gap-2 transition cursor-pointer ${
              activeTab === 'history'
                ? 'bg-indigo-600 text-white shadow'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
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
              onChange={(e) => {
                setMonthFilter(e.target.value);
                pagination.setCurrentPage(1);
              }}
              className="px-3 py-2 bg-slate-950 border border-slate-800 text-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-emerald-500"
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
        <>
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
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    pagination.setCurrentPage(1);
                  }}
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
                        <td className="p-5 text-slate-300">{extractCleanDate(item) || '-'}</td>
                        <td className="p-5 font-mono font-bold text-emerald-400">
                          <Package className="h-4 w-4 inline mr-2 text-slate-400" />
                          {item.prNo}
                        </td>
                        <td className="p-5 font-mono text-sky-400">{item.refWO || '-'}</td>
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
                          {item.status === 'Draft' ? (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleApproveDraft(item)}
                                disabled={saving}
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500 text-emerald-300 hover:text-slate-950 border border-emerald-500/30 text-xs font-bold transition cursor-pointer inline-flex items-center gap-1"
                                title="Setujui & Masukkan ke Stok Gudang"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" /> Setujui
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDelete(item)}
                                className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-600 text-rose-400 hover:text-white transition cursor-pointer"
                                title="Hapus Draft"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          ) : (
                            <span className="text-xs text-slate-500">Terkunci</span>
                          )}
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
        </>
      ) : (
        /* ---------- TAB 2: HISTORY PER BULAN (INLINE ACCORDION) ---------- */
        <div className="bg-slate-900 rounded-2xl border border-slate-800 p-6 space-y-4">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
            <div>
              <h2 className="text-lg font-bold text-white">
                Catatan History Product Result Per Bulan
              </h2>
              <p className="text-xs text-slate-400">
                Rekap serah terima hasil produksi barang jadi ke gudang otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk langsung membuka rinciannya.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-400 uppercase">Tahun:</span>
              <select
                value={selectedHistoryYear}
                onChange={(e) => {
                  setSelectedHistoryYear(Number(e.target.value));
                  setExpandedHistoryMonthKey(null);
                }}
                className="px-3 py-1.5 bg-slate-950 border border-slate-800 text-slate-200 rounded-xl text-sm font-semibold outline-none focus:ring-2 focus:ring-emerald-500"
              >
                {availableYears.map((yr) => (
                  <option key={yr} value={yr}>{yr}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-800 rounded-xl">
            <table className="min-w-full divide-y divide-slate-800">
              <thead className="bg-slate-950 border-b border-slate-800">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-slate-400 uppercase">Periode Bulan</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-400 uppercase">Total Dokumen</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-400 uppercase">Disetujui</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-400 uppercase">Draft</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-400 uppercase">Total Unit Masuk</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-400 uppercase">Catatan / Detail</th>
                </tr>
              </thead>
              <tbody className="bg-slate-900 divide-y divide-slate-800">
                {monthlyHistoryRecords.map((rec) => {
                  const isSelected = expandedHistoryMonthKey === rec.key;
                  return (
                    <React.Fragment key={rec.key}>
                      <tr
                        onClick={() => setExpandedHistoryMonthKey(isSelected ? null : rec.key)}
                        className={`transition cursor-pointer ${
                          isSelected
                            ? 'bg-emerald-950/50'
                            : 'hover:bg-slate-800/50'
                        }`}
                      >
                        <td className="px-6 py-3.5 whitespace-nowrap text-sm font-semibold text-white">
                          <div className="flex items-center gap-2">
                            <Calendar className="h-4 w-4 text-emerald-400" />
                            <span>{rec.label}</span>
                            {rec.isPastMonth ? (
                              <span className="px-2 py-0.5 text-[10px] rounded bg-slate-800 text-slate-300 border border-slate-700">
                                Arsip Bulan Lalu
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 text-[10px] rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                Bulan Berjalan
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-bold text-slate-200">
                          {rec.totalDocs} Dokumen
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-emerald-400 font-semibold">
                          {rec.approvedCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-amber-400 font-semibold">
                          {rec.draftCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-bold text-emerald-400">
                          {rec.totalQtyIn} Unit
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedHistoryMonthKey(isSelected ? null : rec.key);
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 transition cursor-pointer"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            <span>{isSelected ? 'Tutup Rincian' : 'Lihat Rincian'}</span>
                            <ChevronRight className={`h-3.5 w-3.5 transition-transform ${isSelected ? 'rotate-90' : ''}`} />
                          </button>
                        </td>
                      </tr>

                      {isSelected && (
                        <tr>
                          <td colSpan={6} className="p-4 bg-slate-950 border-t border-slate-800">
                            <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 space-y-3">
                              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-800 pb-2.5">
                                <div>
                                  <h3 className="text-sm font-bold text-white">
                                    Rincian Hasil Produksi — {rec.label}
                                  </h3>
                                  <p className="text-xs text-slate-400">
                                    Total {rec.totalDocs} dokumen • Disetujui: {rec.approvedCount} • Total Masuk Inventory: {rec.totalQtyIn} Unit
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setExpandedHistoryMonthKey(null)}
                                  className="text-xs text-slate-300 hover:text-white px-2.5 py-1 rounded bg-slate-800 cursor-pointer"
                                >
                                  Tutup
                                </button>
                              </div>

                              {rec.items.length === 0 ? (
                                <p className="text-sm text-slate-500 py-4 text-center">
                                  Tidak ada catatan hasil produksi pada bulan {rec.label}.
                                </p>
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="min-w-full divide-y divide-slate-800 text-sm">
                                    <thead>
                                      <tr className="text-left text-xs uppercase text-slate-400 border-b border-slate-800">
                                        <th className="py-2 px-3">Tanggal</th>
                                        <th className="py-2 px-3">No. Hasil Produksi</th>
                                        <th className="py-2 px-3">Ref. WO</th>
                                        <th className="py-2 px-3">Produk Jadi</th>
                                        <th className="py-2 px-3 text-center">Qty Masuk</th>
                                        <th className="py-2 px-3 text-center">Status</th>
                                        <th className="py-2 px-3 text-center">Aksi</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-800">
                                      {rec.items.map((prItem, i) => (
                                        <tr key={`${prItem.prNo || prItem.id || 'pr'}-${i}`} className="hover:bg-slate-800/50">
                                          <td className="py-2 px-3 text-slate-400 whitespace-nowrap">
                                            {extractCleanDate(prItem) || '-'}
                                          </td>
                                          <td className="py-2 px-3 font-mono font-bold text-emerald-400 whitespace-nowrap">
                                            {prItem.prNo}
                                          </td>
                                          <td className="py-2 px-3 font-mono text-sky-400 text-xs whitespace-nowrap">
                                            {prItem.refWO || '-'}
                                          </td>
                                          <td className="py-2 px-3 text-white font-medium">
                                            {prItem.product}
                                          </td>
                                          <td className="py-2 px-3 text-center text-slate-200 font-semibold whitespace-nowrap">
                                            {prItem.qtyIn} {prItem.unit || 'Unit'}
                                          </td>
                                          <td className="py-2 px-3 text-center whitespace-nowrap">
                                            <span
                                              className={`px-2 py-0.5 rounded-full text-xs font-semibold inline-flex items-center gap-1 ${getStatusBadge(
                                                prItem.status
                                              )}`}
                                            >
                                              {prItem.status === 'Disetujui' && <CheckCircle2 className="h-3 w-3" />}
                                              {prItem.status}
                                            </span>
                                          </td>
                                          <td className="py-2 px-3 text-center whitespace-nowrap">
                                            {prItem.status === 'Draft' ? (
                                              <div className="inline-flex items-center gap-2">
                                                <button
                                                  type="button"
                                                  onClick={() => handleApproveDraft(prItem)}
                                                  className="text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                                >
                                                  <CheckCircle2 className="h-3.5 w-3.5" /> Setujui
                                                </button>
                                                <button
                                                  type="button"
                                                  onClick={() => handleDelete(prItem)}
                                                  className="text-rose-400 hover:text-rose-300 inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                                >
                                                  <Trash2 className="h-3.5 w-3.5" /> Hapus
                                                </button>
                                              </div>
                                            ) : (
                                              <span className="text-xs text-slate-500">Terkunci</span>
                                            )}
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