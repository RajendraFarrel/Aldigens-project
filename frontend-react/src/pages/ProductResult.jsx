import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertCircle, ArrowLeft, Calendar, CheckCircle2, ChevronRight, FileSpreadsheet, FileText,
  History, List, Package, PackageCheck, PlusCircle, RefreshCw, Save,
  Search, Trash2, Wrench, X,
} from 'lucide-react';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';
import api from '../services/api';
import { swalToast } from '../utils/swal';

const PRODUCT_RESULT_STORAGE_KEY = 'aldigens_product_result';
const PRODUCTS_STORAGE_KEY = 'aldigens_products';
const WO_STORAGE_KEY = 'aldigens_wo';
const WO_ALT_STORAGE_KEY = 'aldigens_work_orders';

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
  const candidates = [item?.date, item?.created_at];
  for (const candidate of candidates) {
    const parsed = parseDateToIso(candidate);
    if (parsed) return parsed;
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

const getStatusBadgeClass = (status) => {
  const st = String(status || '').trim().toUpperCase();
  if (st === 'DISETUJUI' || st === 'APPROVED') {
    return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30';
  }
  if (st === 'DIBATALKAN' || st === 'CANCELLED' || st === 'BATAL') {
    return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30';
  }
  return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30';
};

const normalizeStatusLabel = (status) => {
  const raw = String(status || '').trim();
  if (!raw || raw.toUpperCase() === 'APPROVED') return 'Disetujui';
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

const invalidateInventoryCache = () => {
  try {
    localStorage.removeItem(PRODUCTS_STORAGE_KEY);
  } catch {
    // abaikan error storage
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

const sortNewestResults = (list = []) =>
  [...list].sort((a, b) => {
    const dateA = extractCleanDate(a);
    const dateB = extractCleanDate(b);
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    const idA = isValidDbId(a?.id) ? Number(a.id) : 0;
    const idB = isValidDbId(b?.id) ? Number(b.id) : 0;
    if (idB !== idA) return idB - idA;
    return String(b?.prNo || '').localeCompare(String(a?.prNo || ''));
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
  status: normalizeStatusLabel(item.status),
});

const newPrNumber = () =>
  `PRST-${todayIsoLocal().slice(0, 7).replace('-', '')}-${Math.floor(1000 + Math.random() * 9000)}`;

const emptyFormData = () => ({
  prNo: newPrNumber(),
  refWO: '',
  date: todayIsoLocal(),
  product_id: '',
  part_number: '',
  product: '',
  qtyIn: 1,
  unit: 'Unit',
  status: 'Disetujui',
});

function exportPrstExcelFile({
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
    { wch: 10 },
    { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(wb, wsRecap, recapSheetName);

  const detailRows = monthRecords
    .flatMap((rec) =>
      (rec.items || []).map((r) => ({
        'Periode Bulan': rec.label,
        Tanggal: extractCleanDate(r) || '-',
        'No. Hasil Produksi': r.prNo || '-',
        'Ref. WO': r.refWO || '-',
        'Produk Jadi': r.product || '-',
        'Qty Masuk': Number(r.qtyIn || 0),
        Satuan: r.unit || 'Unit',
        Status: r.status || 'Disetujui',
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
      { wch: 20 },
      { wch: 18 },
      { wch: 30 },
      { wch: 12 },
      { wch: 10 },
      { wch: 14 },
    ]
    : [{ wch: 48 }];
  XLSX.utils.book_append_sheet(wb, wsDetail, detailSheetName);

  const prodMap = new Map();
  monthRecords.forEach((rec) => {
    (rec.items || []).forEach((r) => {
      const name = String(r.product || 'Tanpa Nama Produk').trim();
      const key = name.toLowerCase();
      const prev = prodMap.get(key) || {
        productName: name,
        docCount: 0,
        approvedCount: 0,
        draftCount: 0,
        totalQtyIn: 0,
        unit: r.unit || 'Unit',
        lastDate: '',
      };
      prev.docCount += 1;
      if (r.status === 'Disetujui') prev.approvedCount += 1;
      else prev.draftCount += 1;
      prev.totalQtyIn += Number(r.qtyIn || 0);
      const d = extractCleanDate(r);
      if (d >= prev.lastDate) prev.lastDate = d;
      prodMap.set(key, prev);
    });
  });

  const prodRows = Array.from(prodMap.values())
    .sort((a, b) => b.totalQtyIn - a.totalQtyIn)
    .map((p, idx) => ({
      No: idx + 1,
      'Produk Jadi': p.productName,
      'Jumlah Dokumen': p.docCount,
      Disetujui: p.approvedCount,
      Draft: p.draftCount,
      'Total Unit Masuk': p.totalQtyIn,
      Satuan: p.unit,
      'Tanggal Terakhir': p.lastDate || '-',
    }));

  const wsProd = XLSX.utils.json_to_sheet(
    prodRows.length > 0 ? prodRows : [{ Info: emptyText }]
  );
  wsProd['!cols'] = prodRows.length > 0
    ? [
      { wch: 6 },
      { wch: 30 },
      { wch: 16 },
      { wch: 12 },
      { wch: 10 },
      { wch: 18 },
      { wch: 10 },
      { wch: 16 },
    ]
    : [{ wch: 48 }];
  XLSX.utils.book_append_sheet(wb, wsProd, productSheetName);

  XLSX.writeFile(wb, fileName);
}

export default function ProductResult() {
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  const [searchTerm, setSearchTerm] = useState('');
  const [viewMode, setViewMode] = useState('list');
  const [formError, setFormError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [activeTab, setActiveTab] = useState('list');
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [selectedHistoryYear, setSelectedHistoryYear] = useState(currentYear);
  const [expandedHistoryMonthKey, setExpandedHistoryMonthKey] = useState(null);

  const [productResults, setProductResults] = useState(() =>
    sortNewestResults(
      deduplicateByKey(readCache(PRODUCT_RESULT_STORAGE_KEY).map(normalizeApiResult), (r) => r.prNo || r.id)
    )
  );

  const [workOrders, setWorkOrders] = useState(() => readMergedWorkOrders());
  const [formData, setFormData] = useState(emptyFormData);
  const woLoadedRef = useRef(false);

  const markWorkOrderCompleted = useCallback((woNo, finishDate, currentList = null) => {
    if (!woNo || woNo === '-') return;
    const source = Array.isArray(currentList) ? currentList : readMergedWorkOrders();
    const updatedWO = source.map((w) =>
      getWoCode(w) === woNo
        ? { ...w, status: 'Selesai', finish_date: finishDate }
        : w
    );
    setWorkOrders(updatedWO);
    writeCache(WO_STORAGE_KEY, updatedWO);
  }, []);

  const fetchWorkOrders = useCallback(async (force = false) => {
    if (!force && woLoadedRef.current) return;
    try {
      const woRes = await api.get('/work-orders');
      const apiWo = woRes?.data?.data || woRes?.data || [];
      setWorkOrders(readMergedWorkOrders(apiWo));
      woLoadedRef.current = true;
    } catch {
      setWorkOrders((prev) => readMergedWorkOrders(prev));
    }
  }, []);

  const fetchResults = useCallback(async () => {
    setSyncing(true);
    try {
      const prRes = await api.get('/product-results');
      const localList = readCache(PRODUCT_RESULT_STORAGE_KEY).map(normalizeApiResult);
      const rawApi = prRes?.data?.data || prRes?.data || [];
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
    } catch {
      const localList = readCache(PRODUCT_RESULT_STORAGE_KEY).map(normalizeApiResult);
      setProductResults(sortNewestResults(localList));
    } finally {
      setSyncing(false);
    }
  }, []);

  // Load awal hanya daftar product-results agar tidak tertahan endpoint work-orders
  useEffect(() => {
    fetchResults();
  }, [fetchResults]);

  // Lazy-load work-orders saat form dibuka
  useEffect(() => {
    if (viewMode === 'form') {
      fetchWorkOrders();
    }
  }, [viewMode, fetchWorkOrders]);

  const resultSummary = useMemo(() => {
    let approvedCount = 0;
    let draftCount = 0;
    let approvedUnits = 0;

    productResults.forEach((r) => {
      if (r.status === 'Disetujui') {
        approvedCount += 1;
        approvedUnits += Number(r.qtyIn || 0);
      } else {
        draftCount += 1;
      }
    });

    return {
      approvedCount,
      draftCount,
      approvedUnits,
      totalDocs: productResults.length,
    };
  }, [productResults]);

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

  const handleExportYearlyExcel = () => {
    if (exporting) return;
    setExporting(true);
    try {
      const recapRows = monthlyHistoryRecords.map((rec) => ({
        'Periode Bulan': rec.label,
        'Status Periode': rec.isPastMonth ? 'Arsip Bulan Lalu' : 'Bulan Berjalan',
        'Total Dokumen': rec.totalDocs,
        Disetujui: rec.approvedCount,
        Draft: rec.draftCount,
        'Total Unit Masuk': rec.totalQtyIn,
      }));

      recapRows.push({
        'Periode Bulan': `TOTAL ${selectedHistoryYear}`,
        'Status Periode': '-',
        'Total Dokumen': monthlyHistoryRecords.reduce((s, r) => s + r.totalDocs, 0),
        Disetujui: monthlyHistoryRecords.reduce((s, r) => s + r.approvedCount, 0),
        Draft: monthlyHistoryRecords.reduce((s, r) => s + r.draftCount, 0),
        'Total Unit Masuk': monthlyHistoryRecords.reduce((s, r) => s + r.totalQtyIn, 0),
      });

      exportPrstExcelFile({
        fileName: `Rekap_Product_Result_${selectedHistoryYear}.xlsx`,
        recapSheetName: `Rekap ${selectedHistoryYear}`,
        detailSheetName: `Rincian PRST ${selectedHistoryYear}`,
        productSheetName: `Per Produk ${selectedHistoryYear}`,
        recapRows,
        monthRecords: monthlyHistoryRecords,
        emptyText: `Belum ada data Product Result di tahun ${selectedHistoryYear}.`,
      });

      if (typeof swalToast === 'function') {
        swalToast(`Rekap Excel tahun ${selectedHistoryYear} berhasil diunduh!`, 'success');
      }
    } catch (err) {
      console.error('Gagal export Excel Product Result:', err);
      if (typeof swalToast === 'function') {
        swalToast(err.message || 'Terjadi kesalahan saat membuat file Excel.', 'error');
      }
    } finally {
      setExporting(false);
    }
  };

  const handleExportMonthExcel = (rec) => {
    if (!rec || exporting) return;
    setExporting(true);
    try {
      const recapRows = [{
        'Periode Bulan': rec.label,
        'Status Periode': rec.isPastMonth ? 'Arsip Bulan Lalu' : 'Bulan Berjalan',
        'Total Dokumen': rec.totalDocs,
        Disetujui: rec.approvedCount,
        Draft: rec.draftCount,
        'Total Unit Masuk': rec.totalQtyIn,
      }];

      const safeLabel = String(rec.label).replace(/\s+/g, '_');
      exportPrstExcelFile({
        fileName: `Product_Result_${safeLabel}.xlsx`,
        recapSheetName: 'Rekap',
        detailSheetName: 'Rincian PRST',
        productSheetName: 'Per Produk',
        recapRows,
        monthRecords: [rec],
        emptyText: `Belum ada data Product Result pada bulan ${rec.label}.`,
      });

      if (typeof swalToast === 'function') {
        swalToast(`Excel ${rec.label} berhasil diunduh!`, 'success');
      }
    } catch (err) {
      console.error('Gagal export Excel bulanan Product Result:', err);
      if (typeof swalToast === 'function') {
        swalToast(err.message || 'Terjadi kesalahan saat membuat file Excel.', 'error');
      }
    } finally {
      setExporting(false);
    }
  };

  const handleOpenForm = () => {
    setFormError(null);
    setWorkOrders((prev) => readMergedWorkOrders(prev));
    setFormData(emptyFormData());
    setViewMode('form');
  };

  const handleWoChange = (e) => {
    const selectedWoNo = e.target.value;
    const wo = workOrders.find((w) => getWoCode(w) === selectedWoNo);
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

      if (cleanPayload.status === 'Disetujui') {
        markWorkOrderCompleted(cleanPayload.refWO, cleanPayload.date, workOrders);
        invalidateInventoryCache();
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
      pagination.setCurrentPage(1);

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
      invalidateInventoryCache();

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
      <div className="p-6 bg-white dark:bg-slate-800 rounded-lg shadow space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-gray-200 dark:border-slate-700">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className="p-2 bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-600 dark:text-slate-300 transition cursor-pointer"
              title="Kembali ke daftar"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Catat Hasil Produksi (Product Result)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Setor barang jadi hasil rakitan ke gudang Inventory berdasarkan Work Order.
              </p>
            </div>
          </div>

          <span className="self-start sm:self-center px-3.5 py-1.5 bg-emerald-500/15 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 rounded-lg text-xs font-mono font-bold">
            {formData.prNo}
          </span>
        </div>

        {formError && (
          <div className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 text-sm border border-rose-200 dark:border-rose-500/30 flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
            <button
              type="button"
              onClick={() => setFormError(null)}
              className="text-rose-500 hover:text-rose-700 dark:hover:text-rose-200 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-5">
          <div className="bg-slate-50 dark:bg-slate-900/70 p-5 rounded-xl border border-emerald-200 dark:border-emerald-500/30">
            <label className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 mb-2 flex items-center gap-2">
              <Wrench className="h-4 w-4" /> Pilih Referensi Work Order (WO) <span className="text-rose-500">*</span>
            </label>
            <select
              required
              value={formData.refWO}
              onChange={handleWoChange}
              className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
            >
              <option value="">-- Pilih Referensi WO ({workOrders.length} tersedia) --</option>
              {workOrders.map((wo, idx) => {
                const woCode = getWoCode(wo);
                if (!woCode) return null;
                const prodLabel = resolveWoProductName(wo) || 'Produk WO';
                const statusTag = wo.status ? ` [${wo.status}]` : '';
                return (
                  <option key={`${wo.id || woCode}-${idx}`} value={woCode}>
                    {woCode} — {prodLabel} ({wo.targetQty || wo.target_qty || wo.quantity || 1} Unit){statusTag}
                  </option>
                );
              })}
            </select>
            {formData.refWO && (
              <p className="mt-2 text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>
                  Data produk {formData.product || '-'} berhasil ditarik dari {formData.refWO}.
                </span>
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-50 dark:bg-slate-900/70 p-5 rounded-xl border border-slate-200 dark:border-slate-700">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                Nama Produk Jadi (Otomatis dari WO) <span className="text-rose-500">*</span>
              </label>
              <input
                required
                type="text"
                placeholder="Otomatis terisi saat pilih WO..."
                value={formData.product}
                onChange={(e) => setFormData({ ...formData, product: e.target.value })}
                className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white font-semibold outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                Tanggal Setor <span className="text-rose-500">*</span>
              </label>
              <input
                required
                type="date"
                value={formData.date}
                onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                  Qty Masuk <span className="text-rose-500">*</span>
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
                  className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white font-bold outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                  Satuan
                </label>
                <input
                  type="text"
                  value={formData.unit}
                  onChange={(e) => setFormData({ ...formData, unit: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                Status Dokumen
              </label>
              <select
                value={formData.status}
                onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
              >
                <option value="Disetujui">Disetujui (Tambah Stok Gudang &amp; Selesaikan WO)</option>
                <option value="Draft">Draft (Belum Update Stok)</option>
              </select>
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-gray-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className="px-4 py-2 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg text-sm font-medium transition cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex items-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-700 px-5 py-2 text-sm font-medium text-white disabled:opacity-50 transition cursor-pointer"
            >
              {saving ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              <span>{saving ? 'Menyimpan...' : 'Simpan Hasil Produksi'}</span>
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
              Total Produk Jadi Masuk
            </span>
            <PackageCheck className="h-5 w-5 text-emerald-500 dark:text-emerald-400" />
          </div>
          <div className="mt-2">
            <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
              {resultSummary.approvedUnits} Unit
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Tercatat masuk ke Inventory
            </p>
          </div>
        </div>

        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Total Dokumen Serah Terima
            </span>
            <Package className="h-5 w-5 text-blue-500 dark:text-blue-400" />
          </div>
          <div className="mt-2">
            <p className="text-2xl font-bold text-blue-600 dark:text-blue-400">
              {resultSummary.totalDocs} Dokumen
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Disetujui: {resultSummary.approvedCount} • Draft: {resultSummary.draftCount}
            </p>
          </div>
        </div>

        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-center">
          <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
            Cari No. PRST / WO / Produk
          </label>
          <div className="relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder="No. PRST, No. WO, atau Nama Produk..."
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
            <span>Daftar Hasil Produksi</span>
            <span
              className={`ml-1 px-2 py-0.5 text-xs rounded-full ${
                activeTab === 'list'
                  ? 'bg-black/20 text-white'
                  : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
              }`}
            >
              {filteredResult.length}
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
            onClick={() => {
              fetchResults();
              fetchWorkOrders(true);
            }}
            className="p-2 rounded-lg bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
            title="Sinkronkan Product Result"
          >
            <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={handleOpenForm}
            className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-medium flex items-center space-x-2 transition cursor-pointer"
          >
            <PlusCircle className="h-4 w-4" />
            <span>Catat Hasil Produksi</span>
          </button>
        </div>
      </div>

      {activeTab === 'list' ? (
        /* ---------- TAB 1: DAFTAR HASIL PRODUKSI ---------- */
        <div>
          <div className="flex justify-between items-center mb-3">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              {monthFilter === 'ALL'
                ? 'Semua Data Product Result'
                : `Product Result Bulan ${formatMonthLabel(monthFilter)}`}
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
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">No. Hasil Produksi</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Ref. WO</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Produk Jadi</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Qty Masuk</th>
                  <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Status</th>
                  <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Aksi</th>
                </tr>
              </thead>
              <tbody className="bg-white dark:bg-slate-800 divide-y divide-gray-200 dark:divide-slate-700">
                {syncing && productResults.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-6 py-8 text-center text-sm text-slate-400">
                      <RefreshCw className="h-4 w-4 animate-spin inline mr-2" /> Memuat data hasil produksi...
                    </td>
                  </tr>
                ) : filteredResult.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                      <div className="flex flex-col items-center justify-center space-y-2">
                        <Package className="w-10 h-10 text-slate-400 dark:text-slate-500" />
                        <p className="font-medium">
                          {searchTerm
                            ? `Tidak ada hasil produksi yang cocok dengan "${searchTerm}".`
                            : 'Tidak ada data hasil produksi.'}
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  pagination.paginatedItems.map((item, idx) => (
                    <tr
                      key={`${item.prNo || item.id || 'prst'}-${idx}`}
                      className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition"
                    >
                      <td className="px-4 py-3.5 whitespace-nowrap text-sm text-slate-600 dark:text-slate-300">
                        {extractCleanDate(item) || '-'}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap text-sm font-mono font-bold text-blue-600 dark:text-blue-400">
                        <Package className="mr-2 inline h-4 w-4 text-slate-400" />
                        {item.prNo}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap text-sm font-mono text-indigo-600 dark:text-indigo-400">
                        {item.refWO || '-'}
                      </td>
                      <td className="px-4 py-3.5 text-sm font-semibold text-slate-900 dark:text-white">
                        {item.product}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap text-sm text-slate-700 dark:text-slate-200">
                        {item.qtyIn} {item.unit || 'Unit'}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap text-center">
                        <span
                          className={`inline-flex items-center gap-1 whitespace-nowrap px-2.5 py-1 text-xs font-semibold rounded-full ${getStatusBadgeClass(item.status)}`}
                        >
                          {item.status === 'Disetujui' && <CheckCircle2 className="h-3.5 w-3.5" />}
                          {item.status}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap text-center text-xs font-medium">
                        {item.status === 'Draft' ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleApproveDraft(item)}
                              disabled={saving}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/15 hover:bg-emerald-600 hover:text-white border border-emerald-200 dark:border-emerald-500/30 transition cursor-pointer"
                              title="Setujui & Masukkan ke Stok Gudang"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" /> Setujui
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(item)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/15 hover:bg-rose-600 hover:text-white border border-rose-200 dark:border-rose-500/30 transition cursor-pointer"
                              title="Hapus Draft"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400 dark:text-slate-500">Terkunci</span>
                        )}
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
                Catatan History Product Result Per Bulan
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Rekap serah terima hasil produksi barang jadi ke gudang otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk membuka rinciannya.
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
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Total Dokumen</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Disetujui</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Draft</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Total Unit Masuk</th>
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
                          {rec.totalDocs} Dokumen
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                          {rec.approvedCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-semibold text-amber-600 dark:text-amber-400">
                          {rec.draftCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-bold text-emerald-600 dark:text-emerald-400">
                          {rec.totalQtyIn} Unit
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
                                    Rincian Hasil Produksi — {rec.label}
                                  </h3>
                                  <p className="text-xs text-slate-500 dark:text-slate-400">
                                    Total {rec.totalDocs} dokumen • Disetujui: {rec.approvedCount} • Total Masuk Inventory: {rec.totalQtyIn} Unit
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
                                  Tidak ada catatan hasil produksi pada bulan {rec.label}.
                                </p>
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                                    <thead>
                                      <tr className="text-left text-xs uppercase text-slate-500 dark:text-slate-400">
                                        <th className="py-2 px-3">Tanggal</th>
                                        <th className="py-2 px-3">No. Hasil Produksi</th>
                                        <th className="py-2 px-3">Ref. WO</th>
                                        <th className="py-2 px-3">Produk Jadi</th>
                                        <th className="py-2 px-3 text-center">Qty Masuk</th>
                                        <th className="py-2 px-3 text-center">Status</th>
                                        <th className="py-2 px-3 text-center">Aksi</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                      {rec.items.map((prItem, i) => (
                                        <tr
                                          key={`${prItem.prNo || prItem.id || 'pr'}-${i}`}
                                          className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                                        >
                                          <td className="py-2 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                            {extractCleanDate(prItem) || '-'}
                                          </td>
                                          <td className="py-2 px-3 font-mono font-bold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                                            {prItem.prNo}
                                          </td>
                                          <td className="py-2 px-3 font-mono text-indigo-600 dark:text-indigo-400 text-xs whitespace-nowrap">
                                            {prItem.refWO || '-'}
                                          </td>
                                          <td className="py-2 px-3 text-slate-800 dark:text-white font-medium">
                                            {prItem.product}
                                          </td>
                                          <td className="py-2 px-3 text-center text-slate-700 dark:text-slate-200 font-semibold whitespace-nowrap">
                                            {prItem.qtyIn} {prItem.unit || 'Unit'}
                                          </td>
                                          <td className="py-2 px-3 text-center whitespace-nowrap">
                                            <span
                                              className={`inline-flex items-center gap-1 whitespace-nowrap px-2 py-0.5 rounded-full text-xs font-semibold ${getStatusBadgeClass(prItem.status)}`}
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
                                                  className="text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                                >
                                                  <CheckCircle2 className="h-3.5 w-3.5" /> Setujui
                                                </button>
                                                <button
                                                  type="button"
                                                  onClick={() => handleDelete(prItem)}
                                                  className="text-rose-600 dark:text-rose-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                                >
                                                  <Trash2 className="h-3.5 w-3.5" /> Hapus
                                                </button>
                                              </div>
                                            ) : (
                                              <span className="text-xs text-slate-400 dark:text-slate-500">Terkunci</span>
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