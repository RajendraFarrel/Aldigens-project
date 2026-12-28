import React, { useState, useEffect, useMemo, useCallback } from 'react';
import * as XLSX from 'xlsx';
import {
  ArrowLeft, Calendar, CheckCircle2, ChevronRight, Clock, Edit2, Factory,
  FileSpreadsheet, FileText, History, List, PlusCircle, Printer, RefreshCw, Save, Search,
  Trash2, Wrench, X,
} from 'lucide-react';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';
import api, { getBoms } from '../services/api';
import { swalError, swalSuccess, swalToast } from '../utils/swal';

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
  const candidates = [item?.date, item?.wo_date, item?.start_date, item?.created_at];
  for (const candidate of candidates) {
    const parsed = parseDateToIso(candidate);
    if (parsed) return parsed;
  }
  const woMatch = String(item?.woNo || item?.wo_no || item?.wo_number || '').match(/WO-(\d{4})(\d{2})-/i);
  if (woMatch) {
    return `${woMatch[1]}-${woMatch[2]}-01`;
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

const getWoStatusCategory = (status) => {
  const st = String(status || '').trim().toUpperCase();
  if (st === 'SELESAI' || st === 'COMPLETED' || st === 'DONE') return 'DONE';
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
  const category = getWoStatusCategory(status);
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

const isDeletableStatus = (status) =>
  String(status || '').trim().toLowerCase() === 'menunggu';

const escHtml = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const deduplicateByKey = (list, keySelector) => {
  const seen = new Set();
  return list.filter((item, idx) => {
    const k = keySelector(item) ?? `idx-${idx}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

const readLocalList = (key) => {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || '[]');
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
    // abaikan jika kuota storage penuh
  }
};

const sortNewestWo = (list = []) =>
  [...list].sort((a, b) => {
    const dateA = extractCleanDate(a);
    const dateB = extractCleanDate(b);
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    const idA = isValidDbId(a?.id) ? Number(a.id) : 0;
    const idB = isValidDbId(b?.id) ? Number(b.id) : 0;
    if (idB !== idA) return idB - idA;
    return String(b?.woNo || '').localeCompare(String(a?.woNo || ''));
  });

const normalizeWoItem = (raw) => {
  if (!raw || typeof raw !== 'object') return null;
  const woNo = raw.woNo || raw.wo_no || raw.wo_number || raw.document_number || '';
  if (!woNo) return null;

  const cleanDate = extractCleanDate(raw) || todayIsoLocal();

  return {
    ...raw,
    id: raw.id || `wo-${woNo}`,
    date: cleanDate,
    woNo,
    refBOM: raw.refBOM || raw.ref_bom || (raw.ref_do ? `Ref DO: ${raw.ref_do}` : 'Manual'),
    bom_id: raw.bom_id || null,
    bom_output_qty: Number(raw.bom_output_qty || 1),
    product_id: raw.product_id || raw.items?.[0]?.product_id || null,
    part_number: raw.part_number || raw.items?.[0]?.part_number || '',
    product: raw.product || raw.items?.[0]?.description || raw.customer_name || 'Produk Rakitan',
    targetQty: Number(raw.targetQty ?? raw.target_qty ?? raw.items?.[0]?.target_qty ?? 1),
    status: raw.status || 'Menunggu',
    man_power: raw.man_power || '',
    jobdesc: raw.jobdesc || (raw.customer_name ? `Pesanan untuk ${raw.customer_name} (SO: ${raw.ref_so || '-'})` : ''),
    model_bracket: raw.model_bracket || raw.product || raw.items?.[0]?.description || '',
    start_date: parseDateToIso(raw.start_date) || cleanDate,
    finish_date: parseDateToIso(raw.finish_date) || '',
    raw_materials: Array.isArray(raw.raw_materials)
      ? raw.raw_materials
      : Array.isArray(raw.items)
      ? raw.items.map((it) => ({
          ...it,
          product_id: Number(it.product_id) > 0 ? Number(it.product_id) : null,
          part_number: it.part_number || it.part_no1 || '',
          desc: it.desc || it.description || '',
          qty: Number(it.qty || it.target_qty || 1),
          unit: it.unit || 'PCS',
        }))
      : [],
    consumables_b: Array.isArray(raw.consumables_b) ? raw.consumables_b : [],
    consumables_c: Array.isArray(raw.consumables_c) ? raw.consumables_c : [],
  };
};

const loadMergedLocalWorkOrders = () => {
  const savedLocalWO = readLocalList(WO_ALT_STORAGE_KEY);
  const savedOldWO = readLocalList(WO_STORAGE_KEY);

  const mappedDoWo = savedLocalWO
    .map((wo) => {
      const existingMatch = savedOldWO.find((o) => (o.woNo || o.wo_no) === (wo.wo_number || wo.woNo));
      return normalizeWoItem({
        ...wo,
        ...existingMatch,
        woNo: wo.wo_number || wo.woNo,
        status: existingMatch?.status || wo.status || 'Menunggu',
      });
    })
    .filter(Boolean);

  const normalizedOld = savedOldWO.map(normalizeWoItem).filter(Boolean);

  return sortNewestWo(
    deduplicateByKey(
      [
        ...mappedDoWo,
        ...normalizedOld.filter((o) => !mappedDoWo.some((m) => m.woNo === o.woNo)),
      ],
      (w) => w.woNo
    )
  );
};

const newWoNumber = () =>
  `WO-${todayIsoLocal().slice(0, 7).replace('-', '')}-${Math.floor(1000 + Math.random() * 9000)}`;

const emptyNewWo = () => {
  const today = todayIsoLocal();
  return {
    woNo: newWoNumber(),
    date: today,
    refBOM: '',
    bom_id: null,
    bom_output_qty: 1,
    product_id: '',
    part_number: '',
    product: '',
    man_power: '',
    jobdesc: '',
    model_bracket: '',
    targetQty: 1,
    start_date: today,
    finish_date: '',
    status: 'Menunggu',
    raw_materials: [],
    consumables_b: [],
    consumables_c: [],
  };
};

function exportWoExcelFile({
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
    { wch: 12 },
    { wch: 12 },
    { wch: 15 },
    { wch: 12 },
    { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(wb, wsRecap, recapSheetName);

  const detailRows = monthRecords
    .flatMap((rec) =>
      (rec.items || []).map((wo) => ({
        'Periode Bulan': rec.label,
        Tanggal: extractCleanDate(wo) || '-',
        'No. WO': wo.woNo || '-',
        'Ref. BOM': wo.refBOM || '-',
        'Produk Target': wo.product || wo.model_bracket || '-',
        'Man Power': wo.man_power || '-',
        'Target Qty': Number(wo.targetQty || 0),
        Start: parseDateToIso(wo.start_date) || wo.start_date || '-',
        Finish: parseDateToIso(wo.finish_date) || wo.finish_date || '-',
        Status: wo.status || 'Menunggu',
        Jobdesc: wo.jobdesc || '-',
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
      { wch: 18 },
      { wch: 28 },
      { wch: 18 },
      { wch: 13 },
      { wch: 14 },
      { wch: 14 },
      { wch: 15 },
      { wch: 28 },
    ]
    : [{ wch: 48 }];
  XLSX.utils.book_append_sheet(wb, wsDetail, detailSheetName);

  const productMap = new Map();
  monthRecords.forEach((rec) => {
    (rec.items || []).forEach((wo) => {
      const name = String(wo.product || wo.model_bracket || 'Tanpa Nama Produk').trim();
      const key = name.toLowerCase();
      const prev = productMap.get(key) || {
        productName: name,
        totalWo: 0,
        completedWo: 0,
        inProgressWo: 0,
        waitingWo: 0,
        totalQty: 0,
        lastDate: '',
      };
      prev.totalWo += 1;
      const cat = getWoStatusCategory(wo.status);
      if (cat === 'DONE') prev.completedWo += 1;
      else if (cat === 'IN_PROGRESS') prev.inProgressWo += 1;
      else if (cat === 'WAITING') prev.waitingWo += 1;
      prev.totalQty += Number(wo.targetQty || 0);
      const d = extractCleanDate(wo);
      if (d >= prev.lastDate) prev.lastDate = d;
      productMap.set(key, prev);
    });
  });

  const productRows = Array.from(productMap.values())
    .sort((a, b) => b.totalQty - a.totalQty)
    .map((p, idx) => ({
      No: idx + 1,
      'Produk Target': p.productName,
      'Jumlah WO': p.totalWo,
      Selesai: p.completedWo,
      'Dalam Proses': p.inProgressWo,
      Menunggu: p.waitingWo,
      'Total Target Unit': p.totalQty,
      'Tanggal Terakhir': p.lastDate || '-',
    }));

  const wsProduct = XLSX.utils.json_to_sheet(
    productRows.length > 0 ? productRows : [{ Info: emptyText }]
  );
  wsProduct['!cols'] = productRows.length > 0
    ? [
      { wch: 6 },
      { wch: 30 },
      { wch: 12 },
      { wch: 12 },
      { wch: 15 },
      { wch: 12 },
      { wch: 18 },
      { wch: 16 },
    ]
    : [{ wch: 48 }];
  XLSX.utils.book_append_sheet(wb, wsProduct, productSheetName);

  XLSX.writeFile(wb, fileName);
}

export default function WorkOrder() {
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  const [searchTerm, setSearchTerm] = useState('');
  const [viewMode, setViewMode] = useState('list');
  const [bomList, setBomList] = useState([]);
  const [loadingSync, setLoadingSync] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [activeTab, setActiveTab] = useState('list');
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [selectedHistoryYear, setSelectedHistoryYear] = useState(currentYear);
  const [expandedHistoryMonthKey, setExpandedHistoryMonthKey] = useState(null);

  const [workOrders, setWorkOrders] = useState(() => {
    const initial = loadMergedLocalWorkOrders();
    writeCache(WO_STORAGE_KEY, initial);
    return initial;
  });

  const loadAllData = useCallback(async () => {
    setLoadingSync(true);
    try {
      const [bomRes, woRes] = await Promise.allSettled([
        getBoms(),
        api.get('/work-orders'),
      ]);

      if (bomRes.status === 'fulfilled') {
        const apiBoms = bomRes.value?.data?.data || bomRes.value?.data || [];
        setBomList(Array.isArray(apiBoms) ? deduplicateByKey(apiBoms, (b) => b.id || b.document_number) : []);
      }

      const localCombined = loadMergedLocalWorkOrders();
      if (woRes.status === 'fulfilled') {
        const rawApiWo = woRes.value?.data?.data || woRes.value?.data || [];
        const apiWo = (Array.isArray(rawApiWo) ? rawApiWo : []).map(normalizeWoItem).filter(Boolean);
        const mergedMap = new Map();

        localCombined.forEach((item) => {
          mergedMap.set(item.woNo, item);
        });
        apiWo.forEach((item) => {
          const prev = mergedMap.get(item.woNo);
          mergedMap.set(item.woNo, {
            ...prev,
            ...item,
            raw_materials: item.raw_materials?.length ? item.raw_materials : prev?.raw_materials || [],
          });
        });

        const finalList = sortNewestWo(Array.from(mergedMap.values()));
        setWorkOrders(finalList);
        writeCache(WO_STORAGE_KEY, finalList);
      } else {
        setWorkOrders(localCombined);
        writeCache(WO_STORAGE_KEY, localCombined);
      }
    } finally {
      setLoadingSync(false);
    }
  }, []);

  useEffect(() => {
    loadAllData();
  }, [loadAllData]);

  const [showEditModal, setShowEditModal] = useState(false);
  const [editingWO, setEditingWO] = useState(null);
  const [form, setForm] = useState({
    man_power: '',
    jobdesc: '',
    model_bracket: '',
    start_date: '',
    finish_date: '',
    qty: 1,
    status: 'Menunggu',
    raw_materials: [],
    consumables_b: [],
    consumables_c: [],
  });

  const [newWO, setNewWO] = useState(emptyNewWo);

  const woSummary = useMemo(() => {
    let waitingCount = 0;
    let inProgressCount = 0;
    let completedCount = 0;
    workOrders.forEach((w) => {
      const cat = getWoStatusCategory(w.status);
      if (cat === 'DONE') completedCount += 1;
      else if (cat === 'IN_PROGRESS') inProgressCount += 1;
      else if (cat === 'WAITING') waitingCount += 1;
    });
    return {
      waitingCount,
      inProgressCount,
      activeCount: waitingCount + inProgressCount,
      completedCount,
    };
  }, [workOrders]);

  const availableMonthOptions = useMemo(() => {
    const set = new Set();
    workOrders.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) set.add(ym.key);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [workOrders]);

  const filteredWO = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return workOrders.filter((item) => {
      if (monthFilter !== 'ALL') {
        const ym = extractYearMonth(extractCleanDate(item));
        if (ym?.key !== monthFilter) return false;
      }
      if (!q) return true;
      return (
        String(item.woNo || '').toLowerCase().includes(q) ||
        String(item.product || '').toLowerCase().includes(q) ||
        String(item.refBOM || '').toLowerCase().includes(q)
      );
    });
  }, [workOrders, searchTerm, monthFilter]);

  const pagination = usePagination(filteredWO, 10);

  const availableYears = useMemo(() => {
    const years = new Set([currentYear]);
    workOrders.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) years.add(ym.year);
    });
    return Array.from(years).sort((a, b) => b - a);
  }, [workOrders, currentYear]);

  const monthlyHistoryRecords = useMemo(() => {
    const maxMonth = selectedHistoryYear === currentYear ? currentMonth : 12;
    const grouped = new Map();

    workOrders.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (!ym || ym.year !== selectedHistoryYear) return;
      if (!grouped.has(ym.key)) grouped.set(ym.key, []);
      grouped.get(ym.key).push(item);
    });

    const records = [];
    for (let m = maxMonth; m >= 1; m -= 1) {
      const key = `${selectedHistoryYear}-${String(m).padStart(2, '0')}`;
      const list = grouped.get(key) || [];
      let completedCount = 0;
      let inProgressCount = 0;
      let waitingCount = 0;

      list.forEach((w) => {
        const cat = getWoStatusCategory(w.status);
        if (cat === 'DONE') completedCount += 1;
        else if (cat === 'IN_PROGRESS') inProgressCount += 1;
        else if (cat === 'WAITING') waitingCount += 1;
      });

      const totalTargetQty = list.reduce((sum, w) => sum + Number(w.targetQty || 0), 0);

      records.push({
        key,
        month: m,
        year: selectedHistoryYear,
        label: `${MONTHS_ID[m - 1]} ${selectedHistoryYear}`,
        isPastMonth: selectedHistoryYear < currentYear || m < currentMonth,
        items: list,
        totalDocs: list.length,
        completedCount,
        inProgressCount,
        waitingCount,
        totalTargetQty,
      });
    }
    return records;
  }, [workOrders, selectedHistoryYear, currentYear, currentMonth]);

  const handleExportYearlyExcel = () => {
    if (exporting) return;
    setExporting(true);
    try {
      const recapRows = monthlyHistoryRecords.map((rec) => ({
        'Periode Bulan': rec.label,
        'Status Periode': rec.isPastMonth ? 'Arsip Bulan Lalu' : 'Bulan Berjalan',
        'Total WO': rec.totalDocs,
        Selesai: rec.completedCount,
        'Dalam Proses': rec.inProgressCount,
        Menunggu: rec.waitingCount,
        'Total Target Unit': rec.totalTargetQty,
      }));

      recapRows.push({
        'Periode Bulan': `TOTAL ${selectedHistoryYear}`,
        'Status Periode': '-',
        'Total WO': monthlyHistoryRecords.reduce((s, r) => s + r.totalDocs, 0),
        Selesai: monthlyHistoryRecords.reduce((s, r) => s + r.completedCount, 0),
        'Dalam Proses': monthlyHistoryRecords.reduce((s, r) => s + r.inProgressCount, 0),
        Menunggu: monthlyHistoryRecords.reduce((s, r) => s + r.waitingCount, 0),
        'Total Target Unit': monthlyHistoryRecords.reduce((s, r) => s + r.totalTargetQty, 0),
      });

      exportWoExcelFile({
        fileName: `Rekap_WorkOrder_${selectedHistoryYear}.xlsx`,
        recapSheetName: `Rekap ${selectedHistoryYear}`,
        detailSheetName: `Rincian WO ${selectedHistoryYear}`,
        productSheetName: `Per Produk ${selectedHistoryYear}`,
        recapRows,
        monthRecords: monthlyHistoryRecords,
        emptyText: `Belum ada data Work Order di tahun ${selectedHistoryYear}.`,
      });

      swalSuccess('Berhasil', `Rekap Excel tahun ${selectedHistoryYear} berhasil diunduh!`);
    } catch (err) {
      console.error('Gagal export Excel WO:', err);
      swalError('Gagal Export Excel', err.message || 'Terjadi kesalahan saat membuat file Excel.');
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
        'Total WO': rec.totalDocs,
        Selesai: rec.completedCount,
        'Dalam Proses': rec.inProgressCount,
        Menunggu: rec.waitingCount,
        'Total Target Unit': rec.totalTargetQty,
      }];

      const safeLabel = String(rec.label).replace(/\s+/g, '_');
      exportWoExcelFile({
        fileName: `WorkOrder_${safeLabel}.xlsx`,
        recapSheetName: 'Rekap',
        detailSheetName: 'Rincian WO',
        productSheetName: 'Per Produk',
        recapRows,
        monthRecords: [rec],
        emptyText: `Belum ada data Work Order pada bulan ${rec.label}.`,
      });

      swalSuccess('Berhasil', `Excel ${rec.label} berhasil diunduh!`);
    } catch (err) {
      console.error('Gagal export Excel bulanan WO:', err);
      swalError('Gagal Export Excel', err.message || 'Terjadi kesalahan saat membuat file Excel.');
    } finally {
      setExporting(false);
    }
  };

  const handleOpenAddForm = () => {
    setNewWO(emptyNewWo());
    setViewMode('form');
  };

  const handleOpenEdit = (wo) => {
    setEditingWO(wo);
    setForm({
      man_power: wo.man_power || '',
      jobdesc: wo.jobdesc || '',
      model_bracket: wo.model_bracket || wo.product || '',
      start_date: parseDateToIso(wo.start_date) || '',
      finish_date: parseDateToIso(wo.finish_date) || '',
      qty: wo.targetQty || 1,
      status: wo.status || 'Menunggu',
      raw_materials: Array.isArray(wo.raw_materials) ? wo.raw_materials : [],
      consumables_b: Array.isArray(wo.consumables_b) ? wo.consumables_b : [],
      consumables_c: Array.isArray(wo.consumables_c) ? wo.consumables_c : [],
    });
    setShowEditModal(true);
  };

  const handleSaveEdit = async () => {
    if (!editingWO || saving) return;

    const cleanRaw = (form.raw_materials || []).filter((r) => String(r.desc || r.description || '').trim() !== '');
    const cleanB = (form.consumables_b || []).filter((r) => String(r.desc || '').trim() !== '');
    const cleanC = (form.consumables_c || []).filter((r) => String(r.desc || '').trim() !== '');

    const updatedFields = {
      man_power: form.man_power,
      jobdesc: form.jobdesc,
      model_bracket: form.model_bracket,
      product: form.model_bracket || editingWO.product,
      start_date: form.start_date || null,
      finish_date: form.finish_date || null,
      targetQty: Math.max(1, Number(form.qty || 1)),
      target_qty: Math.max(1, Number(form.qty || 1)),
      status: form.status,
      raw_materials: cleanRaw,
      consumables_b: cleanB,
      consumables_c: cleanC,
    };

    setSaving(true);
    try {
      let dbId = editingWO.id;
      if (isValidDbId(editingWO.id)) {
        await api.put(`/work-orders/${editingWO.id}`, updatedFields);
      } else {
        const res = await api.post('/work-orders', {
          ...editingWO,
          ...updatedFields,
          wo_no: editingWO.woNo,
          ref_bom: editingWO.refBOM,
          date: extractCleanDate(editingWO) || todayIsoLocal(),
        });
        if (res.data?.data?.id) dbId = res.data.data.id;
      }

      const updatedList = sortNewestWo(
        workOrders.map((wo) =>
          wo.woNo === editingWO.woNo ? { ...wo, ...updatedFields, id: dbId } : wo
        )
      );

      setWorkOrders(updatedList);
      writeCache(WO_STORAGE_KEY, updatedList);
      setShowEditModal(false);

      if (typeof swalToast === 'function') {
        swalToast('Data Work Order berhasil diperbarui!', 'success');
      }
    } catch (error) {
      if (typeof swalToast === 'function') {
        swalToast(error.response?.data?.message || 'Gagal memperbarui Work Order.', 'error');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleBomChange = (e) => {
    const selectedDocNo = e.target.value;
    const bom = bomList.find((b) => String(b.document_number) === String(selectedDocNo));

    if (bom) {
      const realProductName = bom.product?.name || bom.product_name || '';
      const rawPid = bom.product_id || bom.product?.id || null;
      const mappedRaw = (bom.items || []).map((it) => {
        const compPid = it.product_id || it.product?.id || null;
        return {
          product_id: Number(compPid) > 0 ? Number(compPid) : null,
          part_number: it.product?.part_number || it.product?.product_code || '',
          desc: it.product?.name || '',
          part_no1: it.product?.part_number || '',
          unit: it.unit || it.product?.unit || 'PCS',
          qty: Number(it.quantity || 1),
        };
      });

      setNewWO((prev) => ({
        ...prev,
        refBOM: bom.document_number,
        bom_id: bom.id || null,
        bom_output_qty: Number(bom.output_quantity || 1),
        product_id: Number(rawPid) > 0 ? Number(rawPid) : '',
        part_number: bom.product?.part_number || bom.product?.product_code || '',
        product: realProductName,
        model_bracket: realProductName,
        jobdesc: bom.notes || `Perakitan ${realProductName}`,
        targetQty: Number(bom.output_quantity || 1),
        raw_materials: mappedRaw,
        consumables_b: [],
        consumables_c: [],
      }));
    } else {
      setNewWO((prev) => ({
        ...prev,
        refBOM: '',
        bom_id: null,
        bom_output_qty: 1,
        product_id: '',
        part_number: '',
        product: '',
        model_bracket: '',
        jobdesc: '',
        raw_materials: [],
      }));
    }
  };

  const handleSaveNewWO = async (e) => {
    e.preventDefault();
    if (saving) return;

    const finalProductName = (newWO.product || newWO.model_bracket || 'Produk Rakitan').trim();
    const targetQtyNum = Math.max(1, Number(newWO.targetQty || 1));

    const payload = {
      ...newWO,
      woNo: newWO.woNo.trim(),
      wo_no: newWO.woNo.trim(),
      ref_bom: newWO.refBOM || null,
      product_id: Number(newWO.product_id) > 0 ? Number(newWO.product_id) : null,
      product: finalProductName,
      model_bracket: (newWO.model_bracket || finalProductName).trim(),
      targetQty: targetQtyNum,
      target_qty: targetQtyNum,
      start_date: newWO.start_date || null,
      finish_date: newWO.finish_date || null,
    };

    setSaving(true);
    try {
      const response = await api.post('/work-orders', payload);
      const savedItem = normalizeWoItem({
        ...payload,
        ...(response.data?.data || {}),
      });

      const updatedList = sortNewestWo(
        deduplicateByKey([savedItem, ...workOrders], (w) => w.woNo)
      );

      setWorkOrders(updatedList);
      writeCache(WO_STORAGE_KEY, updatedList);
      pagination.setCurrentPage(1);
      setViewMode('list');

      if (typeof swalToast === 'function') {
        swalToast(response.data?.message || `Work Order ${savedItem.woNo} berhasil dibuat!`, 'success');
      }
    } catch (error) {
      const firstValidation = Object.values(error.response?.data?.errors || {}).flat()[0];
      if (typeof swalToast === 'function') {
        swalToast(
          firstValidation || error.response?.data?.message || 'Gagal menyimpan Work Order ke server.',
          'error'
        );
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteWO = async (wo) => {
    if (!isDeletableStatus(wo.status)) {
      if (typeof swalToast === 'function') {
        swalToast(`Work Order berstatus '${wo.status}' tidak dapat dihapus.`, 'error');
      }
      return;
    }

    if (!window.confirm(`Hapus Work Order ${wo.woNo}?`)) return;

    try {
      if (isValidDbId(wo.id)) {
        await api.delete(`/work-orders/${wo.id}`);
      }
      const updatedList = workOrders.filter((item) => item.woNo !== wo.woNo);
      setWorkOrders(updatedList);
      writeCache(WO_STORAGE_KEY, updatedList);

      if (typeof swalToast === 'function') {
        swalToast(`Work Order ${wo.woNo} berhasil dihapus.`, 'success');
      }
    } catch (error) {
      if (typeof swalToast === 'function') {
        swalToast(error.response?.data?.message || 'Gagal menghapus Work Order.', 'error');
      }
    }
  };

  const handlePrintWO = (wo) => {
    const baseOutput = Number(wo.bom_output_qty || 1);
    const multiplier = Number(wo.targetQty || 1) / (baseOutput > 0 ? baseOutput : 1);

    const renderEmptyRows = (count, defaultUnit = 'Ea') => {
      let rows = '';
      for (let i = 0; i < count; i++) {
        rows += `<tr class="item-row"><td class="center"></td><td></td><td></td><td></td><td></td><td class="center">${defaultUnit}</td><td class="center">${defaultUnit}</td></tr>`;
      }
      return rows;
    };

    const rawRows = (wo.raw_materials || [])
      .map((item, idx) => {
        const scaledQty = item.qty ? Math.ceil(Number(item.qty) * multiplier) : '';
        return `
      <tr class="item-row">
        <td class="center">${idx + 1}</td>
        <td>${escHtml(item.desc || item.description || '')}</td>
        <td>${escHtml(item.supplier || '')}</td>
        <td>${escHtml(item.part_no1 || item.part_number || '')}</td>
        <td>${escHtml(item.part_no2 || '')}</td>
        <td class="center">${escHtml(scaledQty)} ${escHtml(item.unit || 'PCS')}</td>
        <td class="center">${escHtml(item.unit || 'PCS')}</td>
      </tr>
    `;
      })
      .join('');

    const bRows = (wo.consumables_b || [])
      .map(
        (item, idx) => `
      <tr class="item-row">
        <td class="center">${idx + 1}</td>
        <td>${escHtml(item.desc || '')}</td>
        <td>${escHtml(item.supplier || '')}</td>
        <td>${escHtml(item.part_no1 || '')}</td>
        <td>${escHtml(item.part_no2 || '')}</td>
        <td class="center">${escHtml(item.unit || 'Ea')}</td>
        <td class="center">${escHtml(item.unit || 'Ea')}</td>
      </tr>
    `
      )
      .join('');

    const cRows = (wo.consumables_c || [])
      .map(
        (item, idx) => `
      <tr class="item-row">
        <td class="center">${idx + 1}</td>
        <td>${escHtml(item.desc || '')}</td>
        <td>${escHtml(item.supplier || '')}</td>
        <td>${escHtml(item.part_no1 || '')}</td>
        <td>${escHtml(item.part_no2 || '')}</td>
        <td class="center">${escHtml(item.unit || 'Ea')}</td>
        <td class="center">${escHtml(item.unit || 'Ea')}</td>
      </tr>
    `
      )
      .join('');

    const html = `<!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>Work Order - ${escHtml(wo.woNo)}</title>
          <style>
            @page { size: A4 portrait; margin: 10mm; }
            body { font-family: Arial, sans-serif; font-size: 11px; color: #000; }
            .outer-table { width: 100%; border-collapse: collapse; border: 2px solid #000; }
            .outer-table td, .outer-table th { border: 1px solid #000; }
            .no-border-table { width: 100%; border-collapse: collapse; }
            .no-border-table td { border: none !important; padding: 2px 5px; font-size: 11px; }
            .title-row { text-align: center; font-size: 18px; font-weight: bold; background-color: #f0f0f0; -webkit-print-color-adjust: exact; padding: 8px !important; }
            .header-col { vertical-align: top; padding: 5px; width: 50%; }
            .col-label { width: 110px; font-weight: bold; }
            .table-header { background-color: #e0e0e0; -webkit-print-color-adjust: exact; text-align: center; font-weight: bold; font-size: 10px; }
            .table-header td { padding: 5px; }
            .section-title { background-color: #f5f5f5; -webkit-print-color-adjust: exact; font-weight: bold; padding: 3px 5px; font-size: 10px; }
            .item-row td { height: 18px; padding: 2px 5px; font-size: 10px; }
            .center { text-align: center; }
            .signature-row td { height: 60px; vertical-align: top; padding: 5px; font-size: 10px; width: 33.33%; text-align: center; }
            .note-row td { height: 40px; vertical-align: top; padding: 5px; font-size: 10px; font-weight: bold; }
            .footer-text { margin-top: 20px; font-size: 14px; font-weight: bold; color: #555; }
          </style>
        </head>
        <body>
          <table class="outer-table">
            <tr>
              <td colspan="5" class="title-row">Work Order (${escHtml(wo.woNo)})</td>
              <td colspan="2" style="padding: 5px; font-weight: bold; text-align: right;">Issued : ${escHtml(extractCleanDate(wo))}</td>
            </tr>
            <tr>
              <td colspan="5" class="header-col">
                <table class="no-border-table">
                  <tr><td class="col-label">Name Man Power</td><td>: ${escHtml(wo.man_power || '')}</td></tr>
                  <tr><td class="col-label">Jobdesc</td><td>: ${escHtml(wo.jobdesc || '')}</td></tr>
                  <tr><td class="col-label">Produk / Model</td><td>: ${escHtml(wo.product || wo.model_bracket || '')}</td></tr>
                </table>
              </td>
              <td colspan="2" class="header-col">
                <table class="no-border-table">
                  <tr><td class="col-label" style="width: 50px;">Qty</td><td>: ${escHtml(wo.targetQty || 0)} Set</td></tr>
                  <tr><td class="col-label">Start</td><td>: ${escHtml(parseDateToIso(wo.start_date) || wo.start_date || '')}</td></tr>
                  <tr><td class="col-label">Finish</td><td>: ${escHtml(parseDateToIso(wo.finish_date) || wo.finish_date || '')}</td></tr>
                </table>
              </td>
            </tr>
            <tr class="table-header">
              <td style="width: 4%;">NO</td><td style="width: 30%;">DESCRIPTION</td><td style="width: 15%;">Supplier</td>
              <td style="width: 15%;">Part No.</td><td style="width: 15%;">Part No.</td>
              <td style="width: 10.5%;">Usage Q'ty</td><td style="width: 10.5%;">Unit</td>
            </tr>
            <tr><td colspan="7" class="section-title">Main Assay Parts<br/>A. Raw Material</td></tr>
            ${rawRows || renderEmptyRows(7, 'pcs')}
            <tr><td colspan="7" class="section-title">B. Consumable</td></tr>
            ${bRows || renderEmptyRows(10, 'Ea')}
            <tr><td colspan="7" class="section-title">C. Consumable</td></tr>
            ${cRows || renderEmptyRows(5, 'Ea')}
            <tr class="signature-row"><td colspan="3" style="border-right: none;">TTd</td><td colspan="2" style="border-right: none; border-left: none;">TTd</td><td colspan="2" style="border-left: none;">TTd</td></tr>
            <tr class="note-row"><td colspan="7">Note :</td></tr>
          </table>
          <div class="footer-text">PT. ALDIGENS Putera Persada</div>
          <script>window.onload = function() { setTimeout(function() { window.print(); }, 300); };</script>
        </body>
      </html>`;

    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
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
                Buat Work Order (WO) Baru
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Tarik formula BOM dari database untuk perintah kerja perakitan produksi.
              </p>
            </div>
          </div>

          <span className="self-start sm:self-center px-3.5 py-1.5 bg-blue-500/15 border border-blue-500/30 text-blue-700 dark:text-blue-300 rounded-lg text-xs font-mono font-bold">
            {newWO.woNo}
          </span>
        </div>

        <form onSubmit={handleSaveNewWO} className="space-y-5">
          <div className="bg-slate-50 dark:bg-slate-900/70 p-5 rounded-xl border border-indigo-200 dark:border-indigo-500/30">
            <label className="text-xs font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 mb-2 flex items-center gap-2">
              <Factory className="h-4 w-4" /> Pilih Referensi BOM (Bill of Materials)
            </label>
            <select
              value={newWO.refBOM}
              onChange={handleBomChange}
              className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
            >
              <option value="">-- Tarik Data dari BOM ({bomList.length} tersedia) --</option>
              {bomList.map((b, idx) => {
                const st = String(b.status || '').toUpperCase();
                const statusTag = st === 'DRAFT' ? ' [DRAFT]' : st === 'NONAKTIF' ? ' [NONAKTIF]' : '';
                return (
                  <option key={`${b.id || b.document_number}-${idx}`} value={b.document_number}>
                    {b.document_number} — {b.product?.part_number ? `[${b.product.part_number}] ` : ''}
                    {b.product?.name || 'Produk Jadi'}
                    {statusTag}
                  </option>
                );
              })}
            </select>
            {newWO.refBOM && (
              <p className="mt-2 text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {newWO.raw_materials.length} komponen material berhasil ditarik dari {newWO.refBOM}.
                </span>
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-50 dark:bg-slate-900/70 p-5 rounded-xl border border-slate-200 dark:border-slate-700">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                Nama Produk Jadi Target <span className="text-rose-500">*</span>
              </label>
              <input
                required
                type="text"
                placeholder="Otomatis terisi saat pilih BOM..."
                value={newWO.product}
                onChange={(e) => setNewWO({ ...newWO, product: e.target.value, model_bracket: e.target.value })}
                className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white font-semibold outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                Target Qty Produksi (Unit/Set) <span className="text-rose-500">*</span>
              </label>
              <input
                required
                type="number"
                min="1"
                step="1"
                value={newWO.targetQty}
                onChange={(e) => {
                  const val = e.target.value;
                  setNewWO({ ...newWO, targetQty: val === '' ? '' : Number(val) });
                }}
                className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white font-bold outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                Name Man Power / Teknisi
              </label>
              <input
                type="text"
                placeholder="Nama operator / teknisi..."
                value={newWO.man_power}
                onChange={(e) => setNewWO({ ...newWO, man_power: e.target.value })}
                className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                  Start Date
                </label>
                <input
                  type="date"
                  value={newWO.start_date}
                  onChange={(e) => setNewWO({ ...newWO, start_date: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                  Finish Date
                </label>
                <input
                  type="date"
                  value={newWO.finish_date}
                  onChange={(e) => setNewWO({ ...newWO, finish_date: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                Jobdesc / Instruksi Kerja
              </label>
              <input
                type="text"
                placeholder="Instruksi kerja perakitan..."
                value={newWO.jobdesc}
                onChange={(e) => setNewWO({ ...newWO, jobdesc: e.target.value })}
                className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
              />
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
              <span>{saving ? 'Menyimpan...' : 'Simpan Work Order'}</span>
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
              WO Aktif / Menunggu
            </span>
            <Clock className="h-5 w-5 text-blue-500 dark:text-blue-400" />
          </div>
          <div className="mt-2">
            <p className="text-2xl font-bold text-blue-600 dark:text-blue-400">
              {woSummary.activeCount} Perintah Kerja
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Proses: {woSummary.inProgressCount} • Menunggu: {woSummary.waitingCount}
            </p>
          </div>
        </div>

        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              WO Selesai
            </span>
            <CheckCircle2 className="h-5 w-5 text-emerald-500 dark:text-emerald-400" />
          </div>
          <div className="mt-2">
            <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
              {woSummary.completedCount} Selesai
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Sudah masuk Product Result
            </p>
          </div>
        </div>

        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-center">
          <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
            Cari No. WO / Produk Target
          </label>
          <div className="relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder="No. WO, Ref. BOM, atau Produk..."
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
            <span>Daftar Work Order</span>
            <span
              className={`ml-1 px-2 py-0.5 text-xs rounded-full ${
                activeTab === 'list'
                  ? 'bg-black/20 text-white'
                  : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
              }`}
            >
              {filteredWO.length}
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
            disabled={loadingSync}
            onClick={loadAllData}
            className="p-2 rounded-lg bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
            title="Sinkronkan BOM & Work Order"
          >
            <RefreshCw className={`w-4 h-4 ${loadingSync ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={handleOpenAddForm}
            className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-medium flex items-center space-x-2 transition cursor-pointer"
          >
            <PlusCircle className="h-4 w-4" />
            <span>Buat Work Order</span>
          </button>
        </div>
      </div>

      {activeTab === 'list' ? (
        /* ---------- TAB 1: DAFTAR WORK ORDER ---------- */
        <div>
          <div className="flex justify-between items-center mb-3">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              {monthFilter === 'ALL'
                ? 'Semua Data Work Order (WO)'
                : `Work Order Bulan ${formatMonthLabel(monthFilter)}`}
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
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">No. WO</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Ref. BOM</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Produk Target</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Target Qty</th>
                  <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Status</th>
                  <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Aksi</th>
                </tr>
              </thead>
              <tbody className="bg-white dark:bg-slate-800 divide-y divide-gray-200 dark:divide-slate-700">
                {loadingSync && workOrders.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-6 py-8 text-center text-sm text-slate-400">
                      <RefreshCw className="h-4 w-4 animate-spin inline mr-2" /> Memuat data Work Order...
                    </td>
                  </tr>
                ) : filteredWO.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                      <div className="flex flex-col items-center justify-center space-y-2">
                        <Wrench className="w-10 h-10 text-slate-400 dark:text-slate-500" />
                        <p className="font-medium">
                          {searchTerm
                            ? `Tidak ada Work Order yang cocok dengan "${searchTerm}".`
                            : 'Belum ada data Work Order tersimpan.'}
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  pagination.paginatedItems.map((item, idx) => (
                    <tr
                      key={`${item.woNo || item.id || 'wo'}-${idx}`}
                      className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition"
                    >
                      <td className="px-4 py-3.5 whitespace-nowrap text-sm text-slate-600 dark:text-slate-300">
                        {extractCleanDate(item) || '-'}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap text-sm font-mono font-bold text-blue-600 dark:text-blue-400">
                        <Wrench className="mr-2 inline h-4 w-4 text-slate-400" />
                        {item.woNo}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap text-sm font-mono text-indigo-600 dark:text-indigo-400">
                        {item.refBOM || '-'}
                      </td>
                      <td className="px-4 py-3.5 text-sm font-semibold text-slate-900 dark:text-white">
                        {item.product}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap text-sm text-slate-700 dark:text-slate-200">
                        {item.targetQty} Unit
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap text-center">
                        <span
                          className={`inline-flex items-center whitespace-nowrap px-2.5 py-1 text-xs font-semibold rounded-full ${getStatusBadgeClass(item.status)}`}
                        >
                          {item.status}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap text-center text-xs font-medium">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(item)}
                            title="Edit Data WO"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-blue-600 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/15 hover:bg-blue-100 dark:hover:bg-blue-500/30 border border-blue-200 dark:border-blue-500/30 transition cursor-pointer"
                          >
                            <Edit2 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePrintWO(item)}
                            title="Cetak Format Pabrik"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 transition cursor-pointer"
                          >
                            <Printer className="h-3.5 w-3.5" />
                          </button>
                          {isDeletableStatus(item.status) && (
                            <button
                              type="button"
                              onClick={() => handleDeleteWO(item)}
                              title="Hapus WO"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/15 hover:bg-rose-600 hover:text-white border border-rose-200 dark:border-rose-500/30 transition cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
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
                Catatan History Work Order (WO) Per Bulan
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Rekap surat perintah kerja produksi otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk membuka rinciannya.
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
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Total WO</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Selesai</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Dalam Proses</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Menunggu</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Total Target Unit</th>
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
                          {rec.totalDocs} WO
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                          {rec.completedCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-semibold text-blue-600 dark:text-blue-400">
                          {rec.inProgressCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-semibold text-amber-600 dark:text-amber-400">
                          {rec.waitingCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-bold text-slate-800 dark:text-slate-200">
                          {rec.totalTargetQty} Unit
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
                          <td colSpan={7} className="p-4 bg-slate-50 dark:bg-slate-950/80 border-t border-indigo-500/30">
                            <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
                              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
                                <div>
                                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                                    Rincian Work Order — {rec.label}
                                  </h3>
                                  <p className="text-xs text-slate-500 dark:text-slate-400">
                                    Total {rec.totalDocs} perintah kerja • Selesai: {rec.completedCount} • Target Keseluruhan: {rec.totalTargetQty} Unit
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
                                  Tidak ada catatan Work Order pada bulan {rec.label}.
                                </p>
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                                    <thead>
                                      <tr className="text-left text-xs uppercase text-slate-500 dark:text-slate-400">
                                        <th className="py-2 px-3">Tanggal</th>
                                        <th className="py-2 px-3">No. WO</th>
                                        <th className="py-2 px-3">Ref. BOM</th>
                                        <th className="py-2 px-3">Produk Target</th>
                                        <th className="py-2 px-3">Man Power</th>
                                        <th className="py-2 px-3 text-center">Target Qty</th>
                                        <th className="py-2 px-3 text-center">Status</th>
                                        <th className="py-2 px-3 text-center">Aksi</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                      {rec.items.map((wItem, i) => (
                                        <tr
                                          key={wItem.id || wItem.woNo || i}
                                          className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                                        >
                                          <td className="py-2 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                            {extractCleanDate(wItem) || '-'}
                                          </td>
                                          <td className="py-2 px-3 font-mono font-bold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                                            {wItem.woNo}
                                          </td>
                                          <td className="py-2 px-3 font-mono text-indigo-600 dark:text-indigo-400 text-xs whitespace-nowrap">
                                            {wItem.refBOM || '-'}
                                          </td>
                                          <td className="py-2 px-3 text-slate-800 dark:text-white font-medium">
                                            {wItem.product}
                                          </td>
                                          <td className="py-2 px-3 text-slate-500 dark:text-slate-400 text-xs">
                                            {wItem.man_power || '-'}
                                          </td>
                                          <td className="py-2 px-3 text-center text-slate-700 dark:text-slate-200 font-semibold whitespace-nowrap">
                                            {wItem.targetQty} Unit
                                          </td>
                                          <td className="py-2 px-3 text-center whitespace-nowrap">
                                            <span
                                              className={`inline-flex items-center whitespace-nowrap px-2 py-0.5 rounded-full text-xs font-semibold ${getStatusBadgeClass(wItem.status)}`}
                                            >
                                              {wItem.status}
                                            </span>
                                          </td>
                                          <td className="py-2 px-3 text-center whitespace-nowrap space-x-2">
                                            <button
                                              type="button"
                                              onClick={() => handleOpenEdit(wItem)}
                                              className="text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                            >
                                              <Edit2 className="h-3.5 w-3.5" /> Edit
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => handlePrintWO(wItem)}
                                              className="text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                            >
                                              <Printer className="h-3.5 w-3.5" /> Cetak
                                            </button>
                                            {isDeletableStatus(wItem.status) && (
                                              <button
                                                type="button"
                                                onClick={() => handleDeleteWO(wItem)}
                                                className="text-rose-600 dark:text-rose-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                              >
                                                <Trash2 className="h-3.5 w-3.5" /> Hapus
                                              </button>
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

      {showEditModal && editingWO && (
        <div className="fixed inset-0 bg-slate-950/65 dark:bg-slate-950/75 backdrop-blur-sm z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-800 rounded-xl shadow-2xl w-full max-w-3xl overflow-hidden border border-slate-200 dark:border-slate-700 my-8">
            <div className="flex justify-between items-center p-5 border-b border-gray-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <FileText className="h-5 w-5 text-blue-600 dark:text-blue-400" />
                <span>Edit Dokumen Work Order ({editingWO.woNo})</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowEditModal(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 max-h-[65vh] overflow-y-auto">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                    Produk / Model
                  </label>
                  <input
                    type="text"
                    value={form.model_bracket}
                    onChange={(e) => setForm({ ...form, model_bracket: e.target.value })}
                    className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg px-3.5 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                      Target Qty
                    </label>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={form.qty}
                      onChange={(e) => {
                        const val = e.target.value;
                        setForm({ ...form, qty: val === '' ? '' : Number(val) });
                      }}
                      className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg px-3.5 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                      Status
                    </label>
                    <select
                      value={form.status}
                      onChange={(e) => setForm({ ...form, status: e.target.value })}
                      className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg px-3.5 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
                    >
                      <option value="Menunggu">Menunggu</option>
                      <option value="Dalam Proses">Dalam Proses</option>
                      <option value="Selesai">Selesai</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                    Name Man Power
                  </label>
                  <input
                    type="text"
                    value={form.man_power}
                    onChange={(e) => setForm({ ...form, man_power: e.target.value })}
                    className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg px-3.5 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                      Start Date
                    </label>
                    <input
                      type="date"
                      value={form.start_date}
                      onChange={(e) => setForm({ ...form, start_date: e.target.value })}
                      className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg px-3.5 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                      Finish Date
                    </label>
                    <input
                      type="date"
                      value={form.finish_date}
                      onChange={(e) => setForm({ ...form, finish_date: e.target.value })}
                      className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg px-3.5 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                    />
                  </div>
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                    Jobdesc
                  </label>
                  <textarea
                    value={form.jobdesc}
                    onChange={(e) => setForm({ ...form, jobdesc: e.target.value })}
                    className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg px-3.5 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                    rows={2}
                  />
                </div>
              </div>
            </div>

            <div className="p-5 border-t border-gray-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowEditModal(false)}
                className="px-4 py-2 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg text-sm font-medium transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSaveEdit}
                disabled={saving}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-medium rounded-lg text-sm flex items-center gap-2 transition cursor-pointer"
              >
                {saving ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                <span>{saving ? 'Menyimpan...' : 'Simpan Perubahan'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}