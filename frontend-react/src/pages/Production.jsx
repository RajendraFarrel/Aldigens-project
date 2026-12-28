import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertCircle, ArrowLeft, Calendar, CheckCircle2, ChevronRight, Factory,
  FileSpreadsheet, FileText, Hash, History, Layers, List, PlayCircle, PlusCircle, RefreshCw,
  Search, Warehouse, Wrench, X,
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

const MONTH_NAME_MAP = {
  jan: 1, januari: 1, january: 1,
  feb: 2, februari: 2, february: 2,
  mar: 3, maret: 3, march: 3,
  apr: 4, april: 4,
  mei: 5, may: 5,
  jun: 6, juni: 6, june: 6,
  jul: 7, juli: 7, july: 7,
  agu: 8, agt: 8, aug: 8, agustus: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  okt: 10, oct: 10, oktober: 10, october: 10,
  nov: 11, nop: 11, november: 11,
  des: 12, dec: 12, desember: 12, december: 12,
};

const todayIsoLocal = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const isValidDbId = (id) => {
  const num = Number(id);
  return Number.isInteger(num) && num > 0 && num < 2147483647;
};

const parseDateToIso = (value) => {
  const s = String(value ?? '').trim();
  if (!s) return '';

  const isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }

  const dmyMatch = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmyMatch) {
    return `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
  }

  const dMonYMatch = s.match(/^(\d{1,2})\s+([a-zA-Z]+)\.?\s+(\d{4})/);
  if (dMonYMatch) {
    const monthNum = MONTH_NAME_MAP[dMonYMatch[2].toLowerCase()];
    if (monthNum) {
      return `${dMonYMatch[3]}-${String(monthNum).padStart(2, '0')}-${dMonYMatch[1].padStart(2, '0')}`;
    }
  }

  const monDYMatch = s.match(/^([a-zA-Z]+)\.?\s+(\d{1,2}),?\s+(\d{4})/);
  if (monDYMatch) {
    const monthNum = MONTH_NAME_MAP[monDYMatch[1].toLowerCase()];
    if (monthNum) {
      return `${monDYMatch[3]}-${String(monthNum).padStart(2, '0')}-${monDYMatch[2].padStart(2, '0')}`;
    }
  }

  return '';
};

const extractCleanDate = (item) => {
  const candidates = [item?.production_date, item?.date, item?.created_at];
  for (const candidate of candidates) {
    const parsed = parseDateToIso(candidate);
    if (parsed) return parsed;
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

const getProdStatusCategory = (status) => {
  const st = String(status || '').trim().toUpperCase();
  if (!st || st === 'SELESAI' || st === 'COMPLETED' || st === 'DONE') return 'DONE';
  if (
    st === 'DALAM PROSES' ||
    st === 'IN PROGRESS' ||
    st === 'PROSES' ||
    st === 'DIPROSES' ||
    st === 'ON PROGRESS'
  ) {
    return 'IN_PROGRESS';
  }
  if (st === 'DIBATALKAN' || st === 'CANCELLED' || st === 'BATAL') return 'CANCELLED';
  return 'WAITING';
};

const getStatusBadgeClass = (status) => {
  const category = getProdStatusCategory(status);
  if (category === 'DONE') {
    return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30';
  }
  if (category === 'IN_PROGRESS') {
    return 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-500/30';
  }
  if (category === 'CANCELLED') {
    return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30';
  }
  return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30';
};

const normalizeStatusLabel = (status) => {
  const raw = String(status || '').trim();
  if (!raw || raw.toUpperCase() === 'COMPLETED') return 'Selesai';
  return raw;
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

const getWoCode = (wo) => String(wo?.woNo || wo?.wo_no || wo?.document_number || '').trim();
const getWoProductName = (wo) => wo?.product?.name || wo?.product || wo?.model_bracket || '-';

const readMergedWorkOrders = (apiList = []) => {
  const listA = readCache(WO_STORAGE_KEY);
  const listB = readCache(WO_ALT_STORAGE_KEY);
  const mergedMap = new Map();

  [...listB, ...listA].forEach((item) => {
    const code = getWoCode(item);
    if (code) mergedMap.set(code, item);
  });

  (Array.isArray(apiList) ? apiList : []).forEach((item) => {
    const code = getWoCode(item);
    if (code) {
      const prev = mergedMap.get(code);
      mergedMap.set(code, { ...prev, ...item });
    }
  });

  return Array.from(mergedMap.values());
};

const sortNewestProduction = (list = []) =>
  [...list].sort((a, b) => {
    const dateA = extractCleanDate(a);
    const dateB = extractCleanDate(b);
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    const idA = isValidDbId(a?.id) ? Number(a.id) : 0;
    const idB = isValidDbId(b?.id) ? Number(b.id) : 0;
    if (idB !== idA) return idB - idA;
    return String(b?.document_number || '').localeCompare(String(a?.document_number || ''));
  });

const normalizeApiProd = (item) => ({
  id: item.id,
  document_number: item.document_number,
  production_date: extractCleanDate(item),
  ref_wo: item.ref_wo || '-',
  bom_number: item.bom?.document_number || item.bom_number || '-',
  product_name: item.bom?.product?.name || item.product_name || '-',
  quantity: item.quantity,
  status: normalizeStatusLabel(item.status),
});

const normalizeLocalProd = (item) => ({
  id: item.id,
  document_number: item.prodNo || item.document_number,
  production_date: extractCleanDate(item),
  ref_wo: item.refWO || item.ref_wo || '-',
  bom_number: item.refBOM || item.bom_number || '-',
  product_name: item.productName || item.product_name || '-',
  quantity: item.actualQty ?? item.quantity ?? 1,
  status: normalizeStatusLabel(item.status),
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
    const key = String(item.document_number || item.id || '').trim();
    if (key) mergedMap.set(key, item);
  });
  apiProd.forEach((item) => {
    const key = String(item.document_number || item.id || '').trim();
    const prev = mergedMap.get(key);
    if (key) {
      mergedMap.set(key, {
        ...prev,
        ...item,
        ref_wo: item.ref_wo && item.ref_wo !== '-' ? item.ref_wo : prev?.ref_wo || '-',
        bom_number: item.bom_number && item.bom_number !== '-' ? item.bom_number : prev?.bom_number || '-',
        product_name: item.product_name && item.product_name !== '-' ? item.product_name : prev?.product_name || '-',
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

const formatDate = (itemOrValue) => {
  if (itemOrValue && typeof itemOrValue === 'object') {
    return extractCleanDate(itemOrValue) || '-';
  }
  return parseDateToIso(itemOrValue) || '-';
};

const newProdNumber = () =>
  `PROD-${todayIsoLocal().slice(0, 7).replace('-', '')}-${Math.floor(1000 + Math.random() * 9000)}`;

const emptyForm = () => ({
  document_number: newProdNumber(),
  ref_wo: '',
  bom_id: '',
  production_date: todayIsoLocal(),
  quantity: 1,
  warehouse_id: '',
  notes: '',
});

function exportProdExcelFile({
  fileName,
  recapSheetName,
  detailSheetName,
  productSheetName,
  recapRows,
  monthRecords,
  emptyText,
}) {
  const wb = XLSX.utils.book_new();

  const wsRecap = XLSX.utils.json_to_sheet(recapRows);
  wsRecap['!cols'] = [
    { wch: 20 },
    { wch: 18 },
    { wch: 15 },
    { wch: 12 },
    { wch: 15 },
    { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(wb, wsRecap, recapSheetName);

  const detailRows = monthRecords
    .flatMap((rec) =>
      (rec.items || []).map((p) => ({
        'Periode Bulan': rec.label,
        Tanggal: formatDate(p),
        'No. Dokumen': p.document_number || '-',
        'Ref. WO': p.ref_wo || '-',
        'Ref. BOM': p.bom_number || '-',
        Produk: p.product_name || '-',
        'Qty Hasil': Number(p.quantity || 0),
        Status: p.status || 'Selesai',
      }))
    )
    .map((row, idx) => ({ No: idx + 1, ...row }));

  const wsDetail = XLSX.utils.json_to_sheet(
    detailRows.length > 0 ? detailRows : [{ Info: emptyText }]
  );
  wsDetail['!cols'] = detailRows.length > 0
    ? [
      { wch: 6 },
      { wch: 18 },
      { wch: 14 },
      { wch: 18 },
      { wch: 16 },
      { wch: 18 },
      { wch: 30 },
      { wch: 14 },
      { wch: 14 },
    ]
    : [{ wch: 48 }];
  XLSX.utils.book_append_sheet(wb, wsDetail, detailSheetName);

  const prodMap = new Map();
  monthRecords.forEach((rec) => {
    (rec.items || []).forEach((p) => {
      const name = String(p.product_name || 'Tanpa Nama Produk').trim();
      const key = name.toLowerCase();
      const prev = prodMap.get(key) || {
        productName: name,
        docCount: 0,
        completedCount: 0,
        otherCount: 0,
        totalQty: 0,
        lastDate: '',
      };
      prev.docCount += 1;
      if (getProdStatusCategory(p.status) === 'DONE') prev.completedCount += 1;
      else prev.otherCount += 1;
      prev.totalQty += Number(p.quantity || 0);
      const d = extractCleanDate(p);
      if (d >= prev.lastDate) prev.lastDate = d;
      prodMap.set(key, prev);
    });
  });

  const prodRows = Array.from(prodMap.values())
    .sort((a, b) => b.totalQty - a.totalQty)
    .map((p, idx) => ({
      No: idx + 1,
      Produk: p.productName,
      'Jumlah Laporan': p.docCount,
      Selesai: p.completedCount,
      'Status Lainnya': p.otherCount,
      'Total Unit Dirakit': p.totalQty,
      'Tanggal Terakhir': p.lastDate || '-',
    }));

  const wsProd = XLSX.utils.json_to_sheet(
    prodRows.length > 0 ? prodRows : [{ Info: emptyText }]
  );
  wsProd['!cols'] = prodRows.length > 0
    ? [
      { wch: 6 },
      { wch: 30 },
      { wch: 15 },
      { wch: 12 },
      { wch: 15 },
      { wch: 18 },
      { wch: 16 },
    ]
    : [{ wch: 48 }];
  XLSX.utils.book_append_sheet(wb, wsProd, productSheetName);

  XLSX.writeFile(wb, fileName);
}

export default function Production() {
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  const [rows, setRows] = useState(buildInitialRows);
  const [boms, setBoms] = useState(() =>
    deduplicateByKey(readCache(BOM_CACHE_KEY), (b) => b.id || b.document_number)
  );
  const [workOrders, setWorkOrders] = useState(() => readMergedWorkOrders());
  const [warehouses, setWarehouses] = useState(() =>
    deduplicateByKey(readCache(WAREHOUSE_CACHE_KEY), (w) => w.id || w.code)
  );
  const [syncing, setSyncing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [viewMode, setViewMode] = useState('list'); // 'list' | 'form'
  const [activeTab, setActiveTab] = useState('list'); // 'list' | 'history'
  const [searchTerm, setSearchTerm] = useState('');
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [selectedHistoryYear, setSelectedHistoryYear] = useState(currentYear);
  const [expandedHistoryMonthKey, setExpandedHistoryMonthKey] = useState(null);

  const [form, setForm] = useState(emptyForm);
  const [woMatchStatus, setWoMatchStatus] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const prodSummary = useMemo(() => {
    const currentYm = `${currentYear}-${String(currentMonth).padStart(2, '0')}`;
    let completedCount = 0;
    let totalUnits = 0;
    let thisMonthCount = 0;
    let thisMonthUnits = 0;

    rows.forEach((r) => {
      const qty = Number(r.quantity || 0);
      const safeQty = Number.isFinite(qty) ? qty : 0;
      if (getProdStatusCategory(r.status) === 'DONE') completedCount += 1;
      totalUnits += safeQty;

      const ym = extractYearMonth(extractCleanDate(r));
      if (ym?.key === currentYm) {
        thisMonthCount += 1;
        thisMonthUnits += safeQty;
      }
    });

    return {
      totalDocs: rows.length,
      completedCount,
      otherCount: rows.length - completedCount,
      totalUnits,
      thisMonthCount,
      thisMonthUnits,
      currentMonthLabel: `${MONTHS_ID[currentMonth - 1]} ${currentYear}`,
    };
  }, [rows, currentYear, currentMonth]);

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
      const completedCount = list.filter((p) => getProdStatusCategory(p.status) === 'DONE').length;
      const otherCount = list.length - completedCount;
      const totalQtyProduced = list.reduce((sum, p) => {
        const qty = Number(p.quantity || 0);
        return sum + (Number.isFinite(qty) ? qty : 0);
      }, 0);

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

  const handleExportYearlyExcel = () => {
    if (exporting) return;
    setExporting(true);
    setError('');
    try {
      const recapRows = monthlyHistoryRecords.map((rec) => ({
        'Periode Bulan': rec.label,
        'Status Periode': rec.isPastMonth ? 'Arsip Bulan Lalu' : 'Bulan Berjalan',
        'Total Eksekusi': rec.totalDocs,
        Selesai: rec.completedCount,
        'Status Lainnya': rec.otherCount,
        'Total Unit Dirakit': rec.totalQtyProduced,
      }));

      recapRows.push({
        'Periode Bulan': `TOTAL ${selectedHistoryYear}`,
        'Status Periode': '-',
        'Total Eksekusi': monthlyHistoryRecords.reduce((s, r) => s + r.totalDocs, 0),
        Selesai: monthlyHistoryRecords.reduce((s, r) => s + r.completedCount, 0),
        'Status Lainnya': monthlyHistoryRecords.reduce((s, r) => s + r.otherCount, 0),
        'Total Unit Dirakit': monthlyHistoryRecords.reduce((s, r) => s + r.totalQtyProduced, 0),
      });

      exportProdExcelFile({
        fileName: `Rekap_Production_${selectedHistoryYear}.xlsx`,
        recapSheetName: `Rekap ${selectedHistoryYear}`,
        detailSheetName: `Rincian PROD ${selectedHistoryYear}`,
        productSheetName: `Per Produk ${selectedHistoryYear}`,
        recapRows,
        monthRecords: monthlyHistoryRecords,
        emptyText: `Belum ada data Eksekusi Produksi di tahun ${selectedHistoryYear}.`,
      });

      setMessage(`Rekap Excel tahun ${selectedHistoryYear} berhasil diunduh!`);
    } catch (err) {
      console.error('Gagal export Excel Production:', err);
      setError(err.message || 'Terjadi kesalahan saat membuat file Excel.');
    } finally {
      setExporting(false);
    }
  };

  const handleExportMonthExcel = (rec) => {
    if (!rec || exporting) return;
    setExporting(true);
    setError('');
    try {
      const recapRows = [{
        'Periode Bulan': rec.label,
        'Status Periode': rec.isPastMonth ? 'Arsip Bulan Lalu' : 'Bulan Berjalan',
        'Total Eksekusi': rec.totalDocs,
        Selesai: rec.completedCount,
        'Status Lainnya': rec.otherCount,
        'Total Unit Dirakit': rec.totalQtyProduced,
      }];

      const safeLabel = String(rec.label).replace(/\s+/g, '_');
      exportProdExcelFile({
        fileName: `Production_${safeLabel}.xlsx`,
        recapSheetName: 'Rekap',
        detailSheetName: 'Rincian PROD',
        productSheetName: 'Per Produk',
        recapRows,
        monthRecords: [rec],
        emptyText: `Belum ada data Eksekusi Produksi pada bulan ${rec.label}.`,
      });

      setMessage(`Excel ${rec.label} berhasil diunduh!`);
    } catch (err) {
      console.error('Gagal export Excel bulanan Production:', err);
      setError(err.message || 'Terjadi kesalahan saat membuat file Excel.');
    } finally {
      setExporting(false);
    }
  };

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

  const handleOpenAddForm = () => {
    setError('');
    setMessage('');
    setWoMatchStatus(null);
    setForm(emptyForm());
    setViewMode('form');
  };

  const handleBackToList = () => {
    setError('');
    setWoMatchStatus(null);
    setViewMode('list');
  };

  const handleWoChange = (e) => {
    const selectedWoNo = e.target.value;
    const wo = workOrders.find((w) => getWoCode(w) === selectedWoNo);
    if (wo) {
      const targetBomNo = String(wo.refBOM || wo.bom_number || wo.bom?.document_number || '').trim();
      const targetBomId = wo.bom_id || wo.bom?.id;
      const matchedBom = boms.find(
        (b) =>
          (targetBomId && String(b.id) === String(targetBomId)) ||
          (targetBomNo && String(b.document_number) === targetBomNo)
      );
      const prodLabel = getWoProductName(wo);

      setForm((prev) => ({
        ...prev,
        ref_wo: selectedWoNo,
        bom_id: matchedBom ? String(matchedBom.id) : prev.bom_id,
        quantity: Number(wo.targetQty || wo.target_qty || wo.quantity || 1),
        notes: prev.notes || `Hasil perakitan ${prodLabel}`,
      }));

      setWoMatchStatus(
        matchedBom
          ? { matched: true, woCode: selectedWoNo, bomDoc: matchedBom.document_number }
          : { matched: false, woCode: selectedWoNo, bomDoc: targetBomNo }
      );
    } else {
      setForm((prev) => ({ ...prev, ref_wo: '' }));
      setWoMatchStatus(null);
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
    const selectedWo = workOrders.find((w) => getWoCode(w) === form.ref_wo);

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
          getWoProductName(selectedWo) ||
          'Produk Manufaktur',
        actualQty: qtyNum,
        quantity: qtyNum,
        warehouse_id: apiPayload.warehouse_id,
        notes: apiPayload.notes,
        status: normalizeStatusLabel(createdApi?.status),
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
      setForm(emptyForm());
      setWoMatchStatus(null);
      pagination.setCurrentPage(1);
      setActiveTab('list');
      setViewMode('list');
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

  if (viewMode === 'form') {
    return (
      <div className="p-6 bg-white dark:bg-slate-800 rounded-lg shadow space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-gray-200 dark:border-slate-700">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={handleBackToList}
              className="p-2 bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-600 dark:text-slate-300 transition cursor-pointer"
              title="Kembali ke daftar"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Catat Laporan Hasil Perakitan
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Pencatatan progres perakitan &amp; hasil QC workshop (mutasi stok diproses di Material Release &amp; Product Result).
              </p>
            </div>
          </div>

          <span className="self-start sm:self-center px-3.5 py-1.5 bg-blue-500/15 border border-blue-500/30 text-blue-700 dark:text-blue-300 rounded-lg text-xs font-mono font-bold">
            {form.document_number || 'PROD-BARU'}
          </span>
        </div>

        {error && (
          <div className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 text-sm border border-rose-200 dark:border-rose-500/30 flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => setError('')}
              className="text-rose-500 hover:text-rose-700 dark:hover:text-rose-200 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        <form onSubmit={submit} className="space-y-5">
          <div className="bg-slate-50 dark:bg-slate-900/70 p-5 rounded-xl border border-indigo-200 dark:border-indigo-500/30 space-y-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 flex items-center gap-2">
              <Factory className="h-4 w-4" /> Referensi Work Order &amp; Formula BOM
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5 flex items-center gap-1.5">
                  <Wrench className="w-3.5 h-3.5 text-slate-400" /> Referensi Work Order (Opsional)
                </label>
                <select
                  value={form.ref_wo}
                  onChange={handleWoChange}
                  className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
                >
                  <option value="">-- Pilih Work Order ({workOrders.length} tersedia) --</option>
                  {workOrders.map((wo, idx) => {
                    const woCode = getWoCode(wo);
                    if (!woCode) return null;
                    const prodName = getWoProductName(wo);
                    const statusLabel = wo.status ? ` [${wo.status}]` : '';
                    return (
                      <option key={`${wo.id || woCode}-${idx}`} value={woCode}>
                        {woCode} — {prodName} ({wo.targetQty || wo.target_qty || wo.quantity || 1} Unit){statusLabel}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <label className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5 flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-slate-400" /> Referensi BOM <span className="text-rose-500">*</span>
                </label>
                <select
                  required
                  value={form.bom_id}
                  onChange={(e) => setForm({ ...form, bom_id: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
                >
                  <option value="">-- Pilih Formula BOM ({boms.length} tersedia) --</option>
                  {boms.map((b, idx) => {
                    const st = String(b.status || '').toUpperCase();
                    const statusTag = st === 'DRAFT' ? ' [DRAFT]' : st === 'NONAKTIF' ? ' [NONAKTIF]' : '';
                    return (
                      <option key={`${b.id || b.document_number}-${idx}`} value={b.id}>
                        {b.document_number} — {b.product?.part_number ? `[${b.product.part_number}] ` : ''}
                        {b.product?.name || 'Produk Manufaktur'}
                        {statusTag}
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>

            {woMatchStatus && (
              woMatchStatus.matched ? (
                <p className="text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    Formula BOM {woMatchStatus.bomDoc} otomatis terhubung dari {woMatchStatus.woCode}.
                  </span>
                </p>
              ) : (
                <p className="text-xs text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {woMatchStatus.woCode} belum terhubung otomatis ke BOM{woMatchStatus.bomDoc ? ` (${woMatchStatus.bomDoc})` : ''}. Pilih Formula BOM secara manual.
                  </span>
                </p>
              )
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-50 dark:bg-slate-900/70 p-5 rounded-xl border border-slate-200 dark:border-slate-700">
            <div>
              <label className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5 flex items-center gap-1.5">
                <Hash className="w-3.5 h-3.5 text-slate-400" /> Nomor Dokumen <span className="text-rose-500">*</span>
              </label>
              <input
                required
                value={form.document_number}
                onChange={(e) => setForm({ ...form, document_number: e.target.value })}
                placeholder="Nomor produksi..."
                className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white font-mono outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-slate-400" /> Tanggal Produksi <span className="text-rose-500">*</span>
              </label>
              <input
                required
                type="date"
                value={form.production_date}
                onChange={(e) => setForm({ ...form, production_date: e.target.value })}
                className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                Kuantitas Hasil Jadi <span className="text-rose-500">*</span>
              </label>
              <input
                required
                min="0.001"
                type="number"
                step="any"
                value={form.quantity}
                onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                placeholder="Jumlah produk jadi..."
                className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white font-bold outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5 flex items-center gap-1.5">
                <Warehouse className="w-3.5 h-3.5 text-slate-400" /> Lokasi Workshop / Gudang
              </label>
              <select
                value={form.warehouse_id}
                onChange={(e) => setForm({ ...form, warehouse_id: e.target.value })}
                className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
              >
                <option value="">Warehouse Utama</option>
                {warehouses.map((w, idx) => (
                  <option key={`${w.id || w.code}-${idx}`} value={w.id}>
                    {w.code} — {w.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                Catatan Produksi &amp; QC
              </label>
              <input
                type="text"
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                placeholder="Catatan hasil perakitan / quality control (opsional)..."
                className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-gray-200 dark:border-slate-700">
            <button
              type="button"
              onClick={handleBackToList}
              className="px-4 py-2 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg text-sm font-medium transition cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex items-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-700 px-5 py-2 text-sm font-medium text-white disabled:opacity-50 transition cursor-pointer"
            >
              {submitting ? <RefreshCw className="h-4 w-4 animate-spin" /> : <PlayCircle className="h-4 w-4" />}
              <span>{submitting ? 'Menyimpan...' : 'Simpan Catatan Produksi'}</span>
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="p-6 bg-white dark:bg-slate-800 rounded-lg shadow space-y-5">
      {/* KPI Summary Cards & Search Bar */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Total Laporan Produksi
            </span>
            <Layers className="h-5 w-5 text-blue-500 dark:text-blue-400" />
          </div>
          <div className="mt-2">
            <p className="text-2xl font-bold text-blue-600 dark:text-blue-400">
              {prodSummary.totalDocs} Laporan
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Bulan ini: {prodSummary.thisMonthCount} • Status lain: {prodSummary.otherCount}
            </p>
          </div>
        </div>

        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Total Unit Dirakit
            </span>
            <CheckCircle2 className="h-5 w-5 text-emerald-500 dark:text-emerald-400" />
          </div>
          <div className="mt-2">
            <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
              {formatQty(prodSummary.totalUnits)} Unit
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Selesai: {prodSummary.completedCount} laporan • Bulan ini: {formatQty(prodSummary.thisMonthUnits)} Unit
            </p>
          </div>
        </div>

        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-center">
          <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
            Cari No. PROD / WO / BOM / Produk
          </label>
          <div className="relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder="No. PROD, WO, BOM, atau Produk..."
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                pagination.setCurrentPage(1);
                if (activeTab !== 'list') setActiveTab('list');
              }}
              className="w-full pl-9 pr-8 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-slate-100 rounded-lg text-sm focus:outline-none focus:border-blue-500"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => {
                  setSearchTerm('');
                  pagination.setCurrentPage(1);
                }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-white cursor-pointer"
                title="Hapus pencarian"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Feedback Banner */}
      {error && (
        <div className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 text-sm border border-rose-200 dark:border-rose-500/30 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError('')}
            className="text-rose-500 hover:text-rose-700 dark:hover:text-rose-200 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {message && (
        <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 text-sm border border-emerald-200 dark:border-emerald-500/30 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{message}</span>
          </div>
          <button
            type="button"
            onClick={() => setMessage('')}
            className="text-emerald-600 hover:text-emerald-800 dark:hover:text-emerald-200 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Switcher Tab & Actions */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 border-b border-gray-200 dark:border-slate-700 pb-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('list')}
            className={`px-4 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 transition cursor-pointer ${
              activeTab === 'list'
                ? 'bg-blue-600 text-white shadow'
                : 'bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <List className="h-4 w-4" />
            <span>Daftar Eksekusi Produksi</span>
            <span
              className={`ml-1 px-2 py-0.5 text-xs rounded-full ${
                activeTab === 'list'
                  ? 'bg-black/20 text-white'
                  : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
              }`}
            >
              {filteredRows.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('history');
              setExpandedHistoryMonthKey(null);
            }}
            className={`px-4 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 transition cursor-pointer ${
              activeTab === 'history'
                ? 'bg-indigo-600 text-white shadow'
                : 'bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <History className="h-4 w-4" />
            <span>History Per Bulan</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3 w-full lg:w-auto justify-end">
          {activeTab === 'list' && (
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-slate-400" />
              <select
                value={monthFilter}
                onChange={(e) => {
                  setMonthFilter(e.target.value);
                  pagination.setCurrentPage(1);
                }}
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

          <button
            type="button"
            disabled={syncing}
            onClick={load}
            className="p-2 rounded-lg bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
            title="Sinkronkan Data Produksi"
          >
            <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={handleOpenAddForm}
            className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-medium flex items-center space-x-2 transition cursor-pointer"
          >
            <PlusCircle className="h-4 w-4" />
            <span>Catat Produksi</span>
          </button>
        </div>
      </div>

      {activeTab === 'list' ? (
        /* ---------- TAB 1: DAFTAR EKSEKUSI PRODUKSI ---------- */
        <div>
          <div className="flex justify-between items-center mb-3">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              {monthFilter === 'ALL'
                ? 'Semua Data Eksekusi Produksi'
                : `Eksekusi Produksi Bulan ${formatMonthLabel(monthFilter)}`}
            </h2>
            {(monthFilter !== 'ALL' || searchTerm) && (
              <button
                type="button"
                onClick={() => {
                  setMonthFilter('ALL');
                  setSearchTerm('');
                  pagination.setCurrentPage(1);
                }}
                className="text-xs text-blue-500 dark:text-blue-400 hover:underline cursor-pointer"
              >
                Reset Filter
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200 dark:divide-slate-700">
              <thead className="bg-gray-50 dark:bg-slate-900">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Tanggal</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">No. Dokumen</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Ref. WO / BOM</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Produk</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Qty Hasil</th>
                  <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Status</th>
                </tr>
              </thead>
              <tbody className="bg-white dark:bg-slate-800 divide-y divide-gray-200 dark:divide-slate-700">
                {syncing && rows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-8 text-center text-sm text-slate-400">
                      <RefreshCw className="h-4 w-4 animate-spin inline mr-2" /> Memuat data produksi...
                    </td>
                  </tr>
                ) : filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                      <div className="flex flex-col items-center justify-center space-y-2">
                        <Layers className="w-10 h-10 text-slate-400 dark:text-slate-500" />
                        <p className="font-medium">
                          {searchTerm
                            ? `Tidak ada catatan produksi yang cocok dengan "${searchTerm}".`
                            : 'Belum ada data riwayat produksi.'}
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  pagination.paginatedItems.map((r, idx) => (
                    <tr
                      key={`${r.document_number || r.id || 'prod'}-${idx}`}
                      className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition"
                    >
                      <td className="px-4 py-3.5 whitespace-nowrap text-sm text-slate-600 dark:text-slate-300">
                        {formatDate(r)}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap text-sm font-mono font-bold text-blue-600 dark:text-blue-400">
                        {r.document_number}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap text-xs font-mono">
                        {r.ref_wo && r.ref_wo !== '-' ? (
                          <div className="text-indigo-600 dark:text-indigo-400 font-semibold">{r.ref_wo}</div>
                        ) : null}
                        <div className="text-slate-500 dark:text-slate-400">{r.bom_number || '-'}</div>
                      </td>
                      <td className="px-4 py-3.5 text-sm font-semibold text-slate-900 dark:text-white">
                        {r.product_name}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap text-sm font-semibold text-slate-700 dark:text-slate-200">
                        {formatQty(r.quantity)} Unit
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap text-center">
                        <span
                          className={`inline-flex items-center whitespace-nowrap px-2.5 py-1 text-xs font-semibold rounded-full ${getStatusBadgeClass(r.status)}`}
                        >
                          {r.status}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>

            <Pagination
              currentPage={pagination.currentPage}
              totalItems={pagination.totalItems}
              pageSize={pagination.pageSize}
              onPageChange={pagination.setCurrentPage}
              onPageSizeChange={pagination.setPageSize}
            />
          </div>
        </div>
      ) : (
        /* ---------- TAB 2: HISTORY PER BULAN ---------- */
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Catatan History Eksekusi Produksi Per Bulan
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Rekap laporan perakitan &amp; QC workshop otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk membuka rinciannya.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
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

              <button
                type="button"
                onClick={handleExportYearlyExcel}
                disabled={exporting}
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-lg text-sm font-semibold transition cursor-pointer"
                title={`Export rekap Excel tahun ${selectedHistoryYear}`}
              >
                <FileSpreadsheet className="h-4 w-4" />
                <span>{exporting ? 'Menyiapkan...' : 'Export Excel'}</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto border border-gray-200 dark:border-slate-700 rounded-xl">
            <table className="min-w-full divide-y divide-gray-200 dark:divide-slate-700">
              <thead className="bg-gray-50 dark:bg-slate-900">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Periode Bulan</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Total Eksekusi</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Selesai</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Status Lainnya</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Total Unit Dirakit</th>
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
                        className={`transition cursor-pointer ${
                          isSelected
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
                          {rec.totalDocs} Laporan
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                          {rec.completedCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-semibold text-amber-600 dark:text-amber-400">
                          {rec.otherCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-bold text-slate-800 dark:text-slate-200">
                          {formatQty(rec.totalQtyProduced)} Unit
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              disabled={rec.totalDocs === 0 || exporting}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleExportMonthExcel(rec);
                              }}
                              className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-40 disabled:cursor-not-allowed text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 transition cursor-pointer"
                              title={`Export Excel ${rec.label}`}
                            >
                              <FileSpreadsheet className="h-3.5 w-3.5" />
                              <span>Excel</span>
                            </button>

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setExpandedHistoryMonthKey(isSelected ? null : rec.key);
                              }}
                              className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 px-3 py-1 rounded-lg text-xs font-semibold bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30 transition cursor-pointer"
                            >
                              <FileText className="h-3.5 w-3.5" />
                              <span>{isSelected ? 'Tutup Rincian' : 'Lihat Rincian'}</span>
                              <ChevronRight className={`h-3.5 w-3.5 transition-transform ${isSelected ? 'rotate-90' : ''}`} />
                            </button>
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
                                    Rincian Eksekusi Produksi — {rec.label}
                                  </h3>
                                  <p className="text-xs text-slate-500 dark:text-slate-400">
                                    Total {rec.totalDocs} laporan • Selesai: {rec.completedCount} • Total Hasil: {formatQty(rec.totalQtyProduced)} Unit
                                  </p>
                                </div>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={rec.totalDocs === 0 || exporting}
                                    onClick={() => handleExportMonthExcel(rec)}
                                    className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-white px-2.5 py-1 rounded transition cursor-pointer"
                                  >
                                    <FileSpreadsheet className="h-3.5 w-3.5" />
                                    <span>Export Bulan Ini</span>
                                  </button>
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
                                  Tidak ada catatan eksekusi produksi pada bulan {rec.label}.
                                </p>
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                                    <thead>
                                      <tr className="text-left text-xs uppercase text-slate-500 dark:text-slate-400">
                                        <th className="py-2 px-3">Tanggal</th>
                                        <th className="py-2 px-3">No. Dokumen</th>
                                        <th className="py-2 px-3">Ref. WO / BOM</th>
                                        <th className="py-2 px-3">Produk</th>
                                        <th className="py-2 px-3 text-center">Qty Hasil</th>
                                        <th className="py-2 px-3 text-center">Status</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                      {rec.items.map((pItem, i) => (
                                        <tr
                                          key={`${pItem.document_number || pItem.id || 'p'}-${i}`}
                                          className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                                        >
                                          <td className="py-2 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                            {formatDate(pItem)}
                                          </td>
                                          <td className="py-2 px-3 font-mono font-bold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                                            {pItem.document_number}
                                          </td>
                                          <td className="py-2 px-3 font-mono text-xs whitespace-nowrap">
                                            {pItem.ref_wo && pItem.ref_wo !== '-' ? (
                                              <span className="text-indigo-600 dark:text-indigo-400 font-semibold">{pItem.ref_wo} / </span>
                                            ) : null}
                                            <span className="text-slate-500 dark:text-slate-400">{pItem.bom_number}</span>
                                          </td>
                                          <td className="py-2 px-3 font-medium text-slate-800 dark:text-white">
                                            {pItem.product_name}
                                          </td>
                                          <td className="py-2 px-3 text-center font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                                            {formatQty(pItem.quantity)} Unit
                                          </td>
                                          <td className="py-2 px-3 text-center whitespace-nowrap">
                                            <span
                                              className={`inline-flex items-center whitespace-nowrap px-2 py-0.5 rounded-full text-xs font-semibold ${getStatusBadgeClass(pItem.status)}`}
                                            >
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