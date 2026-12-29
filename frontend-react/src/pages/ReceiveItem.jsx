import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Search, Plus, ArrowLeft, Save, Trash2, Printer, MoreVertical, Edit2, Package,
  List, History, Calendar, ChevronRight, FileText, FileSpreadsheet
} from 'lucide-react';
import * as XLSX from 'xlsx';
import api, { getProducts } from '../services/api';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';
import { swalConfirm, swalSuccess, swalError, swalToast } from '../utils/swal';

const RI_STORAGE_KEY = 'aldigens_receive_items';
const PO_STORAGE_KEY = 'aldigens_purchase_orders_v2';
const RECEIVED_PO_CACHE_KEY = 'aldigens_received_po_numbers';

const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

const isValidDbId = (id) => {
  const num = Number(id);
  return Number.isInteger(num) && num > 0 && num < 2147483647;
};

const emptyItem = () => ({ product_id: null, part_number: '', description: '', qty: 1, unit: 'PCS' });

const getTodayLocalDate = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const extractCleanDate = (item) => {
  const raw = String(item?.date || item?.receive_date || item?.created_at || '');
  return raw.includes('T') ? raw.split('T')[0] : raw.slice(0, 10);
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

const getRiNumberText = (item) =>
  String(item?.receive_no || item?.ri_number || item?.document_number || item?.receiveNo || '').trim();

const isRiCompleted = (item) => {
  const st = String(item?.status || '').toUpperCase();
  return st.includes('COMPLETED') || st === 'DITERIMA PENUH';
};

const generateNextRiNumber = (riList = [], dateStr = '') => {
  const targetDate = String(dateStr || '').trim() || getTodayLocalDate();
  const matchDate = targetDate.match(/^(\d{4})-(\d{2})/);
  const now = new Date();
  const yy = matchDate ? matchDate[1].slice(-2) : String(now.getFullYear()).slice(-2);
  const mm = matchDate ? matchDate[2] : String(now.getMonth() + 1).padStart(2, '0');
  const prefix = `RI-${yy}${mm}`;
  const pattern = new RegExp(`^RI-${yy}${mm}(\\d{4,})$`, 'i');

  let maxSeq = 0;
  (Array.isArray(riList) ? riList : []).forEach((ri) => {
    const candidates = [
      ri?.receiveNo,
      ri?.receive_no,
      ri?.receive_number,
      ri?.ri_number,
      ri?.document_number,
      ri?.number,
    ];
    candidates.forEach((rawNo) => {
      const m = String(rawNo || '').trim().match(pattern);
      if (!m) return;
      const seq = parseInt(m[1], 10);
      if (Number.isFinite(seq) && seq > maxSeq) {
        maxSeq = seq;
      }
    });
  });

  return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
};

const getRiNumericOrder = (item) => {
  const raw = getRiNumberText(item);
  const m = raw.match(/^RI-(\d{8,})$/i);
  return m ? Number(m[1]) : 0;
};

const parseVendorAndPo = (item) => {
  const notesStr = String(item?.notes || '');
  let vendor = item?.vendor_name || item?.supplier_name || '';
  let poRef = item?.po_ref || item?.po_reference || '';

  if (!vendor && notesStr.includes('Vendor:')) {
    vendor = notesStr.split('Vendor:')[1]?.split('|')[0]?.trim() || '';
  }
  if (!poRef && notesStr.includes('PO Ref:')) {
    poRef = notesStr.split('PO Ref:')[1]?.split('|')[0]?.trim() || '';
  }

  const cleanNotes = notesStr
    .replace(/^PO Ref:\s*[^|]*\|\s*Vendor:\s*[^|]*(\|\s*)?/i, '')
    .trim();

  return {
    vendor: vendor === '-' ? '' : vendor,
    poRef: poRef === '-' ? '' : poRef,
    cleanNotes,
  };
};

const sortReceiveItemsLatest = (list = []) => {
  return [...list].sort((a, b) => {
    const ymA = extractYearMonth(extractCleanDate(a))?.key || '';
    const ymB = extractYearMonth(extractCleanDate(b))?.key || '';
    if (ymB !== ymA) return ymB.localeCompare(ymA);

    const numA = getRiNumericOrder(a);
    const numB = getRiNumericOrder(b);
    if (numA && numB && numB !== numA) return numB - numA;

    const dateA = extractCleanDate(a);
    const dateB = extractCleanDate(b);
    if (dateA !== dateB) return dateB.localeCompare(dateA);

    if (numB !== numA) return numB - numA;

    const idA = Number(a?.id) || 0;
    const idB = Number(b?.id) || 0;
    return idB - idA;
  });
};

const readLocalReceiveItems = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(RI_STORAGE_KEY) || '[]');
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
};

function exportRiExcelFile({
  fileName,
  recapSheetName,
  detailSheetName,
  itemSheetName,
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
    { wch: 18 },
    { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(wb, wsRecap, recapSheetName);

  const detailRows = monthRecords
    .flatMap((rec) =>
      (rec.items || []).map((item) => {
        const receiveNo = getRiNumberText(item) || '-';
        const { vendor, poRef, cleanNotes } = parseVendorAndPo(item);
        const statusLabel = isRiCompleted(item) ? 'Completed' : (item.status || 'Pending');
        return {
          'Periode Bulan': rec.label,
          Tanggal: extractCleanDate(item) || '-',
          'No. RI': receiveNo,
          Vendor: vendor || '-',
          'Ref. PO': poRef || '-',
          'Delivery Order': item.delivery_order || '-',
          'No. SPK': item.spk_supplier || '-',
          'Jumlah Item': Array.isArray(item.items) ? item.items.length : 0,
          Status: statusLabel,
          Catatan: cleanNotes || '-',
        };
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
      { wch: 26 },
      { wch: 18 },
      { wch: 20 },
      { wch: 20 },
      { wch: 13 },
      { wch: 14 },
      { wch: 34 },
    ]
    : [{ wch: 48 }];
  XLSX.utils.book_append_sheet(wb, wsDetail, detailSheetName);

  const itemRows = monthRecords
    .flatMap((rec) =>
      (rec.items || []).flatMap((item) => {
        const receiveNo = getRiNumberText(item) || '-';
        const { vendor, poRef } = parseVendorAndPo(item);
        const statusLabel = isRiCompleted(item) ? 'Completed' : (item.status || 'Pending');
        const lineItems = Array.isArray(item.items) ? item.items : [];
        return lineItems.map((it) => {
          const qty = Number(it.qty ?? it.quantity ?? 0);
          return {
            'Periode Bulan': rec.label,
            Tanggal: extractCleanDate(item) || '-',
            'No. RI': receiveNo,
            Vendor: vendor || '-',
            'Ref. PO': poRef || '-',
            'Part Number': it.part_number && it.part_number !== '-' ? it.part_number : '-',
            'Deskripsi Barang': it.description && it.description !== '-' ? it.description : '-',
            Qty: qty,
            Satuan: it.unit || 'PCS',
            'Status RI': statusLabel,
          };
        });
      })
    )
    .map((row, idx) => ({ No: idx + 1, ...row }));

  const wsItems = XLSX.utils.json_to_sheet(
    itemRows.length > 0 ? itemRows : [{ Info: emptyText }]
  );
  wsItems['!cols'] = itemRows.length > 0
    ? [
      { wch: 6 },
      { wch: 18 },
      { wch: 14 },
      { wch: 18 },
      { wch: 26 },
      { wch: 18 },
      { wch: 20 },
      { wch: 34 },
      { wch: 10 },
      { wch: 10 },
      { wch: 14 },
    ]
    : [{ wch: 48 }];
  XLSX.utils.book_append_sheet(wb, wsItems, itemSheetName);

  XLSX.writeFile(wb, fileName);
}

const createEmptyForm = (riList = [], targetDate = '') => {
  const date = String(targetDate || '').trim() || getTodayLocalDate();
  return {
    receiveNo: generateNextRiNumber(riList, date),
    date,
    vendorName: '',
    poRef: '',
    deliveryOrder: '',
    spkSupplier: '',
    status: 'Completed',
    notes: '',
    items: [emptyItem()],
  };
};

const syncReceivedPoStatus = (poRefNumber) => {
  const cleanRef = String(poRefNumber || '').trim();
  if (!cleanRef || cleanRef === '-') return;

  try {
    const existingSet = new Set(
      JSON.parse(localStorage.getItem(RECEIVED_PO_CACHE_KEY) || '[]').map((v) => String(v).trim().toLowerCase())
    );
    existingSet.add(cleanRef.toLowerCase());
    localStorage.setItem(RECEIVED_PO_CACHE_KEY, JSON.stringify(Array.from(existingSet)));

    const savedPOs = JSON.parse(localStorage.getItem(PO_STORAGE_KEY) || '[]');
    if (Array.isArray(savedPOs) && savedPOs.length > 0) {
      const updatedPOs = savedPOs.map((po) => {
        const poNum = String(po.po_number || po.customer_po_number || '').trim().toLowerCase();
        if (poNum && poNum === cleanRef.toLowerCase()) {
          return { ...po, status: 'Received (RI)' };
        }
        return po;
      });
      localStorage.setItem(PO_STORAGE_KEY, JSON.stringify(updatedPOs));
    }
  } catch {
    // abaikan error localStorage
  }
};

export default function ReceiveItem() {
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  const [searchTerm, setSearchTerm] = useState('');
  const [viewMode, setViewMode] = useState('list');
  const [activeTab, setActiveTab] = useState('list'); // 'list' | 'history'
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [selectedHistoryYear, setSelectedHistoryYear] = useState(currentYear);
  const [expandedHistoryMonthKey, setExpandedHistoryMonthKey] = useState(null);

  const [activeMenuId, setActiveMenuId] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [riNoManuallyEdited, setRiNoManuallyEdited] = useState(false);
  const [saving, setSaving] = useState(false);

  const [products, setProducts] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('aldigens_products_cache') || localStorage.getItem('aldigens_products') || '[]');
    } catch {
      return [];
    }
  });

  const [receiveItems, setReceiveItems] = useState(() => sortReceiveItemsLatest(readLocalReceiveItems()));
  const [loading, setLoading] = useState(false);

  const [formData, setFormData] = useState(() => createEmptyForm(receiveItems));

  const fetchProductsList = useCallback(async () => {
    try {
      const res = await getProducts('').catch(() => api.get('/products', { timeout: 8000 }).catch(() => null));
      const rows = res?.data?.data?.data ?? res?.data?.data ?? res?.data ?? [];
      if (Array.isArray(rows) && rows.length > 0) {
        setProducts(rows);
        try {
          localStorage.setItem('aldigens_products_cache', JSON.stringify(rows));
        } catch {
          // abaikan kuota penuh
        }
      }
    } catch {
      // abaikan jika gagal
    }
  }, []);

  const fetchReceiveItems = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const response = await api.get('/receive-items', { timeout: 8000 }).catch(() => null);
      const apiData = response?.data?.data?.data ?? response?.data?.data ?? response?.data;
      const localData = readLocalReceiveItems();

      if (Array.isArray(apiData)) {
        const mergedMap = new Map();
        localData.forEach((it) => {
          const key = (getRiNumberText(it) || String(it?.id ?? '')).toLowerCase();
          mergedMap.set(key, it);
        });
        apiData.forEach((it) => {
          const key = (getRiNumberText(it) || String(it?.id ?? '')).toLowerCase();
          const existingLocal = mergedMap.get(key) || {};
          mergedMap.set(key, { ...existingLocal, ...it });
        });
        const merged = sortReceiveItemsLatest(Array.from(mergedMap.values()));
        setReceiveItems(merged);
        try {
          localStorage.setItem(RI_STORAGE_KEY, JSON.stringify(merged));
        } catch {
          // abaikan kuota penuh
        }
      } else {
        setReceiveItems(sortReceiveItemsLatest(localData));
      }
    } catch {
      setReceiveItems(sortReceiveItemsLatest(readLocalReceiveItems()));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchReceiveItems(receiveItems.length > 0);
    fetchProductsList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sinkronkan nomor RI berurutan otomatis saat tambah baru
  useEffect(() => {
    if (viewMode !== 'form' || editingId || riNoManuallyEdited) return;
    const nextNo = generateNextRiNumber(receiveItems, formData.date);
    setFormData((prev) => (prev.receiveNo === nextNo ? prev : { ...prev, receiveNo: nextNo }));
  }, [viewMode, editingId, riNoManuallyEdited, receiveItems, formData.date]);

  const availableMonthOptions = useMemo(() => {
    const set = new Set();
    receiveItems.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) set.add(ym.key);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [receiveItems]);

  const filteredReceiveItems = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return receiveItems.filter((item) => {
      if (monthFilter !== 'ALL') {
        const ym = extractYearMonth(extractCleanDate(item));
        if (ym?.key !== monthFilter) return false;
      }
      if (!term) return true;
      const receiveNo = getRiNumberText(item);
      const { vendor, poRef } = parseVendorAndPo(item);
      return (
        receiveNo.toLowerCase().includes(term) ||
        vendor.toLowerCase().includes(term) ||
        poRef.toLowerCase().includes(term)
      );
    });
  }, [receiveItems, searchTerm, monthFilter]);

  const pagination = usePagination(filteredReceiveItems, 10);

  // Rekap History Per Bulan (Januari s/d Bulan Berjalan)
  const availableYears = useMemo(() => {
    const years = new Set([currentYear]);
    receiveItems.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) years.add(ym.year);
    });
    return Array.from(years).sort((a, b) => b - a);
  }, [receiveItems, currentYear]);

  const monthlyHistoryRecords = useMemo(() => {
    const maxMonth = selectedHistoryYear === currentYear ? currentMonth : 12;
    const grouped = new Map();

    receiveItems.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (!ym || ym.year !== selectedHistoryYear) return;
      if (!grouped.has(ym.key)) grouped.set(ym.key, []);
      grouped.get(ym.key).push(item);
    });

    const records = [];
    for (let m = maxMonth; m >= 1; m -= 1) {
      const key = `${selectedHistoryYear}-${String(m).padStart(2, '0')}`;
      const list = sortReceiveItemsLatest(grouped.get(key) || []);
      const completedCount = list.filter(isRiCompleted).length;
      const totalItemsCount = list.reduce(
        (sum, it) => sum + (Array.isArray(it.items) ? it.items.length : 0),
        0
      );

      records.push({
        key,
        month: m,
        year: selectedHistoryYear,
        label: `${MONTHS_ID[m - 1]} ${selectedHistoryYear}`,
        isPastMonth: selectedHistoryYear < currentYear || m < currentMonth,
        items: list,
        totalRi: list.length,
        completedCount,
        partialCount: list.length - completedCount,
        totalItemsCount,
      });
    }
    return records;
  }, [receiveItems, selectedHistoryYear, currentYear, currentMonth]);

  const handleExportYearlyExcel = () => {
    try {
      const recapRows = monthlyHistoryRecords.map((rec) => ({
        'Periode Bulan': rec.label,
        'Status Periode': rec.isPastMonth ? 'Arsip Bulan Lalu' : 'Bulan Berjalan',
        'Total RI': rec.totalRi,
        Completed: rec.completedCount,
        'Partial / Pending': rec.partialCount,
        'Total Item Masuk': rec.totalItemsCount,
      }));

      const totalRi = monthlyHistoryRecords.reduce((sum, r) => sum + r.totalRi, 0);
      const totalCompleted = monthlyHistoryRecords.reduce((sum, r) => sum + r.completedCount, 0);
      const totalPartial = monthlyHistoryRecords.reduce((sum, r) => sum + r.partialCount, 0);
      const totalItemsCount = monthlyHistoryRecords.reduce((sum, r) => sum + r.totalItemsCount, 0);

      recapRows.push({
        'Periode Bulan': `TOTAL ${selectedHistoryYear}`,
        'Status Periode': '-',
        'Total RI': totalRi,
        Completed: totalCompleted,
        'Partial / Pending': totalPartial,
        'Total Item Masuk': totalItemsCount,
      });

      exportRiExcelFile({
        fileName: `Rekap_Receive_Item_${selectedHistoryYear}.xlsx`,
        recapSheetName: `Rekap ${selectedHistoryYear}`,
        detailSheetName: `Rincian RI ${selectedHistoryYear}`,
        itemSheetName: `Detail Item ${selectedHistoryYear}`,
        recapRows,
        monthRecords: monthlyHistoryRecords,
        emptyText: `Belum ada data Receive Item di tahun ${selectedHistoryYear}.`,
      });

      swalSuccess('Berhasil', `Rekap Excel tahun ${selectedHistoryYear} berhasil diunduh!`);
    } catch (err) {
      console.error('Gagal export Excel RI:', err);
      swalError('Gagal Export Excel', err.message || 'Terjadi kesalahan saat membuat file Excel.');
    }
  };

  const handleExportMonthExcel = (rec) => {
    if (!rec) return;
    try {
      const recapRows = [{
        'Periode Bulan': rec.label,
        'Status Periode': rec.isPastMonth ? 'Arsip Bulan Lalu' : 'Bulan Berjalan',
        'Total RI': rec.totalRi,
        Completed: rec.completedCount,
        'Partial / Pending': rec.partialCount,
        'Total Item Masuk': rec.totalItemsCount,
      }];

      const safeLabel = String(rec.label).replace(/\s+/g, '_');
      exportRiExcelFile({
        fileName: `Receive_Item_${safeLabel}.xlsx`,
        recapSheetName: 'Rekap',
        detailSheetName: 'Rincian RI',
        itemSheetName: 'Detail Item',
        recapRows,
        monthRecords: [rec],
        emptyText: `Belum ada data Receive Item pada bulan ${rec.label}.`,
      });

      swalSuccess('Berhasil', `Excel ${rec.label} berhasil diunduh!`);
    } catch (err) {
      console.error('Gagal export Excel RI bulanan:', err);
      swalError('Gagal Export Excel', err.message || 'Terjadi kesalahan saat membuat file Excel.');
    }
  };

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    if (name === 'receiveNo' && !editingId) {
      setRiNoManuallyEdited(true);
    }
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleItemChange = (index, field, value) => {
    setFormData((prev) => {
      const newItems = [...prev.items];
      const updated = { ...newItems[index], [field]: value };

      if (field === 'part_number') {
        const matched = products.find(
          (p) => String(p.part_number || '').trim().toLowerCase() === String(value || '').trim().toLowerCase()
        );
        if (matched) {
          updated.product_id = isValidDbId(matched.id) ? Number(matched.id) : null;
          updated.description = matched.description || matched.name || updated.description;
          updated.unit = matched.unit || updated.unit || 'PCS';
        } else {
          updated.product_id = null;
        }
      }

      newItems[index] = updated;
      return { ...prev, items: newItems };
    });
  };

  const handleAddItem = () => {
    setFormData((prev) => ({ ...prev, items: [...prev.items, emptyItem()] }));
  };

  const handleRemoveItem = (index) => {
    if (formData.items.length === 1) return;
    setFormData((prev) => ({ ...prev, items: prev.items.filter((_, i) => i !== index) }));
  };

  const handleOpenAddForm = () => {
    setEditingId(null);
    setRiNoManuallyEdited(false);
    setFormData(createEmptyForm(receiveItems));
    setViewMode('form');
    fetchReceiveItems(true);
  };

  const handleEdit = (item) => {
    setActiveMenuId(null);
    setEditingId(item.id);
    setRiNoManuallyEdited(true);
    const { vendor: parsedVendor, poRef: parsedPoRef, cleanNotes } = parseVendorAndPo(item);
    const cleanDate = extractCleanDate(item);

    const formattedItems =
      item.items && item.items.length > 0
        ? item.items.map((i) => ({
            product_id: isValidDbId(i.product_id) ? Number(i.product_id) : null,
            part_number: i.part_number === '-' ? '' : (i.part_number || ''),
            description: i.description === '-' ? '' : (i.description || ''),
            qty: i.qty ?? i.quantity ?? 1,
            unit: i.unit || 'PCS',
          }))
        : [emptyItem()];

    setFormData({
      receiveNo: getRiNumberText(item),
      date: cleanDate,
      vendorName: parsedVendor,
      poRef: parsedPoRef,
      deliveryOrder: item.delivery_order || '',
      spkSupplier: item.spk_supplier || '',
      status: String(item.status || '').toUpperCase().includes('PARTIAL') ? 'Partial' : 'Completed',
      notes: cleanNotes,
      items: formattedItems,
    });
    setViewMode('form');
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);

    const finalReceiveNo =
      String(formData.receiveNo || '').trim() ||
      generateNextRiNumber(receiveItems, formData.date);

    const formattedNotes = `PO Ref: ${formData.poRef || '-'} | Vendor: ${formData.vendorName || '-'}${
      formData.notes.trim() ? ` | ${formData.notes.trim()}` : ''
    }`;

    const normalizedItems = formData.items.map((it) => {
      const parsedQty = Number(it.qty);
      return {
        product_id: isValidDbId(it.product_id) ? Number(it.product_id) : null,
        part_number: String(it.part_number || '').trim(),
        description: String(it.description || '').trim(),
        qty: Number.isFinite(parsedQty) && parsedQty > 0 ? parsedQty : 1,
        unit: it.unit || 'PCS',
      };
    });

    const payload = {
      document_number: finalReceiveNo,
      receive_no: finalReceiveNo,
      ri_number: finalReceiveNo,
      receiveNo: finalReceiveNo,
      date: formData.date,
      receive_date: formData.date,
      vendor_name: formData.vendorName.trim(),
      supplier_name: formData.vendorName.trim(),
      vendorName: formData.vendorName.trim(),
      po_ref: formData.poRef.trim(),
      po_reference: formData.poRef.trim(),
      poRef: formData.poRef.trim(),
      delivery_order: formData.deliveryOrder.trim(),
      spk_supplier: formData.spkSupplier.trim(),
      status: formData.status,
      notes: formattedNotes,
      items: normalizedItems,
    };

    try {
      let savedRecord = { ...payload, id: editingId || Date.now() };
      const isEditing = editingId !== null && editingId !== undefined;

      if (isEditing && isValidDbId(editingId)) {
        const res = await api.put(`/receive-items/${editingId}`, payload, { timeout: 10000 });
        savedRecord = res?.data?.data || { ...savedRecord, ...(res?.data?.id ? res.data : {}) };
        const savedNo = getRiNumberText(savedRecord) || finalReceiveNo;
        swalSuccess('Berhasil', `Data Penerimaan Barang ${savedNo} berhasil diperbarui!`);
      } else if (isEditing && !isValidDbId(editingId)) {
        swalToast('Data lokal diperbarui. Pastikan data tersinkron ke server.', 'warning');
      } else {
        const res = await api.post('/receive-items', payload, { timeout: 10000 });
        savedRecord = res?.data?.data || { ...savedRecord, ...(res?.data?.id ? res.data : {}) };
        const savedNo = getRiNumberText(savedRecord) || finalReceiveNo;
        swalSuccess('Berhasil', `Data Penerimaan Barang ${savedNo} berhasil disimpan & stok masuk ke Inventory!`);
      }

      const existingRIs = readLocalReceiveItems();
      const updatedLocal = sortReceiveItemsLatest(
        isEditing
          ? existingRIs.map((i) =>
              String(i.id) === String(editingId) ||
              (getRiNumberText(i) && getRiNumberText(i).toLowerCase() === finalReceiveNo.toLowerCase())
                ? { ...i, ...savedRecord }
                : i
            )
          : [savedRecord, ...existingRIs]
      );

      try {
        localStorage.setItem(RI_STORAGE_KEY, JSON.stringify(updatedLocal));
      } catch {
        // abaikan kuota penuh
      }
      setReceiveItems(updatedLocal);

      if (formData.poRef) {
        syncReceivedPoStatus(formData.poRef);
      }

      setEditingId(null);
      setViewMode('list');
    } catch (err) {
      const msg =
        err?.response?.data?.message ||
        (err?.response?.data?.errors ? Object.values(err.response.data.errors).flat().join(', ') : null) ||
        'Gagal menyimpan data penerimaan barang ke server.';
      swalError('Gagal Menyimpan', msg);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    setActiveMenuId(null);
    const ok = await swalConfirm(
      'Hapus Data Penerimaan?',
      'Data penerimaan barang ini akan dihapus dan stok barang terkait akan disesuaikan kembali.'
    );
    if (!ok) return;

    try {
      if (isValidDbId(id)) {
        await api.delete(`/receive-items/${id}`, { timeout: 8000 });
      }

      const existingRIs = readLocalReceiveItems();
      const updatedRIs = sortReceiveItemsLatest(
        existingRIs.filter(
          (item) => String(item.id) !== String(id) && item.receive_no !== id && item.ri_number !== id
        )
      );
      try {
        localStorage.setItem(RI_STORAGE_KEY, JSON.stringify(updatedRIs));
      } catch {
        // abaikan kuota penuh
      }
      setReceiveItems(updatedRIs);
      swalSuccess('Terhapus', 'Data penerimaan barang berhasil dihapus.');
    } catch (err) {
      swalError('Gagal Menghapus', err?.response?.data?.message || 'Gagal menghapus data penerimaan barang.');
    }
  };

  const handlePrint = (item) => {
    setActiveMenuId(null);
    const receiveNo = getRiNumberText(item) || '-';
    const { vendor: rawVendor, poRef: rawPoRef, cleanNotes } = parseVendorAndPo(item);
    const vendor = rawVendor || '-';
    const poRef = rawPoRef || '-';
    const cleanDate = extractCleanDate(item);

    const itemsRows = (item.items || [])
      .map(
        (it, idx) => `
      <tr>
        <td align="center">${idx + 1}</td>
        <td>${it.part_number || '-'}</td>
        <td>${it.description || '-'}</td>
        <td align="center">${it.qty || it.quantity || 0}</td>
        <td align="center">${it.unit || 'PCS'}</td>
      </tr>
    `
      )
      .join('');

    const htmlContent = `<!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8" />
        <title>Penerimaan Barang - ${receiveNo}</title>
        <style>
          body{font-family:Arial,sans-serif;font-size:12px;padding:20px;color:#111}
          table{width:100%;border-collapse:collapse;margin-top:15px}
          th,td{padding:8px;border:1px solid #000}
          th{background-color:#f4f4f4}
          .no-border td{border:none;padding:4px}
          .no-border{margin-bottom:20px}
        </style>
      </head>
      <body>
        <h2 style="margin-bottom:2px;">PT. ALDIGENS PUTERA PERSADA</h2>
        <h3 style="margin-top:0;">BUKTI PENERIMAAN BARANG (RECEIVE ITEM)</h3>
        <table class="no-border">
          <tr><td style="width:150px"><strong>No. Penerimaan</strong></td><td>: ${receiveNo}</td></tr>
          <tr><td><strong>Tanggal</strong></td><td>: ${cleanDate}</td></tr>
          <tr><td><strong>Vendor</strong></td><td>: ${vendor}</td></tr>
          <tr><td><strong>Ref. PO</strong></td><td>: ${poRef}</td></tr>
          <tr><td><strong>Delivery Order (DO)</strong></td><td>: ${item.delivery_order || '-'}</td></tr>
          <tr><td><strong>No. SPK</strong></td><td>: ${item.spk_supplier || '-'}</td></tr>
          <tr><td><strong>Catatan</strong></td><td>: ${cleanNotes || item.notes || '-'}</td></tr>
        </table>
        ${
          itemsRows
            ? `<table>
                <thead><tr><th>No</th><th>Part Number</th><th>Deskripsi Barang</th><th>Qty</th><th>Satuan</th></tr></thead>
                <tbody>${itemsRows}</tbody>
              </table>`
            : '<p><i>Tidak ada detail barang</i></p>'
        }
        <br/><br/>
        <table style="border:none; text-align:center; margin-top:30px;">
          <tr>
            <td style="border:none; width:50%;">Diterima Oleh,<br/><br/><br/><br/>( Bagian Gudang )</td>
            <td style="border:none; width:50%;">Diserahkan Oleh,<br/><br/><br/><br/>( Pengirim / Vendor )</td>
          </tr>
        </table>
      </body>
      </html>`;

    const oldFrame = document.getElementById('print-ri-frame');
    if (oldFrame) oldFrame.remove();

    const iframe = document.createElement('iframe');
    iframe.id = 'print-ri-frame';
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.visibility = 'hidden';
    document.body.appendChild(iframe);

    const frameWin = iframe.contentWindow;
    const doc = frameWin?.document || iframe.contentDocument;

    if (!doc) {
      swalError('Gagal Cetak', 'Browser tidak mendukung cetak otomatis di perangkat ini.');
      iframe.remove();
      return;
    }

    doc.open();
    doc.write(htmlContent);
    doc.close();

    setTimeout(() => {
      try {
        frameWin.focus();
        frameWin.print();
      } catch {
        swalError('Gagal Cetak', 'Browser tidak mendukung cetak otomatis di perangkat ini.');
      }
    }, 250);
  };

  if (viewMode === 'form') {
    return (
      <div className="p-6">
        <div className="bg-white dark:bg-slate-900 rounded-xl shadow-sm border border-slate-200 dark:border-slate-800 p-6">
          <div className="flex items-center gap-3 mb-6 pb-4 border-b border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className="p-2 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
            >
              <ArrowLeft className="h-5 w-5 text-slate-500" />
            </button>
            <h2 className="text-xl font-semibold dark:text-white">
              {editingId ? 'Edit Terima Barang' : 'Form Terima Barang Baru'}
            </h2>
          </div>
          <form onSubmit={handleSave} className="space-y-6">
            <datalist id="ri-product-list">
              {products.map((p) => (
                <option key={p.id || p.part_number} value={p.part_number}>
                  {p.description || p.name || ''}
                </option>
              ))}
            </datalist>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <label className="block text-sm font-medium dark:text-slate-300 mb-1">No. Penerimaan (RI)</label>
                <input
                  required
                  type="text"
                  name="receiveNo"
                  placeholder="Contoh: RI-26120001"
                  value={formData.receiveNo}
                  onChange={handleInputChange}
                  disabled={!!editingId}
                  className={`w-full px-4 py-2 border border-slate-200 dark:border-slate-700 rounded-lg dark:text-white font-mono font-bold outline-none focus:ring-2 focus:ring-blue-500 ${
                    editingId ? 'bg-slate-100 dark:bg-slate-800 cursor-not-allowed' : 'bg-slate-50 dark:bg-slate-950'
                  }`}
                />
              </div>
              <div>
                <label className="block text-sm font-medium dark:text-slate-300 mb-1">Tanggal</label>
                <input
                  required
                  type="date"
                  name="date"
                  value={formData.date}
                  onChange={handleInputChange}
                  className="w-full px-4 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg dark:text-white outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-sm font-medium dark:text-slate-300 mb-1">Vendor</label>
                <input
                  required
                  type="text"
                  name="vendorName"
                  value={formData.vendorName}
                  onChange={handleInputChange}
                  className="w-full px-4 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg dark:text-white outline-none focus:ring-2 focus:ring-blue-500"
                  placeholder="Nama Pemasok..."
                />
              </div>
              <div>
                <label className="block text-sm font-medium dark:text-slate-300 mb-1">Ref. PO</label>
                <input
                  type="text"
                  name="poRef"
                  value={formData.poRef}
                  onChange={handleInputChange}
                  className="w-full px-4 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg dark:text-white outline-none focus:ring-2 focus:ring-blue-500"
                  placeholder="Nomor PO..."
                />
              </div>
              <div>
                <label className="block text-sm font-medium dark:text-slate-300 mb-1">Delivery Order (DO) Supplier</label>
                <input
                  type="text"
                  name="deliveryOrder"
                  value={formData.deliveryOrder}
                  onChange={handleInputChange}
                  className="w-full px-4 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg dark:text-white outline-none focus:ring-2 focus:ring-blue-500"
                  placeholder="Nomor DO / Surat Jalan..."
                />
              </div>
              <div>
                <label className="block text-sm font-medium dark:text-slate-300 mb-1">Ref. SPK Supplier</label>
                <input
                  type="text"
                  name="spkSupplier"
                  value={formData.spkSupplier}
                  onChange={handleInputChange}
                  className="w-full px-4 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg dark:text-white outline-none focus:ring-2 focus:ring-blue-500"
                  placeholder="Nomor SPK dari Pemasok..."
                />
              </div>
              <div>
                <label className="block text-sm font-medium dark:text-slate-300 mb-1">Status</label>
                <select
                  name="status"
                  value={formData.status}
                  onChange={handleInputChange}
                  className="w-full px-4 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg dark:text-white outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="Completed">Selesai Diterima (Completed)</option>
                  <option value="Partial">Diterima Sebagian (Partial)</option>
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-sm font-medium dark:text-slate-300 mb-1">Catatan</label>
                <textarea
                  name="notes"
                  value={formData.notes}
                  onChange={handleInputChange}
                  rows="2"
                  className="w-full px-4 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg dark:text-white outline-none focus:ring-2 focus:ring-blue-500"
                  placeholder="Catatan penerimaan..."
                ></textarea>
              </div>
            </div>

            <div className="border-t border-slate-200 dark:border-slate-800 pt-6">
              <div className="flex justify-between items-center mb-4">
                <h3 className="font-semibold dark:text-slate-300 flex items-center gap-2">
                  <Package className="h-4 w-4" /> Detail Barang Diterima
                </h3>
                <button
                  type="button"
                  onClick={handleAddItem}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs px-3 py-1.5 rounded-lg font-medium flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" /> Tambah Baris
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border border-slate-200 dark:border-slate-700">
                    <tr>
                      <th className="px-3 py-2 text-left w-1/4">Part Number</th>
                      <th className="px-3 py-2 text-left w-1/3">Deskripsi Barang</th>
                      <th className="px-3 py-2 text-center w-24">Qty</th>
                      <th className="px-3 py-2 text-left w-32">Satuan</th>
                      <th className="px-3 py-2 text-center w-16">Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {formData.items.map((item, idx) => (
                      <tr key={idx} className="border-b border-x border-slate-200 dark:border-slate-700">
                        <td className="px-2 py-2">
                          <input
                            type="text"
                            list="ri-product-list"
                            value={item.part_number}
                            onChange={(e) => handleItemChange(idx, 'part_number', e.target.value)}
                            placeholder="Part No..."
                            className="w-full px-2 py-1.5 bg-transparent border border-slate-300 dark:border-slate-600 rounded text-sm dark:text-white outline-none focus:ring-1 focus:ring-blue-500"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="text"
                            value={item.description}
                            onChange={(e) => handleItemChange(idx, 'description', e.target.value)}
                            placeholder="Deskripsi..."
                            className="w-full px-2 py-1.5 bg-transparent border border-slate-300 dark:border-slate-600 rounded text-sm dark:text-white outline-none focus:ring-1 focus:ring-blue-500"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min="0.01"
                            step="any"
                            value={item.qty}
                            onChange={(e) => handleItemChange(idx, 'qty', e.target.value)}
                            className="w-full px-2 py-1.5 bg-transparent border border-slate-300 dark:border-slate-600 rounded text-sm text-center dark:text-white outline-none focus:ring-1 focus:ring-blue-500"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <select
                            value={item.unit}
                            onChange={(e) => handleItemChange(idx, 'unit', e.target.value)}
                            className="w-full px-2 py-1.5 bg-transparent border border-slate-300 dark:border-slate-600 rounded text-sm dark:text-white outline-none focus:ring-1 focus:ring-blue-500 [&>option]:bg-slate-800"
                          >
                            <option value="PCS">PCS</option>
                            <option value="KG">KG</option>
                            <option value="SET">SET</option>
                            <option value="METER">METER</option>
                            <option value="LITER">LITER</option>
                            <option value="BOX">BOX</option>
                            <option value="UNIT">UNIT</option>
                          </select>
                        </td>
                        <td className="px-2 py-2 text-center">
                          <button
                            type="button"
                            onClick={() => handleRemoveItem(idx)}
                            disabled={formData.items.length === 1}
                            className="p-1 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 rounded disabled:opacity-50 cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className="px-5 py-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg font-medium cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white px-5 py-2 rounded-lg font-medium cursor-pointer"
              >
                <Save className="h-4 w-4" /> {saving ? 'Menyimpan...' : 'Simpan Data'}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6">
      <div className="bg-white dark:bg-slate-900 rounded-xl shadow-sm border border-slate-200 dark:border-slate-800">
        {/* Header Switcher Tab, Filter & Tombol Terima Barang */}
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('list')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 transition cursor-pointer ${
                activeTab === 'list'
                  ? 'bg-blue-600 text-white shadow'
                  : 'bg-slate-100 dark:bg-slate-950 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              <List className="h-4 w-4" />
              <span>Daftar Receive Item</span>
              <span className="px-2 py-0.5 text-xs rounded-full bg-black/20">{receiveItems.length}</span>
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
                  : 'bg-slate-100 dark:bg-slate-950 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              <History className="h-4 w-4" />
              <span>History Per Bulan</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {activeTab === 'list' && (
              <>
                <div className="flex items-center gap-2">
                  <Calendar className="h-4 w-4 text-slate-400" />
                  <select
                    value={monthFilter}
                    onChange={(e) => {
                      setMonthFilter(e.target.value);
                      pagination.setCurrentPage(1);
                    }}
                    className="px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-sm dark:text-slate-200 outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="ALL">Semua Bulan</option>
                    {availableMonthOptions.map((ymKey) => (
                      <option key={ymKey} value={ymKey}>
                        {formatMonthLabel(ymKey)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Cari No. RI / Vendor / Ref. PO..."
                    className="pl-9 pr-4 py-2 w-full sm:w-64 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-sm dark:text-white outline-none focus:ring-2 focus:ring-blue-500"
                    value={searchTerm}
                    onChange={(e) => {
                      setSearchTerm(e.target.value);
                      pagination.setCurrentPage(1);
                    }}
                  />
                </div>
              </>
            )}

            <button
              type="button"
              onClick={handleOpenAddForm}
              className="flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-medium cursor-pointer"
            >
              <Plus className="h-4 w-4" /> Terima Barang
            </button>
          </div>
        </div>

        {/* TAB 1: DAFTAR RECEIVE ITEM */}
        {activeTab === 'list' ? (
          <>
            <div className="overflow-x-auto min-h-[300px]">
              {loading ? (
                <div className="text-center py-12 text-slate-400">Memuat data penerimaan...</div>
              ) : (
                <table className="w-full text-left text-sm whitespace-nowrap">
                  <thead className="bg-slate-50 dark:bg-slate-950/50 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-6 py-3">Tanggal</th>
                      <th className="px-6 py-3">No. Penerimaan</th>
                      <th className="px-6 py-3">Vendor</th>
                      <th className="px-6 py-3">Ref. PO</th>
                      <th className="px-6 py-3">Delivery Order</th>
                      <th className="px-6 py-3">No. SPK</th>
                      <th className="px-6 py-3">Status</th>
                      <th className="px-6 py-3 text-center">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 dark:text-slate-300">
                    {pagination.paginatedItems.length === 0 ? (
                      <tr>
                        <td colSpan="8" className="text-center py-8 text-slate-400">
                          Belum ada data penerimaan barang. Silakan proses dari menu PO atau tambah manual.
                        </td>
                      </tr>
                    ) : (
                      pagination.paginatedItems.map((item, idx) => {
                        const receiveNo = getRiNumberText(item);
                        const { vendor, poRef } = parseVendorAndPo(item);
                        const cleanDate = extractCleanDate(item);
                        const deliveryOrder = item.delivery_order || '-';
                        const spkSupplier = item.spk_supplier || '-';
                        const keyId = item.id || idx;
                        const isCompleted = isRiCompleted(item);

                        return (
                          <tr key={keyId} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 relative">
                            <td className="px-6 py-3">{cleanDate}</td>
                            <td className="px-6 py-3 font-mono font-bold text-blue-600 dark:text-blue-400">{receiveNo}</td>
                            <td className="px-6 py-3 font-semibold">{vendor || '-'}</td>
                            <td className="px-6 py-3 text-slate-500">{poRef || '-'}</td>
                            <td className="px-6 py-3 text-slate-500">{deliveryOrder}</td>
                            <td className="px-6 py-3 text-slate-500">{spkSupplier}</td>
                            <td className="px-6 py-3">
                              <span
                                className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
                                  isCompleted
                                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                    : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                                }`}
                              >
                                {isCompleted ? 'Completed' : (item.status || 'Pending')}
                              </span>
                            </td>
                            <td className="px-6 py-3 text-center">
                              <button
                                onClick={() => setActiveMenuId(activeMenuId === keyId ? null : keyId)}
                                className="p-1 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md cursor-pointer"
                              >
                                <MoreVertical className="h-4 w-4" />
                              </button>
                              {activeMenuId === keyId && (
                                <div className="absolute right-12 top-8 w-36 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg py-1 z-20 text-left">
                                  <button
                                    onClick={() => handleEdit(item)}
                                    className="w-full px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                                  >
                                    <Edit2 className="h-3.5 w-3.5 text-blue-500" /> Edit / Lihat Detail
                                  </button>
                                  <button
                                    onClick={() => handlePrint(item)}
                                    className="w-full px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                                  >
                                    <Printer className="h-3.5 w-3.5 text-emerald-500" /> Cetak Bukti
                                  </button>
                                  <button
                                    onClick={() => handleDelete(keyId)}
                                    className="w-full px-4 py-2 text-xs flex items-center gap-2 hover:bg-red-50 dark:hover:bg-red-900/20 text-red-600 cursor-pointer"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" /> Hapus
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              )}
            </div>

            <Pagination
              currentPage={pagination.currentPage}
              totalItems={pagination.totalItems}
              pageSize={pagination.pageSize}
              onPageChange={pagination.setCurrentPage}
              onPageSizeChange={pagination.setPageSize}
            />
          </>
        ) : (
          /* TAB 2: HISTORY PER BULAN */
          <div className="p-5 space-y-4">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  Catatan History Receive Item Per Bulan
                </h2>
                <p className="text-xs text-slate-400">
                  Rekap penerimaan barang otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk langsung melihat rinciannya.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <span className="text-xs font-semibold text-slate-400 uppercase">Tahun:</span>
                <select
                  value={selectedHistoryYear}
                  onChange={(e) => {
                    setSelectedHistoryYear(Number(e.target.value));
                    setExpandedHistoryMonthKey(null);
                  }}
                  className="px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-white rounded-lg text-sm font-semibold cursor-pointer"
                >
                  {availableYears.map((yr) => (
                    <option key={yr} value={yr}>{yr}</option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={handleExportYearlyExcel}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-sm font-semibold transition cursor-pointer"
                  title={`Export rekap Excel tahun ${selectedHistoryYear}`}
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  <span>Export Excel</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
              <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800">
                <thead className="bg-slate-50 dark:bg-slate-950">
                  <tr>
                    <th className="px-6 py-3 text-left text-xs font-semibold text-slate-400 uppercase">Periode Bulan</th>
                    <th className="px-6 py-3 text-center text-xs font-semibold text-slate-400 uppercase">Total RI</th>
                    <th className="px-6 py-3 text-center text-xs font-semibold text-slate-400 uppercase">Completed</th>
                    <th className="px-6 py-3 text-center text-xs font-semibold text-slate-400 uppercase">Partial / Pending</th>
                    <th className="px-6 py-3 text-center text-xs font-semibold text-slate-400 uppercase">Total Item Masuk</th>
                    <th className="px-6 py-3 text-center text-xs font-semibold text-slate-400 uppercase">Catatan / Detail</th>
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
                              ? 'bg-indigo-50/70 dark:bg-indigo-950/40'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <td className="px-6 py-3.5 whitespace-nowrap text-sm font-semibold text-slate-900 dark:text-white">
                            <div className="flex items-center gap-2">
                              <Calendar className="h-4 w-4 text-indigo-400" />
                              <span>{rec.label}</span>
                              {rec.isPastMonth ? (
                                <span className="px-2 py-0.5 text-[10px] rounded bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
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
                            {rec.totalRi} RI
                          </td>
                          <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-emerald-400 font-semibold">
                            {rec.completedCount}
                          </td>
                          <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-amber-400 font-semibold">
                            {rec.partialCount}
                          </td>
                          <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-semibold text-slate-300">
                            {rec.totalItemsCount} Item
                          </td>
                          <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                disabled={rec.totalRi === 0}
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
                                      Rincian Penerimaan Barang — {rec.label}
                                    </h3>
                                    <p className="text-xs text-slate-400">
                                      Total {rec.totalRi} dokumen penerimaan ({rec.totalItemsCount} jenis barang)
                                    </p>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      disabled={rec.totalRi === 0}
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
                                  <p className="text-sm text-slate-400 py-4 text-center">
                                    Tidak ada catatan penerimaan barang pada bulan {rec.label}.
                                  </p>
                                ) : (
                                  <div className="overflow-x-auto">
                                    <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                                      <thead>
                                        <tr className="text-left text-xs uppercase text-slate-400">
                                          <th className="py-2 px-3">Tanggal</th>
                                          <th className="py-2 px-3">No. RI</th>
                                          <th className="py-2 px-3">Vendor</th>
                                          <th className="py-2 px-3">Ref. PO</th>
                                          <th className="py-2 px-3">DO / SPK</th>
                                          <th className="py-2 px-3 text-center">Status</th>
                                          <th className="py-2 px-3 text-center">Aksi</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                        {rec.items.map((ri, i) => {
                                          const receiveNo = getRiNumberText(ri);
                                          const { vendor, poRef } = parseVendorAndPo(ri);
                                          const completed = isRiCompleted(ri);

                                          return (
                                            <tr key={ri.id || i} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                              <td className="py-2 px-3 text-slate-400 whitespace-nowrap">{extractCleanDate(ri)}</td>
                                              <td className="py-2 px-3 font-mono font-bold text-blue-400 whitespace-nowrap">{receiveNo}</td>
                                              <td className="py-2 px-3 text-slate-200">{vendor || '-'}</td>
                                              <td className="py-2 px-3 text-slate-400">{poRef || '-'}</td>
                                              <td className="py-2 px-3 text-slate-400 text-xs">
                                                DO: {ri.delivery_order || '-'} | SPK: {ri.spk_supplier || '-'}
                                              </td>
                                              <td className="py-2 px-3 text-center whitespace-nowrap">
                                                <span
                                                  className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                                                    completed
                                                      ? 'bg-emerald-500/20 text-emerald-300'
                                                      : 'bg-amber-500/20 text-amber-300'
                                                  }`}
                                                >
                                                  {completed ? 'Completed' : (ri.status || 'Pending')}
                                                </span>
                                              </td>
                                              <td className="py-2 px-3 text-center whitespace-nowrap space-x-2">
                                                <button
                                                  type="button"
                                                  onClick={() => handlePrint(ri)}
                                                  className="text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                                >
                                                  <Printer className="h-3.5 w-3.5" /> Cetak
                                                </button>
                                                <button
                                                  type="button"
                                                  onClick={() => handleEdit(ri)}
                                                  className="text-blue-400 hover:text-blue-300 inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                                >
                                                  <Edit2 className="h-3.5 w-3.5" /> Detail
                                                </button>
                                              </td>
                                            </tr>
                                          );
                                        })}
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
    </div>
  );
}