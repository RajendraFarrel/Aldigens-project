import React, { useState, useEffect, useMemo, useCallback } from 'react';
import * as XLSX from 'xlsx';
import {
  Search, Plus, MoreVertical, ArrowLeft, Save, Trash2, Printer, CheckCircle2, Box,
  Calendar, List, History, ChevronRight, FileSpreadsheet, FileText, RefreshCw, Send,
} from 'lucide-react';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';
import api from '../services/api';
import { swalConfirm, swalError, swalSuccess, swalToast } from '../utils/swal';

const MR_STORAGE_KEY = 'aldigens_material_release';
const WO_STORAGE_KEY = 'aldigens_wo';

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
  const mrMatch = String(item?.mrNo || item?.mr_no || '').match(/MR-(\d{4})(\d{2})-/i);
  if (mrMatch) {
    return `${mrMatch[1]}-${mrMatch[2]}-01`;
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

const escHtml = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const normalizeMrItem = (raw) => {
  if (!raw || typeof raw !== 'object') return null;
  const details = Array.isArray(raw.materials)
    ? raw.materials
    : Array.isArray(raw.details)
    ? raw.details.map((d) => ({
        product_id: d.product_id || null,
        part_number: d.part_number || '',
        desc: d.desc || d.item_desc || 'Material',
        qty: Number(d.qty || 0),
        unit: d.unit || 'PCS',
      }))
    : [];

  return {
    ...raw,
    id: raw.id || raw.mrNo || raw.mr_no,
    mrNo: raw.mrNo || raw.mr_no || '',
    refWO: raw.refWO || raw.ref_wo || '',
    date: extractCleanDate(raw),
    pic: raw.pic || '',
    status: raw.status || 'Draft',
    materials: details,
  };
};

const sortNewestMr = (list = []) =>
  [...list].sort((a, b) => {
    const dateA = extractCleanDate(a);
    const dateB = extractCleanDate(b);
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    return Number(b?.id || 0) - Number(a?.id || 0);
  });

const readLocalList = (key) => {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const newMrNumber = () =>
  `MR-${new Date().toISOString().slice(0, 7).replace('-', '')}-${Math.floor(1000 + Math.random() * 9000)}`;

function exportMrExcelFile({
  fileName,
  recapSheetName,
  detailSheetName,
  materialSheetName,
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
    { wch: 14 },
    { wch: 10 },
    { wch: 22 },
  ];
  XLSX.utils.book_append_sheet(wb, wsRecap, recapSheetName);

  const detailRows = monthRecords
    .flatMap((rec) =>
      (rec.items || []).flatMap((mr) => {
        const mats = mr.materials || [];
        if (mats.length === 0) {
          return [{
            'Periode Bulan': rec.label,
            Tanggal: extractCleanDate(mr) || '-',
            'No. Pengeluaran': mr.mrNo || '-',
            'Ref. WO': mr.refWO || '-',
            PIC: mr.pic || '-',
            Status: mr.status || 'Draft',
            'Part Number': '-',
            'Deskripsi Komponen': '-',
            Kuantitas: 0,
            Satuan: '-',
          }];
        }
        return mats.map((m) => ({
          'Periode Bulan': rec.label,
          Tanggal: extractCleanDate(mr) || '-',
          'No. Pengeluaran': mr.mrNo || '-',
          'Ref. WO': mr.refWO || '-',
          PIC: mr.pic || '-',
          Status: mr.status || 'Draft',
          'Part Number': m.part_number || '-',
          'Deskripsi Komponen': m.desc || '-',
          Kuantitas: Number(m.qty || 0),
          Satuan: m.unit || 'PCS',
        }));
      })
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
      { wch: 14 },
      { wch: 18 },
      { wch: 30 },
      { wch: 12 },
      { wch: 10 },
    ]
    : [{ wch: 48 }];
  XLSX.utils.book_append_sheet(wb, wsDetail, detailSheetName);

  const matMap = new Map();
  monthRecords.forEach((rec) => {
    (rec.items || []).forEach((mr) => {
      (mr.materials || []).forEach((m) => {
        const partNo = String(m.part_number || '-').trim();
        const desc = String(m.desc || 'Material').trim();
        const unit = String(m.unit || 'PCS').trim();
        const key = `${partNo.toLowerCase()}::${desc.toLowerCase()}::${unit.toLowerCase()}`;
        const prev = matMap.get(key) || {
          partNo,
          desc,
          unit,
          docCount: 0,
          totalQty: 0,
          lastDate: '',
        };
        prev.docCount += 1;
        prev.totalQty += Number(m.qty || 0);
        const d = extractCleanDate(mr);
        if (d >= prev.lastDate) prev.lastDate = d;
        matMap.set(key, prev);
      });
    });
  });

  const matRows = Array.from(matMap.values())
    .sort((a, b) => b.totalQty - a.totalQty)
    .map((m, idx) => ({
      No: idx + 1,
      'Part Number': m.partNo,
      'Deskripsi Komponen': m.desc,
      Satuan: m.unit,
      'Jumlah Dokumen MR': m.docCount,
      'Total Kuantitas Keluar': m.totalQty,
      'Tanggal Terakhir': m.lastDate || '-',
    }));

  const wsMat = XLSX.utils.json_to_sheet(
    matRows.length > 0 ? matRows : [{ Info: emptyText }]
  );
  wsMat['!cols'] = matRows.length > 0
    ? [
      { wch: 6 },
      { wch: 18 },
      { wch: 30 },
      { wch: 10 },
      { wch: 18 },
      { wch: 22 },
      { wch: 16 },
    ]
    : [{ wch: 48 }];
  XLSX.utils.book_append_sheet(wb, wsMat, materialSheetName);

  XLSX.writeFile(wb, fileName);
}

export default function MaterialRelease() {
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  const [searchTerm, setSearchTerm] = useState('');
  const [viewMode, setViewMode] = useState('list');
  const [activeMenuId, setActiveMenuId] = useState(null);
  const [materialReleases, setMaterialReleases] = useState(() =>
    sortNewestMr(readLocalList(MR_STORAGE_KEY).map(normalizeMrItem).filter(Boolean))
  );
  const [workOrders, setWorkOrders] = useState(() => readLocalList(WO_STORAGE_KEY));
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [formError, setFormError] = useState(null);

  // Tab & Filter Bulan
  const [activeTab, setActiveTab] = useState('list'); // 'list' | 'history'
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [selectedHistoryYear, setSelectedHistoryYear] = useState(currentYear);
  const [expandedHistoryMonthKey, setExpandedHistoryMonthKey] = useState(null);

  const syncWorkOrderStatusToInProgress = useCallback((woNo, currentList = null) => {
    if (!woNo) return;
    const source = Array.isArray(currentList) ? currentList : readLocalList(WO_STORAGE_KEY);
    const updatedWO = source.map((w) => {
      const code = w.woNo || w.wo_no || w.document_number;
      return code === woNo && w.status === 'Menunggu' ? { ...w, status: 'Dalam Proses' } : w;
    });
    setWorkOrders(updatedWO);
    localStorage.setItem(WO_STORAGE_KEY, JSON.stringify(updatedWO));
  }, []);

  const fetchAllData = useCallback(async () => {
    setSyncing(true);
    try {
      const [mrRes, woRes] = await Promise.allSettled([
        api.get('/material-releases'),
        api.get('/work-orders'),
      ]);

      const localMr = readLocalList(MR_STORAGE_KEY).map(normalizeMrItem).filter(Boolean);
      if (mrRes.status === 'fulfilled') {
        const rawList = mrRes.value?.data?.data ?? mrRes.value?.data ?? [];
        const apiMr = (Array.isArray(rawList) ? rawList : []).map(normalizeMrItem).filter(Boolean);
        const mergedMap = new Map();

        localMr.forEach((item) => {
          const key = String(item.mrNo || item.id).trim().toLowerCase();
          if (key) mergedMap.set(key, item);
        });
        apiMr.forEach((item) => {
          const key = String(item.mrNo || item.id).trim().toLowerCase();
          const prev = mergedMap.get(key);
          // Pertahankan metadata part_number/product_id dari lokal jika backend details belum menyimpannya
          const mergedMaterials = (item.materials || []).map((mat, idx) => ({
            ...mat,
            product_id: mat.product_id || prev?.materials?.[idx]?.product_id || null,
            part_number: mat.part_number || prev?.materials?.[idx]?.part_number || '',
          }));
          if (key) mergedMap.set(key, { ...prev, ...item, materials: mergedMaterials });
        });

        const merged = sortNewestMr(Array.from(mergedMap.values()));
        setMaterialReleases(merged);
        localStorage.setItem(MR_STORAGE_KEY, JSON.stringify(merged));
      } else {
        setMaterialReleases(sortNewestMr(localMr));
      }

      const localWo = readLocalList(WO_STORAGE_KEY);
      if (woRes.status === 'fulfilled') {
        const rawWo = woRes.value?.data?.data ?? woRes.value?.data ?? [];
        const apiWo = Array.isArray(rawWo) ? rawWo : [];
        const woMap = new Map();
        localWo.forEach((w) => {
          const key = w.woNo || w.wo_no || w.document_number || w.id;
          if (key) woMap.set(key, w);
        });
        apiWo.forEach((w) => {
          const key = w.woNo || w.wo_no || w.document_number || w.id;
          if (key) woMap.set(key, { ...woMap.get(key), ...w });
        });
        const mergedWo = Array.from(woMap.values());
        setWorkOrders(mergedWo);
        localStorage.setItem(WO_STORAGE_KEY, JSON.stringify(mergedWo));
      } else {
        setWorkOrders(localWo);
      }
    } finally {
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    fetchAllData();
  }, [fetchAllData]);

  useEffect(() => {
    if (!activeMenuId) return undefined;
    const handleOutsideClick = () => setActiveMenuId(null);
    window.addEventListener('click', handleOutsideClick);
    return () => window.removeEventListener('click', handleOutsideClick);
  }, [activeMenuId]);

  const [formData, setFormData] = useState({
    mrNo: newMrNumber(),
    refWO: '',
    date: new Date().toISOString().split('T')[0],
    pic: '',
    status: 'Dikeluarkan',
    materials: [],
  });

  const availableMonthOptions = useMemo(() => {
    const set = new Set();
    materialReleases.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) set.add(ym.key);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [materialReleases]);

  const filteredRelease = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return materialReleases.filter((item) => {
      if (monthFilter !== 'ALL') {
        const ym = extractYearMonth(extractCleanDate(item));
        if (ym?.key !== monthFilter) return false;
      }
      if (!q) return true;
      return (
        item.mrNo?.toLowerCase().includes(q) ||
        item.refWO?.toLowerCase().includes(q) ||
        item.pic?.toLowerCase().includes(q)
      );
    });
  }, [materialReleases, searchTerm, monthFilter]);

  const pagination = usePagination(filteredRelease, 10);

  // Rekap History Per Bulan (Januari s/d Bulan Berjalan)
  const availableYears = useMemo(() => {
    const years = new Set([currentYear]);
    materialReleases.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) years.add(ym.year);
    });
    return Array.from(years).sort((a, b) => b - a);
  }, [materialReleases, currentYear]);

  const monthlyHistoryRecords = useMemo(() => {
    const maxMonth = selectedHistoryYear === currentYear ? currentMonth : 12;
    const grouped = new Map();

    materialReleases.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (!ym || ym.year !== selectedHistoryYear) return;
      if (!grouped.has(ym.key)) grouped.set(ym.key, []);
      grouped.get(ym.key).push(item);
    });

    const records = [];
    for (let m = maxMonth; m >= 1; m -= 1) {
      const key = `${selectedHistoryYear}-${String(m).padStart(2, '0')}`;
      const list = grouped.get(key) || [];
      const issuedCount = list.filter((mr) => mr.status === 'Dikeluarkan').length;
      const draftCount = list.filter((mr) => mr.status === 'Draft').length;
      const totalItemLines = list.reduce((sum, mr) => sum + (mr.materials?.length || 0), 0);
      const totalQtyOut = list.reduce(
        (sum, mr) => sum + (mr.materials || []).reduce((s, mat) => s + Number(mat.qty || 0), 0),
        0
      );

      records.push({
        key,
        month: m,
        year: selectedHistoryYear,
        label: `${MONTHS_ID[m - 1]} ${selectedHistoryYear}`,
        isPastMonth: selectedHistoryYear < currentYear || m < currentMonth,
        items: list,
        totalDocs: list.length,
        issuedCount,
        draftCount,
        totalItemLines,
        totalQtyOut,
      });
    }
    return records;
  }, [materialReleases, selectedHistoryYear, currentYear, currentMonth]);

  const handleExportYearlyExcel = () => {
    if (exporting) return;
    setExporting(true);
    try {
      const recapRows = monthlyHistoryRecords.map((rec) => ({
        'Periode Bulan': rec.label,
        'Status Periode': rec.isPastMonth ? 'Arsip Bulan Lalu' : 'Bulan Berjalan',
        'Total Dokumen': rec.totalDocs,
        Dikeluarkan: rec.issuedCount,
        Draft: rec.draftCount,
        'Total Qty Komponen': `${rec.totalQtyOut} Item (${rec.totalItemLines} baris)`,
      }));

      recapRows.push({
        'Periode Bulan': `TOTAL ${selectedHistoryYear}`,
        'Status Periode': '-',
        'Total Dokumen': monthlyHistoryRecords.reduce((s, r) => s + r.totalDocs, 0),
        Dikeluarkan: monthlyHistoryRecords.reduce((s, r) => s + r.issuedCount, 0),
        Draft: monthlyHistoryRecords.reduce((s, r) => s + r.draftCount, 0),
        'Total Qty Komponen': `${monthlyHistoryRecords.reduce((s, r) => s + r.totalQtyOut, 0)} Item (${monthlyHistoryRecords.reduce((s, r) => s + r.totalItemLines, 0)} baris)`,
      });

      exportMrExcelFile({
        fileName: `Rekap_MaterialRelease_${selectedHistoryYear}.xlsx`,
        recapSheetName: `Rekap ${selectedHistoryYear}`,
        detailSheetName: `Rincian MR ${selectedHistoryYear}`,
        materialSheetName: `Per Komponen ${selectedHistoryYear}`,
        recapRows,
        monthRecords: monthlyHistoryRecords,
        emptyText: `Belum ada data Material Release di tahun ${selectedHistoryYear}.`,
      });

      swalSuccess('Berhasil', `Rekap Excel tahun ${selectedHistoryYear} berhasil diunduh!`);
    } catch (err) {
      console.error('Gagal export Excel MR:', err);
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
        'Total Dokumen': rec.totalDocs,
        Dikeluarkan: rec.issuedCount,
        Draft: rec.draftCount,
        'Total Qty Komponen': `${rec.totalQtyOut} Item (${rec.totalItemLines} baris)`,
      }];

      const safeLabel = String(rec.label).replace(/\s+/g, '_');
      exportMrExcelFile({
        fileName: `MaterialRelease_${safeLabel}.xlsx`,
        recapSheetName: 'Rekap',
        detailSheetName: 'Rincian MR',
        materialSheetName: 'Per Komponen',
        recapRows,
        monthRecords: [rec],
        emptyText: `Belum ada data Material Release pada bulan ${rec.label}.`,
      });

      swalSuccess('Berhasil', `Excel ${rec.label} berhasil diunduh!`);
    } catch (err) {
      console.error('Gagal export Excel bulanan MR:', err);
      swalError('Gagal Export Excel', err.message || 'Terjadi kesalahan saat membuat file Excel.');
    } finally {
      setExporting(false);
    }
  };

  const getStatusBadge = (status) => {
    switch (status) {
      case 'Dikeluarkan':
        return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-400';
      case 'Draft':
        return 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-400';
      default:
        return 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-400';
    }
  };

  const handleOpenAddForm = () => {
    setFormError(null);
    const latestWO = readLocalList(WO_STORAGE_KEY);
    if (latestWO.length > 0) setWorkOrders(latestWO);
    setFormData({
      mrNo: newMrNumber(),
      refWO: '',
      date: new Date().toISOString().split('T')[0],
      pic: '',
      status: 'Dikeluarkan',
      materials: [],
    });
    setViewMode('form');
  };

  const handleWoChange = (e) => {
    const selectedWoNo = e.target.value;
    const wo = workOrders.find((w) => (w.woNo || w.wo_no || w.document_number) === selectedWoNo);

    if (wo) {
      const baseOutput = Number(wo.bom_output_qty || wo.output_quantity || 1);
      const targetQty = Number(wo.targetQty || wo.target_qty || 1);
      const multiplier = targetQty / (baseOutput > 0 ? baseOutput : 1);
      const rawList = wo.raw_materials || wo.materials || [];

      const combined = rawList.map((m) => ({
        product_id: m.product_id || null,
        part_number: m.part_number || m.part_no1 || '',
        desc: m.desc || m.description || m.itemName || m.item_desc || 'Material',
        qty: Math.ceil(Number(m.qty || m.quantity || 1) * multiplier),
        unit: m.unit || 'PCS',
      }));

      if (combined.length === 0 && Array.isArray(wo.items)) {
        wo.items.forEach((it) => {
          combined.push({
            product_id: it.product_id || null,
            part_number: it.part_number || it.product?.part_number || '',
            desc: it.description || it.desc || it.product?.name || 'Komponen',
            qty: Number(it.target_qty || it.qty_sent || it.quantity || 1),
            unit: it.unit || 'PCS',
          });
        });
      }

      setFormData((prev) => ({
        ...prev,
        refWO: selectedWoNo,
        materials: combined,
      }));
    } else {
      setFormData((prev) => ({ ...prev, refWO: '', materials: [] }));
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setFormError(null);

    if (!formData.refWO) {
      setFormError('Pilih referensi Work Order terlebih dahulu!');
      return;
    }

    if (!formData.materials || formData.materials.length === 0) {
      setFormError('Daftar material masih kosong. Pilih Work Order dengan benar!');
      return;
    }

    if (formData.materials.some((m) => !Number.isFinite(Number(m.qty)) || Number(m.qty) <= 0)) {
      setFormError('Kuantitas setiap material harus lebih besar dari 0!');
      return;
    }

    const sanitizedPayload = {
      ...formData,
      mrNo: formData.mrNo.trim(),
      pic: formData.pic.trim(),
      materials: formData.materials.map((m) => ({
        ...m,
        qty: Number(m.qty),
      })),
    };

    setLoading(true);
    try {
      const response = await api.post('/material-releases', sanitizedPayload);

      if (sanitizedPayload.status === 'Dikeluarkan') {
        syncWorkOrderStatusToInProgress(sanitizedPayload.refWO, workOrders);
      }

      const apiRecord = normalizeMrItem(response.data?.data);
      const savedItem = {
        ...sanitizedPayload,
        id: apiRecord?.id || sanitizedPayload.mrNo,
      };

      const updated = sortNewestMr([
        savedItem,
        ...materialReleases.filter((item) => item.mrNo !== savedItem.mrNo),
      ]);
      setMaterialReleases(updated);
      localStorage.setItem(MR_STORAGE_KEY, JSON.stringify(updated));

      if (typeof swalToast === 'function') {
        swalToast(
          response.data?.message || 'Material Release disimpan & stok komponen terpotong!',
          'success'
        );
      }

      setViewMode('list');
    } catch (error) {
      if (error.response) {
        setFormError(error.response.data?.message || JSON.stringify(error.response.data));
      } else if (error.request) {
        setFormError('Server Laravel tidak merespons. Pastikan backend aktif.');
      } else {
        setFormError(`Error: ${error.message}`);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleReleaseDraft = async (item) => {
    setActiveMenuId(null);
    const ok = await swalConfirm({
      title: 'Keluarkan Bahan Baku Sekarang?',
      text: `Dokumen ${item.mrNo} akan diubah menjadi 'Dikeluarkan' dan stok komponen di Inventory akan langsung dipotong.`,
      confirmText: 'Ya, Keluarkan',
      cancelText: 'Batal',
      icon: 'question',
    });
    if (!ok) return;

    setLoading(true);
    try {
      let updatedRecord = { ...item, status: 'Dikeluarkan' };
      if (isValidDbId(item.id)) {
        const res = await api.put(`/material-releases/${item.id}`, {
          status: 'Dikeluarkan',
          materials: item.materials,
        });
        const fromApi = normalizeMrItem(res.data?.data);
        if (fromApi) {
          updatedRecord = { ...updatedRecord, ...fromApi, materials: item.materials };
        }
      } else {
        const res = await api.post('/material-releases', updatedRecord);
        const fromApi = normalizeMrItem(res.data?.data);
        if (fromApi?.id) updatedRecord.id = fromApi.id;
      }

      syncWorkOrderStatusToInProgress(item.refWO, workOrders);

      const updatedList = materialReleases.map((mr) => (mr.id === item.id ? updatedRecord : mr));
      setMaterialReleases(updatedList);
      localStorage.setItem(MR_STORAGE_KEY, JSON.stringify(updatedList));

      if (typeof swalToast === 'function') {
        swalToast('Material Release berhasil dikeluarkan & stok terpotong!', 'success');
      }
    } catch (error) {
      swalError(
        'Gagal Mengeluarkan Material',
        error.response?.data?.message || error.message || 'Terjadi kesalahan saat memotong stok.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (itemOrId) => {
    const target =
      typeof itemOrId === 'object' && itemOrId !== null
        ? itemOrId
        : materialReleases.find((m) => m.id === itemOrId);
    if (!target) return;

    setActiveMenuId(null);

    if (target.status === 'Dikeluarkan') {
      swalError(
        'Tidak Dapat Dihapus',
        "Dokumen Material Release berstatus 'Dikeluarkan' tidak dapat dihapus karena stok komponen sudah dipotong."
      );
      return;
    }

    const ok = await swalConfirm({
      title: 'Hapus Draft Material Release?',
      text: `Apakah Anda yakin ingin menghapus dokumen ${target.mrNo}?`,
      confirmText: 'Ya, Hapus',
      cancelText: 'Batal',
      icon: 'warning',
    });
    if (!ok) return;

    try {
      if (isValidDbId(target.id)) {
        await api.delete(`/material-releases/${target.id}`);
      }
      const updated = materialReleases.filter((item) => item.id !== target.id);
      setMaterialReleases(updated);
      localStorage.setItem(MR_STORAGE_KEY, JSON.stringify(updated));

      if (typeof swalToast === 'function') {
        swalToast('Draft Material Release berhasil dihapus.', 'success');
      }
    } catch (error) {
      swalError(
        'Gagal Menghapus',
        error.response?.data?.message || 'Dokumen Material Release gagal dihapus.'
      );
    }
  };

  const handlePrint = (item) => {
    setActiveMenuId(null);
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      swalError('Pop-up Diblokir', 'Izinkan pop-up pada browser untuk mencetak Slip Material Release.');
      return;
    }

    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>Material Release - ${escHtml(item.mrNo)}</title>
          <style>
- { box-sizing: border-box; }
            body { font-family: Arial, sans-serif; font-size: 11px; padding: 20px; color: #000; }
            h2, h3 { text-align: center; margin: 2px; }
            table { width: 100%; border-collapse: collapse; margin-top: 15px; }
            th, td { border: 1px solid #000; padding: 6px; text-align: left; }
            th { background-color: #f0f0f0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
            .center { text-align: center; }
          </style>
        </head>
        <body>
          <h2>PT. ALDIGENS PUTERA PERSADA</h2>
          <h3>BUKTI PENGELUARAN MATERIAL (MATERIAL RELEASE)</h3>
          <p><strong>No. MR:</strong> ${escHtml(item.mrNo)} &nbsp;&nbsp;&nbsp;&nbsp; <strong>Ref. WO:</strong> ${escHtml(item.refWO || '-')}</p>
          <p><strong>Tanggal:</strong> ${escHtml(extractCleanDate(item))} &nbsp;&nbsp;&nbsp;&nbsp; <strong>Penanggung Jawab:</strong> ${escHtml(item.pic || '-')}</p>
          <table>
            <thead>
              <tr><th class="center" style="width: 40px;">No</th><th>Deskripsi Material / Komponen</th><th class="center" style="width: 80px;">Kuantitas</th><th class="center" style="width: 80px;">Satuan</th></tr>
            </thead>
            <tbody>
              ${(item.materials || [])
                .map(
                  (m, idx) =>
                    `<tr><td class="center">${idx + 1}</td><td>${escHtml(m.desc)}</td><td class="center">${escHtml(m.qty)}</td><td class="center">${escHtml(m.unit)}</td></tr>`
                )
                .join('')}
            </tbody>
          </table>
          <br/><br/>
          <table style="border: none; width: 100%;">
            <tr>
              <td style="border: none; text-align: center; height: 60px; vertical-align: bottom;">Diserahkan Oleh (Gudang),<br/><br/>( ______________ )</td>
              <td style="border: none; text-align: center; height: 60px; vertical-align: bottom;">Diterima Oleh (Produksi),<br/><br/>( ______________ )</td>
            </tr>
          </table>
          <script>window.onload = function() { window.focus(); setTimeout(() => { window.print(); }, 400); };</script>
        </body>
      </html>
    `);
    printWindow.document.close();
  };

  if (viewMode === 'form') {
    return (
      <div className="p-6 max-w-5xl mx-auto">
        <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-800 p-8">
          <div className="flex items-center justify-between mb-8 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-3">
              <button
                onClick={() => setViewMode('list')}
                className="p-2 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition cursor-pointer"
              >
                <ArrowLeft className="h-5 w-5 text-slate-500" />
              </button>
              <div>
                <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100">
                  Rilis Bahan Baku (Material Release)
                </h2>
                <p className="text-xs text-slate-500">
                  Keluarkan komponen satuan dari Inventory berdasarkan referensi Work Order
                </p>
              </div>
            </div>
            <span className="px-3 py-1 bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 rounded-full text-xs font-semibold">
              {formData.mrNo}
            </span>
          </div>

          <form onSubmit={handleSave} className="space-y-6">
            {formError && (
              <div className="p-4 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl text-rose-700 dark:text-rose-300 text-sm flex items-start gap-3">
                <span className="font-bold">Perhatian:</span>
                <div className="flex-1">{formError}</div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 bg-slate-50 dark:bg-slate-950/50 p-5 rounded-xl border border-slate-200/60 dark:border-slate-800">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                  Pilih Work Order (WO)
                </label>
                <select
                  required
                  value={formData.refWO}
                  onChange={handleWoChange}
                  className="w-full px-4 py-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 dark:text-white"
                >
                  <option value="">-- Pilih Referensi WO --</option>
                  {workOrders.map((wo) => {
                    const woCode = wo.woNo || wo.wo_no || wo.document_number;
                    const prodName = wo.product?.name || wo.product || wo.model_bracket || '-';
                    return (
                      <option key={wo.id || woCode} value={woCode}>
                        {woCode} — {prodName} ({wo.status || 'Menunggu'})
                      </option>
                    );
                  })}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                  Penanggung Jawab (PIC)
                </label>
                <input
                  required
                  type="text"
                  placeholder="Nama petugas gudang..."
                  value={formData.pic}
                  onChange={(e) => setFormData({ ...formData, pic: e.target.value })}
                  className="w-full px-4 py-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                  Status Dokumen
                </label>
                <select
                  value={formData.status}
                  onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                  className="w-full px-4 py-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 dark:text-white"
                >
                  <option value="Dikeluarkan">Dikeluarkan (Potong Stok Komponen)</option>
                  <option value="Draft">Draft (Belum Potong Stok)</option>
                </select>
              </div>
            </div>

            <div>
              <h3 className="text-sm font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-3">
                Daftar Komponen Material
              </h3>
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-100 dark:bg-slate-950 text-slate-500 text-xs uppercase font-semibold">
                    <tr>
                      <th className="px-4 py-3 w-12 text-center">#</th>
                      <th className="px-4 py-3">Part Number</th>
                      <th className="px-4 py-3">Deskripsi Komponen</th>
                      <th className="px-4 py-3 w-36">Kuantitas</th>
                      <th className="px-4 py-3 w-32">Satuan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 bg-white dark:bg-slate-900">
                    {formData.materials.length === 0 ? (
                      <tr>
                        <td colSpan="5" className="px-4 py-8 text-center text-slate-400">
                          Pilih Work Order di atas untuk memuat daftar material.
                        </td>
                      </tr>
                    ) : (
                      formData.materials.map((m, idx) => (
                        <tr key={idx}>
                          <td className="px-4 py-3 text-center text-slate-400">{idx + 1}</td>
                          <td className="px-4 py-3 font-mono text-xs text-indigo-400">
                            {m.part_number || '-'}
                          </td>
                          <td className="px-4 py-3 font-medium text-slate-800 dark:text-slate-200">{m.desc}</td>
                          <td className="px-4 py-3">
                            <input
                              type="number"
                              min="0.001"
                              step="any"
                              required
                              value={m.qty}
                              onChange={(e) => {
                                const val = e.target.value;
                                const updated = formData.materials.map((item, i) =>
                                  i === idx ? { ...item, qty: val === '' ? '' : Number(val) } : item
                                );
                                setFormData({ ...formData, materials: updated });
                              }}
                              className="w-full px-3 py-1 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-sm dark:text-white outline-none focus:ring-1 focus:ring-blue-500"
                            />
                          </td>
                          <td className="px-4 py-3 text-slate-600 dark:text-slate-400">{m.unit}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-6 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className="px-6 py-2.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl font-medium transition cursor-pointer"
                disabled={loading}
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={loading}
                className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-6 py-2.5 rounded-xl font-medium shadow-lg shadow-blue-500/25 transition cursor-pointer disabled:opacity-50"
              >
                <Save className="h-4 w-4" /> {loading ? 'Menyimpan...' : 'Simpan Pengeluaran Bahan'}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-5">
      {/* Switcher Tab Daftar & History Per Bulan */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 bg-white dark:bg-slate-900 p-4 rounded-xl shadow-sm border border-slate-200 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('list')}
            className={`px-4 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 transition cursor-pointer ${
              activeTab === 'list'
                ? 'bg-blue-600 text-white shadow'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <List className="h-4 w-4" />
            <span>Daftar Material Release</span>
            <span className={`px-2 py-0.5 text-xs rounded-full ${activeTab === 'list' ? 'bg-black/20' : 'bg-slate-200 dark:bg-slate-700'}`}>
              {materialReleases.length}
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
                ? 'bg-emerald-600 text-white shadow'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <History className="h-4 w-4" />
            <span>History Per Bulan</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={fetchAllData}
            title="Sinkronkan data dari server"
            className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={handleOpenAddForm}
            className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-medium transition shadow-sm cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Rilis Bahan Baku
          </button>
        </div>
      </div>

      {activeTab === 'list' ? (
        <div className="bg-white dark:bg-slate-900 rounded-xl shadow-sm border border-slate-200 dark:border-slate-800">
          <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  placeholder="Cari no. rilis, WO, atau PIC..."
                  className="pl-9 pr-4 py-2 w-full sm:w-72 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 dark:text-slate-200"
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    pagination.setCurrentPage(1);
                  }}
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
                  className="px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-700 dark:text-slate-200 outline-none focus:ring-2 focus:ring-blue-500"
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
          </div>

          <div className="overflow-x-auto min-h-[350px]">
            <table className="w-full text-left text-sm whitespace-nowrap">
              <thead className="bg-slate-50 dark:bg-slate-950/50 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="px-6 py-4 font-medium">Tanggal</th>
                  <th className="px-6 py-4 font-medium">No. Pengeluaran</th>
                  <th className="px-6 py-4 font-medium">Ref. WO</th>
                  <th className="px-6 py-4 font-medium">Penanggung Jawab</th>
                  <th className="px-6 py-4 font-medium">Status</th>
                  <th className="px-6 py-4 font-medium text-center">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                {pagination.totalItems === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-8 text-center text-slate-400">
                      Tidak ada data pengeluaran bahan baku.
                    </td>
                  </tr>
                ) : (
                  pagination.paginatedItems.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition relative">
                      <td className="px-6 py-4">{extractCleanDate(item) || '-'}</td>
                      <td className="px-6 py-4 font-medium text-blue-600 dark:text-blue-400 flex items-center gap-2">
                        <Box className="h-4 w-4 text-slate-400" />
                        {item.mrNo}
                      </td>
                      <td className="px-6 py-4 text-slate-500 dark:text-slate-400">{item.refWO || '-'}</td>
                      <td className="px-6 py-4">{item.pic || '-'}</td>
                      <td className="px-6 py-4">
                        <span
                          className={`px-2.5 py-1 rounded-full text-[11px] font-medium flex items-center gap-1 w-max ${getStatusBadge(
                            item.status
                          )}`}
                        >
                          {item.status === 'Dikeluarkan' && <CheckCircle2 className="h-3 w-3" />}
                          {item.status}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-center relative" onClick={(e) => e.stopPropagation()}>
                        <button
                          onClick={() => setActiveMenuId(activeMenuId === item.id ? null : item.id)}
                          className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <MoreVertical className="h-4 w-4 inline" />
                        </button>

                        {activeMenuId === item.id && (
                          <div className="absolute right-12 top-10 w-48 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl py-1.5 z-20 text-left">
                            {item.status === 'Draft' && (
                              <button
                                onClick={() => handleReleaseDraft(item)}
                                className="w-full px-4 py-2 text-xs font-medium flex items-center gap-2.5 hover:bg-blue-50 dark:hover:bg-blue-950/30 text-blue-600 dark:text-blue-400 cursor-pointer"
                              >
                                <Send className="h-4 w-4" /> Keluarkan Material
                              </button>
                            )}
                            <button
                              onClick={() => handlePrint(item)}
                              className="w-full px-4 py-2 text-xs font-medium flex items-center gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                            >
                              <Printer className="h-4 w-4 text-emerald-500" /> Cetak Slip Rilis
                            </button>
                            {item.status === 'Draft' && (
                              <button
                                onClick={() => handleDelete(item)}
                                className="w-full px-4 py-2 text-xs font-medium flex items-center gap-2.5 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-600 dark:text-rose-400 border-t border-slate-100 dark:border-slate-700 cursor-pointer"
                              >
                                <Trash2 className="h-4 w-4" /> Hapus Draft
                              </button>
                            )}
                          </div>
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
      ) : (
        /* ---------- TAB 2: HISTORY PER BULAN (INLINE ACCORDION) ---------- */
        <div className="bg-white dark:bg-slate-900 rounded-xl shadow-sm border border-slate-200 dark:border-slate-800 p-6 space-y-4">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">
                Catatan History Material Release Per Bulan
              </h2>
              <p className="text-xs text-slate-500">
                Rekap pengeluaran bahan baku otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk langsung membuka rinciannya.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <span className="text-xs font-semibold text-slate-500 uppercase">Tahun:</span>
              <select
                value={selectedHistoryYear}
                onChange={(e) => {
                  setSelectedHistoryYear(Number(e.target.value));
                  setExpandedHistoryMonthKey(null);
                }}
                className="px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-lg text-sm font-semibold"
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

          <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
            <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800">
              <thead className="bg-slate-50 dark:bg-slate-950/50">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-slate-500 uppercase">Periode Bulan</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-500 uppercase">Total Dokumen</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-500 uppercase">Dikeluarkan</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-500 uppercase">Draft</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-500 uppercase">Total Qty Komponen</th>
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
                          {rec.totalDocs} MR
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-emerald-600 dark:text-emerald-400 font-semibold">
                          {rec.issuedCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-amber-600 dark:text-amber-400 font-semibold">
                          {rec.draftCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-bold text-slate-700 dark:text-slate-200">
                          {rec.totalQtyOut} Item ({rec.totalItemLines} baris)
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
                              className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 px-3 py-1 rounded-lg text-xs font-semibold bg-blue-50 hover:bg-blue-100 dark:bg-blue-500/15 dark:hover:bg-blue-500/25 text-blue-600 dark:text-blue-300 transition cursor-pointer"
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
                          <td colSpan={6} className="p-4 bg-slate-50/70 dark:bg-slate-950/60 border-t border-slate-200 dark:border-slate-800">
                            <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 shadow-xs">
                              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
                                <div>
                                  <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">
                                    Rincian Pengeluaran Material — {rec.label}
                                  </h3>
                                  <p className="text-xs text-slate-500">
                                    Total {rec.totalDocs} dokumen MR • Dikeluarkan: {rec.issuedCount} • Total Kuantitas Keluar: {rec.totalQtyOut}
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
                                    className="text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800 cursor-pointer"
                                  >
                                    Tutup
                                  </button>
                                </div>
                              </div>

                              {rec.items.length === 0 ? (
                                <p className="text-sm text-slate-400 py-4 text-center">
                                  Tidak ada catatan pengeluaran bahan baku pada bulan {rec.label}.
                                </p>
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                                    <thead>
                                      <tr className="text-left text-xs uppercase text-slate-400 border-b border-slate-200 dark:border-slate-800">
                                        <th className="py-2 px-3">Tanggal</th>
                                        <th className="py-2 px-3">No. Pengeluaran</th>
                                        <th className="py-2 px-3">Ref. WO</th>
                                        <th className="py-2 px-3">PIC</th>
                                        <th className="py-2 px-3">Komponen Dikeluarkan</th>
                                        <th className="py-2 px-3 text-center">Status</th>
                                        <th className="py-2 px-3 text-center">Aksi</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                      {rec.items.map((mrItem, i) => (
                                        <tr key={mrItem.id || i} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                          <td className="py-2 px-3 text-slate-500 whitespace-nowrap">
                                            {extractCleanDate(mrItem) || '-'}
                                          </td>
                                          <td className="py-2 px-3 font-mono font-bold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                                            {mrItem.mrNo}
                                          </td>
                                          <td className="py-2 px-3 font-mono text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                            {mrItem.refWO || '-'}
                                          </td>
                                          <td className="py-2 px-3 text-slate-700 dark:text-slate-200">
                                            {mrItem.pic || '-'}
                                          </td>
                                          <td className="py-2 px-3 text-xs text-slate-500 dark:text-slate-400 max-w-xs truncate">
                                            {(mrItem.materials || [])
                                              .map((m) => `${m.desc}: ${m.qty} ${m.unit}`)
                                              .join(', ') || '-'}
                                          </td>
                                          <td className="py-2 px-3 text-center whitespace-nowrap">
                                            <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${getStatusBadge(mrItem.status)}`}>
                                              {mrItem.status}
                                            </span>
                                          </td>
                                          <td className="py-2 px-3 text-center whitespace-nowrap space-x-2">
                                            {mrItem.status === 'Draft' && (
                                              <button
                                                type="button"
                                                onClick={() => handleReleaseDraft(mrItem)}
                                                className="text-blue-600 hover:text-blue-500 dark:text-blue-400 inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                              >
                                                <Send className="h-3.5 w-3.5" /> Keluarkan
                                              </button>
                                            )}
                                            <button
                                              type="button"
                                              onClick={() => handlePrint(mrItem)}
                                              className="text-emerald-600 hover:text-emerald-500 dark:text-emerald-400 inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                            >
                                              <Printer className="h-3.5 w-3.5" /> Cetak Slip
                                            </button>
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