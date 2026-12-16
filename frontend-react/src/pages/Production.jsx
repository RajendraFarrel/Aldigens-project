import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  RefreshCw, PlayCircle, Layers, Calendar, FileText, Hash, Warehouse, Wrench,
  List, History, ChevronRight, Search,
} from 'lucide-react';
import api, { getBoms, getProductions, getWarehouses } from '../services/api';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';

const WO_STORAGE_KEY = 'aldigens_wo';
const WO_ALT_STORAGE_KEY = 'aldigens_work_orders';
const PROD_STORAGE_KEY = 'aldigens_production_output';
const PROD_CACHE_KEY = 'aldigens_productions_cache';
const BOM_CACHE_KEY = 'aldigens_bom_list';
const WAREHOUSE_CACHE_KEY = 'aldigens_warehouses_cache';

const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

const extractCleanDate = (item) => {
  const raw = String(item?.production_date || item?.date || item?.created_at || '');
  if (raw) {
    return raw.includes('T') ? raw.split('T')[0] : raw.slice(0, 10);
  }
  const prodMatch = String(item?.document_number || item?.prodNo || '').match(/PROD-(\d{4})(\d{2})-/i);
  if (prodMatch) {
    return `${prodMatch[1]}-${prodMatch[2]}-01`;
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

const readMergedWorkOrders = (apiList = []) => {
  const listA = readCache(WO_STORAGE_KEY);
  const listB = readCache(WO_ALT_STORAGE_KEY);
  return deduplicateByKey(
    [...listA, ...listB, ...(Array.isArray(apiList) ? apiList : [])],
    (w) => w.woNo || w.wo_no || w.document_number || w.id
  );
};

const sortNewestProduction = (list = []) =>
  [...list].sort((a, b) => {
    const dateA = extractCleanDate(a);
    const dateB = extractCleanDate(b);
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    return Number(b?.id || 0) - Number(a?.id || 0);
  });

const normalizeApiProd = (item) => ({
  id: item.id,
  document_number: item.document_number,
  production_date: extractCleanDate(item),
  ref_wo: item.ref_wo || '-',
  bom_number: item.bom?.document_number || '-',
  product_name: item.bom?.product?.name || '-',
  quantity: item.quantity,
  status: item.status === 'COMPLETED' || !item.status ? 'Selesai' : item.status,
});

const normalizeLocalProd = (item) => ({
  id: item.id,
  document_number: item.prodNo || item.document_number,
  production_date: extractCleanDate(item),
  ref_wo: item.refWO || item.ref_wo || '-',
  bom_number: item.refBOM || item.bom_number || '-',
  product_name: item.productName || item.product_name || '-',
  quantity: item.actualQty ?? item.quantity ?? 1,
  status: item.status === 'COMPLETED' || !item.status ? 'Selesai' : item.status,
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

  const mergedMap = new Map();
  localProd.forEach((item) => {
    const key = String(item.document_number || item.id).trim();
    if (key) mergedMap.set(key, item);
  });
  apiProd.forEach((item) => {
    const key = String(item.document_number || item.id).trim();
    const prev = mergedMap.get(key);
    if (key) {
      mergedMap.set(key, {
        ...prev,
        ...item,
        ref_wo: item.ref_wo && item.ref_wo !== '-' ? item.ref_wo : prev?.ref_wo || '-',
      });
    }
  });

  return sortNewestProduction(Array.from(mergedMap.values()));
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
  const raw = String(value);
  return raw.includes('T') ? raw.split('T')[0] : raw.slice(0, 10);
};

const newProdNumber = () =>
  `PROD-${new Date().toISOString().slice(0, 7).replace('-', '')}-${Math.floor(1000 + Math.random() * 9000)}`;

export default function Production() {
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  const [rows, setRows] = useState(buildInitialRows);
  const [boms, setBoms] = useState(() => deduplicateByKey(readCache(BOM_CACHE_KEY), (b) => b.id || b.document_number));
  const [workOrders, setWorkOrders] = useState(() => readMergedWorkOrders());
  const [warehouses, setWarehouses] = useState(() => deduplicateByKey(readCache(WAREHOUSE_CACHE_KEY), (w) => w.id || w.code));
  const [syncing, setSyncing] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Tab & Filter Bulan
  const [activeTab, setActiveTab] = useState('list'); // 'list' | 'history'
  const [searchTerm, setSearchTerm] = useState('');
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [selectedHistoryYear, setSelectedHistoryYear] = useState(currentYear);
  const [expandedHistoryMonthKey, setExpandedHistoryMonthKey] = useState(null);

  const [form, setForm] = useState({
    document_number: newProdNumber(),
    ref_wo: '',
    bom_id: '',
    production_date: new Date().toISOString().slice(0, 10),
    quantity: 1,
    warehouse_id: '',
    notes: '',
  });
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const availableMonthOptions = useMemo(() => {
    const set = new Set();
    rows.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) set.add(ym.key);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return rows.filter((item) => {
      if (monthFilter !== 'ALL') {
        const ym = extractYearMonth(extractCleanDate(item));
        if (ym?.key !== monthFilter) return false;
      }
      if (!q) return true;
      return (
        String(item.document_number || '').toLowerCase().includes(q) ||
        String(item.ref_wo || '').toLowerCase().includes(q) ||
        String(item.bom_number || '').toLowerCase().includes(q) ||
        String(item.product_name || '').toLowerCase().includes(q)
      );
    });
  }, [rows, searchTerm, monthFilter]);

  const pagination = usePagination(filteredRows, 10);

  // Rekap History Per Bulan (Januari s/d Bulan Berjalan)
  const availableYears = useMemo(() => {
    const years = new Set([currentYear]);
    rows.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) years.add(ym.year);
    });
    return Array.from(years).sort((a, b) => b - a);
  }, [rows, currentYear]);

  const monthlyHistoryRecords = useMemo(() => {
    const maxMonth = selectedHistoryYear === currentYear ? currentMonth : 12;
    const grouped = new Map();

    rows.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (!ym || ym.year !== selectedHistoryYear) return;
      if (!grouped.has(ym.key)) grouped.set(ym.key, []);
      grouped.get(ym.key).push(item);
    });

    const records = [];
    for (let m = maxMonth; m >= 1; m -= 1) {
      const key = `${selectedHistoryYear}-${String(m).padStart(2, '0')}`;
      const list = grouped.get(key) || [];
      const completedCount = list.filter((p) => (p.status || 'Selesai') === 'Selesai').length;
      const otherCount = list.length - completedCount;
      const totalQtyProduced = list.reduce((sum, p) => sum + Number(p.quantity || 0), 0);

      records.push({
        key,
        month: m,
        year: selectedHistoryYear,
        label: `${MONTHS_ID[m - 1]} ${selectedHistoryYear}`,
        isPastMonth: selectedHistoryYear < currentYear || m < currentMonth,
        items: list,
        totalDocs: list.length,
        completedCount,
        otherCount,
        totalQtyProduced,
      });
    }
    return records;
  }, [rows, selectedHistoryYear, currentYear, currentMonth]);

  const load = useCallback(async () => {
    setSyncing(true);

    try {
      const [bomRes, prodRes, whRes, woRes] = await Promise.allSettled([
        getBoms(),
        getProductions(),
        getWarehouses(),
        api.get('/work-orders'),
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

      const apiWo = woRes.status === 'fulfilled'
        ? (woRes.value?.data?.data || woRes.value?.data || [])
        : [];
      setWorkOrders(readMergedWorkOrders(apiWo));
    } finally {
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleWoChange = (e) => {
    const selectedWoNo = e.target.value;
    const wo = workOrders.find((w) => (w.woNo || w.wo_no || w.document_number) === selectedWoNo);
    if (wo) {
      const targetBomNo = String(wo.refBOM || wo.bom_number || wo.bom?.document_number || '').trim();
      const targetBomId = wo.bom_id || wo.bom?.id;
      const matchedBom = boms.find(
        (b) =>
          (targetBomId && String(b.id) === String(targetBomId)) ||
          (targetBomNo && String(b.document_number) === targetBomNo)
      );
      const prodLabel = wo.product?.name || wo.product || wo.model_bracket || selectedWoNo;

      setForm((prev) => ({
        ...prev,
        ref_wo: selectedWoNo,
        bom_id: matchedBom ? String(matchedBom.id) : prev.bom_id,
        quantity: Number(wo.targetQty || wo.target_qty || wo.quantity || 1),
        notes: prev.notes || `Hasil perakitan ${prodLabel}`,
      }));
    } else {
      setForm((prev) => ({ ...prev, ref_wo: '' }));
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError('');
    setMessage('');

    if (!form.bom_id) {
      setError('Pilih Formula BOM terlebih dahulu sebelum menyimpan catatan produksi.');
      return;
    }

    const qtyNum = Number(form.quantity);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setError('Kuantitas hasil jadi harus lebih besar dari 0.');
      return;
    }

    const selectedBom = boms.find((b) => String(b.id) === String(form.bom_id));
    const selectedWo = workOrders.find((w) => (w.woNo || w.wo_no || w.document_number) === form.ref_wo);

    const apiPayload = {
      document_number: form.document_number.trim(),
      ref_wo: form.ref_wo || null,
      bom_id: Number(form.bom_id),
      production_date: form.production_date,
      quantity: qtyNum,
      warehouse_id: form.warehouse_id ? Number(form.warehouse_id) : null,
      notes: form.notes?.trim() || null,
    };

    setSubmitting(true);
    try {
      const response = await api.post('/productions', apiPayload);
      const createdApi = response?.data?.data;

      const newRecord = {
        id: createdApi?.id || `${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
        prodNo: createdApi?.document_number || apiPayload.document_number,
        document_number: createdApi?.document_number || apiPayload.document_number,
        date: apiPayload.production_date,
        production_date: apiPayload.production_date,
        refWO: apiPayload.ref_wo || '-',
        ref_wo: apiPayload.ref_wo || '-',
        refBOM: createdApi?.bom?.document_number || selectedBom?.document_number || selectedWo?.refBOM || '-',
        productName:
          createdApi?.bom?.product?.name ||
          selectedBom?.product?.name ||
          selectedWo?.product?.name ||
          selectedWo?.product ||
          'Produk Manufaktur',
        actualQty: qtyNum,
        quantity: qtyNum,
        warehouse_id: apiPayload.warehouse_id,
        notes: apiPayload.notes,
        status: 'Selesai',
      };

      const existing = readCache(PROD_STORAGE_KEY);
      const updatedLocal = deduplicateByKey(
        [newRecord, ...existing],
        (item) => item.prodNo || item.document_number || item.id
      );
      writeCache(PROD_STORAGE_KEY, updatedLocal);

      setRows((prev) =>
        sortNewestProduction(
          deduplicateByKey(
            [normalizeLocalProd(newRecord), ...prev],
            (item) => item.document_number || item.id
          )
        )
      );

      setMessage(
        `Catatan eksekusi produksi ${apiPayload.document_number} (${formatQty(qtyNum)} Unit) berhasil disimpan ke database. Lanjutkan ke Product Result untuk menyetor stok barang jadi ke Inventory.`
      );
      setForm({
        document_number: newProdNumber(),
        ref_wo: '',
        bom_id: '',
        production_date: new Date().toISOString().slice(0, 10),
        quantity: 1,
        warehouse_id: '',
        notes: '',
      });
      load();
    } catch (requestError) {
      const validationErrors = requestError.response?.data?.errors;
      setError(
        requestError.response?.data?.message ||
          Object.values(validationErrors || {}).flat()[0] ||
          requestError.message ||
          'Catatan produksi gagal disimpan ke server.'
      );
    } finally {
      setSubmitting(false);
    }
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

      {/* Switcher Tab Eksekusi & History Per Bulan */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('list')}
            className={`px-4 py-2 rounded-xl text-sm font-semibold flex items-center gap-2 transition cursor-pointer ${
              activeTab === 'list'
                ? 'bg-blue-600 text-white shadow'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <List className="h-4 w-4" />
            <span>Eksekusi &amp; Daftar Produksi</span>
            <span className={`px-2 py-0.5 text-xs rounded-full ${activeTab === 'list' ? 'bg-black/20' : 'bg-slate-200 dark:bg-slate-700'}`}>
              {rows.length}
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
                ? 'bg-emerald-600 text-white shadow'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <History className="h-4 w-4" />
            <span>History Per Bulan</span>
          </button>
        </div>

        {activeTab === 'list' && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder="Cari No. PROD, WO, BOM, Produk..."
                value={searchTerm}
                onChange={(e) => {
                  setSearchTerm(e.target.value);
                  pagination.setCurrentPage(1);
                }}
                className="pl-9 pr-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-700 dark:text-slate-200 outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-slate-400" />
              <select
                value={monthFilter}
                onChange={(e) => {
                  setMonthFilter(e.target.value);
                  pagination.setCurrentPage(1);
                }}
                className="px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-700 dark:text-slate-200 outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="ALL">Semua Bulan</option>
                {availableMonthOptions.map((ymKey) => (
                  <option key={ymKey} value={ymKey}>
                    {formatMonthLabel(ymKey)}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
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

      {activeTab === 'list' ? (
        <>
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
                    const woCode = wo.woNo || wo.wo_no || wo.document_number;
                    const prodName = wo.product?.name || wo.product || wo.model_bracket || '-';
                    return (
                      <option key={`${wo.id || woCode}-${idx}`} value={woCode}>
                        {woCode} — {prodName} ({wo.targetQty || wo.target_qty || wo.quantity || 1} Unit)
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5 flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-slate-400" /> Referensi BOM *
                </label>
                <select
                  required
                  value={form.bom_id}
                  onChange={(e) => setForm({ ...form, bom_id: e.target.value })}
                  className="w-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-blue-500 dark:text-white"
                >
                  <option value="">-- Pilih Formula BOM --</option>
                  {boms.map((b, idx) => (
                    <option key={`${b.id || b.document_number}-${idx}`} value={b.id}>
                      {b.document_number} — {b.product?.name || 'Produk Manufaktur'}
                      {String(b.status || '').toUpperCase() === 'DRAFT' ? ' (Draft)' : ''}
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
                  min="0.001"
                  type="number"
                  step="any"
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
                disabled={submitting}
                className="px-6 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 transition text-white text-sm font-semibold shadow-lg shadow-blue-500/25 cursor-pointer flex items-center gap-2"
              >
                <PlayCircle className="w-4 h-4" />
                {submitting ? 'Menyimpan...' : 'Simpan Catatan Produksi'}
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
        </>
      ) : (
        /* ---------- TAB 2: HISTORY PER BULAN (INLINE ACCORDION) ---------- */
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm p-6 space-y-4">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
            <div>
              <h3 className="text-lg font-bold text-slate-800 dark:text-slate-100">
                Catatan History Eksekusi Produksi Per Bulan
              </h3>
              <p className="text-xs text-slate-500">
                Rekap laporan perakitan &amp; QC workshop otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk langsung membuka rinciannya.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-500 uppercase">Tahun:</span>
              <select
                value={selectedHistoryYear}
                onChange={(e) => {
                  setSelectedHistoryYear(Number(e.target.value));
                  setExpandedHistoryMonthKey(null);
                }}
                className="px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-xl text-sm font-semibold"
              >
                {availableYears.map((yr) => (
                  <option key={yr} value={yr}>{yr}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
            <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800">
              <thead className="bg-slate-50 dark:bg-slate-950/50">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-slate-500 uppercase">Periode Bulan</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-500 uppercase">Total Eksekusi</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-500 uppercase">Selesai</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-500 uppercase">Status Lainnya</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-500 uppercase">Total Unit Dirakit</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-500 uppercase">Catatan / Detail</th>
                </tr>
              </thead>
              <tbody className="bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800">
                {monthlyHistoryRecords.map((rec) => {
                  const isSelected = expandedHistoryMonthKey === rec.key;
                  return (
                    <React.Fragment key={rec.key}>
                      <tr
                        onClick={() => setExpandedHistoryMonthKey(isSelected ? null : rec.key)}
                        className={`transition cursor-pointer ${
                          isSelected
                            ? 'bg-blue-50/70 dark:bg-blue-950/30'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <td className="px-6 py-3.5 whitespace-nowrap text-sm font-semibold text-slate-800 dark:text-slate-100">
                          <div className="flex items-center gap-2">
                            <Calendar className="h-4 w-4 text-blue-500" />
                            <span>{rec.label}</span>
                            {rec.isPastMonth ? (
                              <span className="px-2 py-0.5 text-[10px] rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                                Arsip Bulan Lalu
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 text-[10px] rounded bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300">
                                Bulan Berjalan
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-bold text-slate-700 dark:text-slate-200">
                          {rec.totalDocs} Laporan
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-emerald-600 dark:text-emerald-400 font-semibold">
                          {rec.completedCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-amber-600 dark:text-amber-400 font-semibold">
                          {rec.otherCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-bold text-slate-700 dark:text-slate-200">
                          {formatQty(rec.totalQtyProduced)} Unit
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedHistoryMonthKey(isSelected ? null : rec.key);
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold bg-blue-50 hover:bg-blue-100 dark:bg-blue-500/15 dark:hover:bg-blue-500/25 text-blue-600 dark:text-blue-300 transition cursor-pointer"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            <span>{isSelected ? 'Tutup Rincian' : 'Lihat Rincian'}</span>
                            <ChevronRight className={`h-3.5 w-3.5 transition-transform ${isSelected ? 'rotate-90' : ''}`} />
                          </button>
                        </td>
                      </tr>

                      {isSelected && (
                        <tr>
                          <td colSpan={6} className="p-4 bg-slate-50/70 dark:bg-slate-950/60 border-t border-slate-200 dark:border-slate-800">
                            <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 shadow-xs">
                              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
                                <div>
                                  <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100">
                                    Rincian Eksekusi Produksi — {rec.label}
                                  </h4>
                                  <p className="text-xs text-slate-500">
                                    Total {rec.totalDocs} laporan • Selesai: {rec.completedCount} • Total Hasil: {formatQty(rec.totalQtyProduced)} Unit
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setExpandedHistoryMonthKey(null)}
                                  className="text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800 cursor-pointer"
                                >
                                  Tutup
                                </button>
                              </div>

                              {rec.items.length === 0 ? (
                                <p className="text-sm text-slate-400 py-4 text-center">
                                  Tidak ada catatan eksekusi produksi pada bulan {rec.label}.
                                </p>
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                                    <thead>
                                      <tr className="text-left text-xs uppercase text-slate-400 border-b border-slate-200 dark:border-slate-800">
                                        <th className="py-2 px-3">Tanggal</th>
                                        <th className="py-2 px-3">Nomor Dokumen</th>
                                        <th className="py-2 px-3">Ref. WO / BOM</th>
                                        <th className="py-2 px-3">Produk</th>
                                        <th className="py-2 px-3 text-center">Qty Hasil</th>
                                        <th className="py-2 px-3 text-center">Status</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                      {rec.items.map((pItem, i) => (
                                        <tr key={`${pItem.document_number || pItem.id || 'p'}-${i}`} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                          <td className="py-2 px-3 text-slate-500 whitespace-nowrap">
                                            {formatDate(pItem.production_date)}
                                          </td>
                                          <td className="py-2 px-3 font-mono font-bold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                                            {pItem.document_number}
                                          </td>
                                          <td className="py-2 px-3 font-mono text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                            {pItem.ref_wo !== '-' ? `${pItem.ref_wo} / ` : ''}
                                            {pItem.bom_number}
                                          </td>
                                          <td className="py-2 px-3 font-medium text-slate-800 dark:text-slate-200">
                                            {pItem.product_name}
                                          </td>
                                          <td className="py-2 px-3 text-center font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                                            {formatQty(pItem.quantity)} Unit
                                          </td>
                                          <td className="py-2 px-3 text-center whitespace-nowrap">
                                            <span className="inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400">
                                              {pItem.status}
                                            </span>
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