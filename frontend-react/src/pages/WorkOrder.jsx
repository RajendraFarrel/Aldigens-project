import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Search, Plus, Edit2, Printer, X, Save, FileText, Factory,
  RefreshCw, Clock, CheckCircle2, Wrench, Trash2,
  Calendar, List, History, ChevronRight,
} from 'lucide-react';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';
import api, { getBoms } from '../services/api';
import { swalToast } from '../utils/swal';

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
  const raw = String(item?.date || item?.wo_date || item?.start_date || item?.created_at || '');
  if (raw) {
    return raw.includes('T') ? raw.split('T')[0] : raw.slice(0, 10);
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

const sortNewestWo = (list = []) =>
  [...list].sort((a, b) => {
    const dateA = extractCleanDate(a);
    const dateB = extractCleanDate(b);
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    return Number(b?.id || 0) - Number(a?.id || 0);
  });

const normalizeWoItem = (raw) => {
  if (!raw || typeof raw !== 'object') return null;
  const woNo = raw.woNo || raw.wo_no || raw.wo_number || raw.document_number || '';
  if (!woNo) return null;

  return {
    ...raw,
    id: raw.id || `wo-${woNo}`,
    date: extractCleanDate(raw) || new Date().toISOString().split('T')[0],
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
    start_date: extractCleanDate({ date: raw.start_date }) || extractCleanDate(raw) || '',
    finish_date: extractCleanDate({ date: raw.finish_date }) || '',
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

  const mappedDoWo = savedLocalWO.map((wo) => {
    const existingMatch = savedOldWO.find((o) => (o.woNo || o.wo_no) === (wo.wo_number || wo.woNo));
    return normalizeWoItem({
      ...wo,
      ...existingMatch,
      woNo: wo.wo_number || wo.woNo,
      status: existingMatch?.status || wo.status || 'Menunggu',
    });
  }).filter(Boolean);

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
  `WO-${new Date().toISOString().slice(0, 7).replace('-', '')}-${Math.floor(1000 + Math.random() * 9000)}`;

export default function WorkOrder() {
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  const [searchTerm, setSearchTerm] = useState('');
  const [viewMode, setViewMode] = useState('list');
  const [bomList, setBomList] = useState([]);
  const [loadingSync, setLoadingSync] = useState(false);
  const [saving, setSaving] = useState(false);

  // Tab & Filter Bulan
  const [activeTab, setActiveTab] = useState('list'); // 'list' | 'history'
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [selectedHistoryYear, setSelectedHistoryYear] = useState(currentYear);
  const [expandedHistoryMonthKey, setExpandedHistoryMonthKey] = useState(null);

  const [workOrders, setWorkOrders] = useState(() => {
    const initial = loadMergedLocalWorkOrders();
    localStorage.setItem(WO_STORAGE_KEY, JSON.stringify(initial));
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
        localStorage.setItem(WO_STORAGE_KEY, JSON.stringify(finalList));
      } else {
        setWorkOrders(localCombined);
        localStorage.setItem(WO_STORAGE_KEY, JSON.stringify(localCombined));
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

  const [newWO, setNewWO] = useState({
    woNo: newWoNumber(),
    date: new Date().toISOString().split('T')[0],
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
    start_date: new Date().toISOString().split('T')[0],
    finish_date: '',
    status: 'Menunggu',
    raw_materials: [],
    consumables_b: [],
    consumables_c: [],
  });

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

  // Rekap History Per Bulan (Januari s/d Bulan Berjalan)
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
      const completedCount = list.filter((w) => w.status === 'Selesai').length;
      const inProgressCount = list.filter((w) => w.status === 'Dalam Proses').length;
      const waitingCount = list.length - completedCount - inProgressCount;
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

  const getStatusBadge = (status) => {
    switch (status) {
      case 'Selesai':
        return 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30';
      case 'Dalam Proses':
        return 'bg-sky-500/15 text-sky-300 border border-sky-500/30';
      default:
        return 'bg-amber-500/15 text-amber-300 border border-amber-500/30';
    }
  };

  const handleOpenAddForm = () => {
    setNewWO({
      woNo: newWoNumber(),
      date: new Date().toISOString().split('T')[0],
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
      start_date: new Date().toISOString().split('T')[0],
      finish_date: '',
      status: 'Menunggu',
      raw_materials: [],
      consumables_b: [],
      consumables_c: [],
    });
    setViewMode('form');
  };

  const handleOpenEdit = (wo) => {
    setEditingWO(wo);
    setForm({
      man_power: wo.man_power || '',
      jobdesc: wo.jobdesc || '',
      model_bracket: wo.model_bracket || wo.product || '',
      start_date: extractCleanDate({ date: wo.start_date }) || '',
      finish_date: extractCleanDate({ date: wo.finish_date }) || '',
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
          date: extractCleanDate(editingWO) || new Date().toISOString().split('T')[0],
        });
        if (res.data?.data?.id) dbId = res.data.data.id;
      }

      const updatedList = workOrders.map((wo) =>
        wo.woNo === editingWO.woNo ? { ...wo, ...updatedFields, id: dbId } : wo
      );

      setWorkOrders(updatedList);
      localStorage.setItem(WO_STORAGE_KEY, JSON.stringify(updatedList));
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
      localStorage.setItem(WO_STORAGE_KEY, JSON.stringify(updatedList));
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
    if (wo.status !== 'Menunggu') {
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
      localStorage.setItem(WO_STORAGE_KEY, JSON.stringify(updatedList));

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
                  <tr><td class="col-label">Start</td><td>: ${escHtml(wo.start_date || '')}</td></tr>
                  <tr><td class="col-label">Finish</td><td>: ${escHtml(wo.finish_date || '')}</td></tr>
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
      <div className="p-4 md:p-8 w-full max-w-full">
        <div className="bg-slate-900 rounded-2xl border border-slate-800 p-8 space-y-6">
          <div className="flex items-center justify-between pb-5 border-b border-slate-800">
            <div>
              <h2 className="text-xl font-bold text-white">Buat Work Order (WO)</h2>
              <p className="text-sm text-slate-400">
                Tarik formula BOM dari database untuk perintah kerja perakitan produksi.
              </p>
            </div>
            <span className="px-3.5 py-1.5 bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 rounded-xl text-xs font-mono font-bold">
              {newWO.woNo}
            </span>
          </div>

          <form onSubmit={handleSaveNewWO} className="space-y-6">
            <div className="bg-slate-950 p-5 rounded-2xl border border-indigo-500/30">
              <label className="text-xs font-bold uppercase tracking-wider text-indigo-400 mb-2 flex items-center gap-2">
                <Factory className="h-4 w-4" /> Pilih Referensi BOM (Bill of Materials)
              </label>
              <select
                value={newWO.refBOM}
                onChange={handleBomChange}
                className="w-full px-4 py-3 bg-slate-900 border border-slate-800 rounded-xl text-sm text-white outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer"
              >
                <option value="">-- Tarik Data dari BOM ({bomList.length} tersedia) --</option>
                {bomList.map((b, idx) => (
                  <option key={`${b.id || b.document_number}-${idx}`} value={b.document_number}>
                    {b.document_number} — {b.product?.part_number ? `[${b.product.part_number}] ` : ''}
                    {b.product?.name || 'Produk Jadi'}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 bg-slate-950 p-6 rounded-2xl border border-slate-800">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                  Nama Produk Jadi Target *
                </label>
                <input
                  required
                  type="text"
                  placeholder="Otomatis terisi saat pilih BOM..."
                  value={newWO.product}
                  onChange={(e) => setNewWO({ ...newWO, product: e.target.value, model_bracket: e.target.value })}
                  className="w-full px-4 py-3 bg-slate-900 border border-slate-800 rounded-xl text-sm text-white font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                  Target Qty Produksi (Unit/Set) *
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
                  className="w-full px-4 py-3 bg-slate-900 border border-slate-800 rounded-xl text-sm text-white font-bold outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                  Name Man Power / Teknisi
                </label>
                <input
                  type="text"
                  placeholder="Nama operator / teknisi..."
                  value={newWO.man_power}
                  onChange={(e) => setNewWO({ ...newWO, man_power: e.target.value })}
                  className="w-full px-4 py-3 bg-slate-900 border border-slate-800 rounded-xl text-sm text-white outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                    Start Date
                  </label>
                  <input
                    type="date"
                    value={newWO.start_date}
                    onChange={(e) => setNewWO({ ...newWO, start_date: e.target.value })}
                    className="w-full px-4 py-3 bg-slate-900 border border-slate-800 rounded-xl text-sm text-white outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                    Finish Date
                  </label>
                  <input
                    type="date"
                    value={newWO.finish_date}
                    onChange={(e) => setNewWO({ ...newWO, finish_date: e.target.value })}
                    className="w-full px-4 py-3 bg-slate-900 border border-slate-800 rounded-xl text-sm text-white outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                  Jobdesc / Instruksi Kerja
                </label>
                <input
                  type="text"
                  value={newWO.jobdesc}
                  onChange={(e) => setNewWO({ ...newWO, jobdesc: e.target.value })}
                  className="w-full px-4 py-3 bg-slate-900 border border-slate-800 rounded-xl text-sm text-white outline-none focus:ring-2 focus:ring-indigo-500"
                />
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
                className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-6 py-2.5 rounded-xl font-semibold shadow-lg shadow-indigo-600/20 transition cursor-pointer"
              >
                <Save className="h-4 w-4" /> {saving ? 'Menyimpan...' : 'Simpan Work Order'}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  const inProgressCount = workOrders.filter((w) => w.status === 'Dalam Proses' || w.status === 'Menunggu').length;
  const completedCount = workOrders.filter((w) => w.status === 'Selesai').length;

  return (
    <div className="p-4 md:p-8 w-full max-w-full space-y-6">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-slate-900 p-6 rounded-2xl border border-slate-800 shadow-sm">
        <div className="flex items-center gap-4">
          <div className="bg-sky-500/20 border border-sky-500/30 p-3 rounded-xl shadow">
            <Wrench className="h-6 w-6 text-sky-400" />
          </div>
          <div>
            <h1 className="text-2xl font-extrabold text-white tracking-tight">Work Order (WO)</h1>
            <p className="text-sm text-slate-400 mt-1">
              Surat perintah kerja produksi &amp; perakitan barang jadi berdasarkan BOM.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={loadAllData}
            className="p-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 transition cursor-pointer"
            title="Sinkronkan BOM & Work Order"
          >
            <RefreshCw className={`w-4 h-4 ${loadingSync ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={handleOpenAddForm}
            className="flex items-center gap-2 bg-sky-500 hover:bg-sky-600 text-slate-950 px-5 py-2.5 rounded-xl font-bold shadow-lg shadow-sky-500/20 transition cursor-pointer"
          >
            <Plus className="w-5 h-5" />
            <span>Buat Work Order</span>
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
                ? 'bg-sky-500 text-slate-950 shadow'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <List className="h-4 w-4" />
            <span>Daftar Work Order</span>
            <span className={`px-2 py-0.5 text-xs rounded-full ${activeTab === 'list' ? 'bg-black/20' : 'bg-slate-700'}`}>
              {workOrders.length}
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
              className="px-3 py-2 bg-slate-950 border border-slate-800 text-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-sky-500"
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
                <p className="text-xs font-bold uppercase tracking-wider text-slate-400">WO Aktif / Menunggu</p>
                <p className="text-xl font-extrabold text-sky-400 mt-1">{inProgressCount} Perintah Kerja</p>
                <p className="text-xs text-slate-500 mt-1">Siap rilis bahan &amp; dirakit</p>
              </div>
              <div className="p-3 bg-sky-500/15 text-sky-400 rounded-xl">
                <Clock className="w-6 h-6" />
              </div>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex items-center justify-between">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-slate-400">WO Selesai</p>
                <p className="text-xl font-extrabold text-emerald-400 mt-1">{completedCount} Selesai</p>
                <p className="text-xs text-slate-500 mt-1">Sudah masuk Product Result</p>
              </div>
              <div className="p-3 bg-emerald-500/15 text-emerald-400 rounded-xl">
                <CheckCircle2 className="w-6 h-6" />
              </div>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col justify-center">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                Cari No. WO / Produk Target
              </label>
              <div className="relative">
                <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                <input
                  type="text"
                  placeholder="No. WO, Ref. BOM, atau Produk..."
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    pagination.setCurrentPage(1);
                  }}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-10 pr-4 py-2.5 text-sm text-slate-100 outline-none focus:ring-2 focus:ring-sky-500"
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
                    <th className="p-5 font-bold">No. WO</th>
                    <th className="p-5 font-bold">Ref. BOM</th>
                    <th className="p-5 font-bold">Produk Target</th>
                    <th className="p-5 font-bold">Target Qty</th>
                    <th className="p-5 font-bold">Status</th>
                    <th className="p-5 font-bold text-center">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800 text-sm">
                  {pagination.totalItems === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-16 text-center text-slate-500">
                        Tidak ada data Work Order.
                      </td>
                    </tr>
                  ) : (
                    pagination.paginatedItems.map((item, idx) => (
                      <tr key={`${item.woNo || item.id || 'wo'}-${idx}`} className="hover:bg-slate-800/50 transition">
                        <td className="p-5 text-slate-300">{extractCleanDate(item) || '-'}</td>
                        <td className="p-5 font-mono font-bold text-sky-400">{item.woNo}</td>
                        <td className="p-5 font-mono text-indigo-400">{item.refBOM || '-'}</td>
                        <td className="p-5 font-semibold text-white">{item.product}</td>
                        <td className="p-5 text-slate-300">{item.targetQty} Unit</td>
                        <td className="p-5">
                          <span className={`px-3 py-1 rounded-full text-xs font-bold ${getStatusBadge(item.status)}`}>
                            {item.status}
                          </span>
                        </td>
                        <td className="p-5">
                          <div className="flex justify-center gap-2">
                            <button
                              onClick={() => handleOpenEdit(item)}
                              className="p-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg text-blue-400 transition cursor-pointer"
                              title="Edit Data WO"
                            >
                              <Edit2 className="h-4 w-4" />
                            </button>
                            <button
                              onClick={() => handlePrintWO(item)}
                              className="p-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg text-slate-300 transition cursor-pointer"
                              title="Cetak Format Pabrik"
                            >
                              <Printer className="h-4 w-4" />
                            </button>
                            {item.status === 'Menunggu' && (
                              <button
                                onClick={() => handleDeleteWO(item)}
                                className="p-1.5 bg-slate-800 hover:bg-rose-600 rounded-lg text-rose-400 hover:text-white transition cursor-pointer"
                                title="Hapus WO"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            )}
                          </div>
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
                Catatan History Work Order (WO) Per Bulan
              </h2>
              <p className="text-xs text-slate-400">
                Rekap surat perintah kerja produksi otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk langsung membuka rinciannya.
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
                className="px-3 py-1.5 bg-slate-950 border border-slate-800 text-slate-200 rounded-xl text-sm font-semibold outline-none focus:ring-2 focus:ring-sky-500"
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
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-400 uppercase">Total WO</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-400 uppercase">Selesai</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-400 uppercase">Dalam Proses</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-400 uppercase">Menunggu</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-400 uppercase">Total Target Unit</th>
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
                            ? 'bg-sky-950/60'
                            : 'hover:bg-slate-800/50'
                        }`}
                      >
                        <td className="px-6 py-3.5 whitespace-nowrap text-sm font-semibold text-white">
                          <div className="flex items-center gap-2">
                            <Calendar className="h-4 w-4 text-sky-400" />
                            <span>{rec.label}</span>
                            {rec.isPastMonth ? (
                              <span className="px-2 py-0.5 text-[10px] rounded bg-slate-800 text-slate-300 border border-slate-700">
                                Arsip Bulan Lalu
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 text-[10px] rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">
                                Bulan Berjalan
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-bold text-slate-200">
                          {rec.totalDocs} WO
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-emerald-400 font-semibold">
                          {rec.completedCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-sky-400 font-semibold">
                          {rec.inProgressCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-amber-400 font-semibold">
                          {rec.waitingCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-bold text-slate-200">
                          {rec.totalTargetQty} Unit
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedHistoryMonthKey(isSelected ? null : rec.key);
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30 transition cursor-pointer"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            <span>{isSelected ? 'Tutup Rincian' : 'Lihat Rincian'}</span>
                            <ChevronRight className={`h-3.5 w-3.5 transition-transform ${isSelected ? 'rotate-90' : ''}`} />
                          </button>
                        </td>
                      </tr>

                      {isSelected && (
                        <tr>
                          <td colSpan={7} className="p-4 bg-slate-950 border-t border-slate-800">
                            <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 space-y-3">
                              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-800 pb-2.5">
                                <div>
                                  <h3 className="text-sm font-bold text-white">
                                    Rincian Work Order — {rec.label}
                                  </h3>
                                  <p className="text-xs text-slate-400">
                                    Total {rec.totalDocs} perintah kerja • Selesai: {rec.completedCount} • Target Keseluruhan: {rec.totalTargetQty} Unit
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
                                  Tidak ada catatan Work Order pada bulan {rec.label}.
                                </p>
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="min-w-full divide-y divide-slate-800 text-sm">
                                    <thead>
                                      <tr className="text-left text-xs uppercase text-slate-400 border-b border-slate-800">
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
                                    <tbody className="divide-y divide-slate-800">
                                      {rec.items.map((wItem, i) => (
                                        <tr key={wItem.id || wItem.woNo || i} className="hover:bg-slate-800/50">
                                          <td className="py-2 px-3 text-slate-400 whitespace-nowrap">
                                            {extractCleanDate(wItem) || '-'}
                                          </td>
                                          <td className="py-2 px-3 font-mono font-bold text-sky-400 whitespace-nowrap">
                                            {wItem.woNo}
                                          </td>
                                          <td className="py-2 px-3 font-mono text-indigo-400 text-xs whitespace-nowrap">
                                            {wItem.refBOM || '-'}
                                          </td>
                                          <td className="py-2 px-3 text-white font-medium">
                                            {wItem.product}
                                          </td>
                                          <td className="py-2 px-3 text-slate-400 text-xs">
                                            {wItem.man_power || '-'}
                                          </td>
                                          <td className="py-2 px-3 text-center text-slate-200 font-semibold whitespace-nowrap">
                                            {wItem.targetQty} Unit
                                          </td>
                                          <td className="py-2 px-3 text-center whitespace-nowrap">
                                            <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${getStatusBadge(wItem.status)}`}>
                                              {wItem.status}
                                            </span>
                                          </td>
                                          <td className="py-2 px-3 text-center whitespace-nowrap space-x-2">
                                            <button
                                              type="button"
                                              onClick={() => handleOpenEdit(wItem)}
                                              className="text-blue-400 hover:text-blue-300 inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                            >
                                              <Edit2 className="h-3.5 w-3.5" /> Edit
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => handlePrintWO(wItem)}
                                              className="text-slate-300 hover:text-white inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                            >
                                              <Printer className="h-3.5 w-3.5" /> Cetak
                                            </button>
                                            {wItem.status === 'Menunggu' && (
                                              <button
                                                type="button"
                                                onClick={() => handleDeleteWO(wItem)}
                                                className="text-rose-400 hover:text-rose-300 inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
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

      {showEditModal && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 rounded-2xl shadow-2xl w-full max-w-4xl overflow-hidden border border-slate-800 my-8">
            <div className="flex justify-between items-center p-5 border-b border-slate-800 bg-slate-950">
              <h3 className="text-lg font-bold text-white flex items-center gap-2">
                <FileText className="h-5 w-5 text-sky-400" /> Edit Dokumen Work Order ({editingWO?.woNo})
              </h3>
              <button
                onClick={() => setShowEditModal(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 max-h-[65vh] overflow-y-auto">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold uppercase text-slate-400 mb-1">Produk / Model</label>
                  <input
                    type="text"
                    value={form.model_bracket}
                    onChange={(e) => setForm({ ...form, model_bracket: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-sky-500"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-bold uppercase text-slate-400 mb-1">Target Qty</label>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={form.qty}
                      onChange={(e) => {
                        const val = e.target.value;
                        setForm({ ...form, qty: val === '' ? '' : Number(val) });
                      }}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-sky-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold uppercase text-slate-400 mb-1">Status</label>
                    <select
                      value={form.status}
                      onChange={(e) => setForm({ ...form, status: e.target.value })}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-sky-500"
                    >
                      <option value="Menunggu">Menunggu</option>
                      <option value="Dalam Proses">Dalam Proses</option>
                      <option value="Selesai">Selesai</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase text-slate-400 mb-1">Name Man Power</label>
                  <input
                    type="text"
                    value={form.man_power}
                    onChange={(e) => setForm({ ...form, man_power: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-sky-500"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-bold uppercase text-slate-400 mb-1">Start Date</label>
                    <input
                      type="date"
                      value={form.start_date}
                      onChange={(e) => setForm({ ...form, start_date: e.target.value })}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-sky-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold uppercase text-slate-400 mb-1">Finish Date</label>
                    <input
                      type="date"
                      value={form.finish_date}
                      onChange={(e) => setForm({ ...form, finish_date: e.target.value })}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-sky-500"
                    />
                  </div>
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-bold uppercase text-slate-400 mb-1">Jobdesc</label>
                  <textarea
                    value={form.jobdesc}
                    onChange={(e) => setForm({ ...form, jobdesc: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-sky-500"
                    rows="2"
                  />
                </div>
              </div>
            </div>

            <div className="p-5 border-t border-slate-800 bg-slate-950 flex justify-end gap-3">
              <button
                onClick={() => setShowEditModal(false)}
                className="px-4 py-2 border border-slate-700 text-slate-300 rounded-xl text-sm hover:bg-slate-800 cursor-pointer"
              >
                Batal
              </button>
              <button
                onClick={handleSaveEdit}
                disabled={saving}
                className="px-5 py-2 bg-sky-500 disabled:opacity-50 text-slate-950 font-bold rounded-xl text-sm hover:bg-sky-600 flex items-center gap-2 cursor-pointer"
              >
                <Save className="h-4 w-4" /> {saving ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}