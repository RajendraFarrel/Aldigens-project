import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import {
  Search, Plus, ArrowLeft, Save, Edit3, Trash2,
  Printer, FileText, CheckCircle2, Clock, ShoppingCart,
  RefreshCw, Calendar, Eye, XCircle, List, History,
  ChevronRight, ClipboardList,
} from 'lucide-react';
import Select from 'react-select';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';
import api, { getProducts } from '../services/api';
import logoPerusahaan from '../../LOGO ALDIGENS2.jpeg';
import { swalToast, swalError, swalConfirm } from '../utils/swal';

const PR_STORAGE_KEY = 'aldigens_purchase_requisitions';
const PR_QUEUE_KEY = 'aldigens_pr_draft_queue';
const PRODUCTS_CACHE_KEY = 'aldigens_products_cache';
const SUPPLIERS_CACHE_KEY = 'aldigens_suppliers_cache';
const PO_CACHE_KEY = 'aldigens_purchase_orders_v2';

const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

const isValidDbId = (id) => {
  const num = Number(id);
  return Number.isInteger(num) && num > 0 && num < 2147483647;
};

const generatePrNo = () =>
  'PR-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '-' + Math.floor(1000 + Math.random() * 9000);

const extractCleanDate = (item) => {
  const raw = String(item?.request_date || item?.date || item?.created_at || '');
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

const normalizeStatus = (raw) => {
  const val = String(raw || '').toUpperCase().trim();
  if (val === 'MENUNGGU' || val === 'WAITING APPROVAL') return 'WAITING APPROVAL';
  if (val === 'DISETUJUI' || val === 'APPROVED') return 'APPROVED';
  if (val === 'DITOLAK' || val === 'REJECTED') return 'REJECTED';
  if (val === 'DIPROSES KE PO' || val === 'COMPLETED') return 'COMPLETED';
  if (val === 'DRAFT') return 'DRAFT';
  return 'WAITING APPROVAL';
};

const STATUS_META = {
  DRAFT: {
    label: 'Draf (Draft)',
    badge: 'bg-slate-700/60 text-slate-200 border border-slate-600',
    icon: FileText,
  },
  'WAITING APPROVAL': {
    label: 'Menunggu Persetujuan',
    badge: 'bg-amber-500/15 text-amber-300 border border-amber-500/30',
    icon: Clock,
  },
  APPROVED: {
    label: 'Disetujui (Siap PO)',
    badge: 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30',
    icon: CheckCircle2,
  },
  REJECTED: {
    label: 'Ditolak',
    badge: 'bg-rose-500/15 text-rose-300 border border-rose-500/30',
    icon: XCircle,
  },
  COMPLETED: {
    label: 'Diproses ke PO',
    badge: 'bg-indigo-500/15 text-indigo-300 border border-indigo-500/30',
    icon: ShoppingCart,
  },
};

const PRINT_COMPANY = {
  name: 'PT. ALDIGENS PUTERA PERSADA',
  address: ['Ruko Bekasi Mas Blok C-25', 'Jl. Jend Ahmad Yani, Margajaya', 'Bekasi Selatan - 17141'],
};
const PRINT_SIGNER = { name: 'KHAFID YUSUF', title: 'Direktur' };

const pEsc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const readJsonCache = (key) => {
  try {
    const cached = localStorage.getItem(key);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // abaikan error parse cache
  }
  return [];
};

const normalizePrRecord = (r = {}) => {
  const rawItems = Array.isArray(r.items) ? r.items : [];
  const mappedItems = rawItems.map((it, idx) => {
    const prod = it.product || {};
    const code = prod.part_number || prod.product_code || it.part_number || '';
    const name = prod.name || prod.description || it.product_name || it.name || '';
    const fallbackLabel = it.partNumber || (code && name ? `${code} — ${name}` : code || name);

    return {
      id: it.id ?? Date.now() + idx,
      productId: it.product_id ?? it.productId ?? prod.id ?? null,
      part_number: code,
      product_name: name,
      partNumber: fallbackLabel,
      quantity: Number(it.quantity ?? it.qty ?? 1),
      unit: it.unit || prod.unit || 'PCS',
      notes: it.notes || '',
    };
  });

  const supplierObj = r.supplier || {};
  const supplierName =
    supplierObj.supplier_name ||
    supplierObj.name ||
    r.supplier_name ||
    '';

  const requesterObj = r.requester || {};
  const requesterName =
    requesterObj.name ||
    r.requester_name ||
    (typeof r.requester === 'string' ? r.requester : '') ||
    'Administrator';

  return {
    ...r,
    id: r.id ?? `pr-${Date.now()}`,
    prNo: r.document_number ?? r.prNo ?? '-',
    date: extractCleanDate(r) || new Date().toISOString().split('T')[0],
    supplierId: r.supplier_id ?? r.supplierId ?? supplierObj.id ?? '',
    supplierName,
    department: r.request_type ?? r.department ?? 'Inventory & Gudang',
    requester: requesterName,
    remarks: r.notes ?? r.remarks ?? '',
    status: normalizeStatus(r.status),
    items: mappedItems,
  };
};

function buildPurchaseRequestHtml(item, { logoUrl = '' } = {}) {
  const rows = Array.isArray(item.items) ? item.items : [];
  const stMeta = STATUS_META[item.status] || STATUS_META['WAITING APPROVAL'];

  const logoTag = logoUrl
    ? `<img class="logo" src="${pEsc(logoUrl)}" alt="PT. Aldigens Putera Persada" onerror="this.style.display='none'" />`
    : '';

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Purchase Requisition ${pEsc(item.prNo)}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm 15mm; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #fff; }
    body {
      font-family: Arial, Helvetica, sans-serif;
      font-size: 11px;
      color: #000;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #000; padding-bottom: 10px; }
    .logo { width: 58mm; height: auto; display: block; margin-bottom: 4px; }
    .co-name { font-weight: 700; font-size: 12px; }
    .co-addr { line-height: 1.4; font-size: 10px; }
    .head-right { text-align: right; padding-top: 6mm; }
    .doc-title { font-size: 16px; font-weight: 700; text-decoration: underline; }
    .doc-no { font-size: 12px; font-weight: 700; margin-top: 3px; }
    .meta { margin-top: 12px; border: 1px solid #000; padding: 10px 12px; display: grid; grid-template-columns: 1fr 1fr; gap: 6px 20px; }
    .meta div { font-size: 11px; }
    table { width: 100%; border-collapse: collapse; margin-top: 14px; }
    th, td { border: 1px solid #000; padding: 6px 8px; font-size: 10.5px; }
    th { background: #f3f4f6; text-align: left; }
    .c { text-align: center; }
    .sign-wrap { display: flex; justify-content: space-between; margin-top: 32px; text-align: center; page-break-inside: avoid; }
    .sign-col { width: 45%; }
    .space { height: 20mm; }
    .line { border-top: 1px dashed #000; width: 52mm; margin: 2px auto; }
  </style>
</head>
<body>
  <div class="head">
    <div>
      ${logoTag}
      <div class="co-name">${pEsc(PRINT_COMPANY.name)}</div>
      <div class="co-addr">${PRINT_COMPANY.address.map(pEsc).join('<br/>')}</div>
    </div>
    <div class="head-right">
      <div class="doc-title">PURCHASE REQUISITION (PR)</div>
      <div class="doc-no">No. ${pEsc(item.prNo)}</div>
    </div>
  </div>

  <div class="meta">
    <div><strong>Tanggal Permintaan:</strong> ${pEsc(item.date)}</div>
    <div><strong>Status Dokumen:</strong> ${pEsc(stMeta.label)}</div>
    <div><strong>Departemen / Jenis:</strong> ${pEsc(item.department)}</div>
    <div><strong>Pemohon (Requester):</strong> ${pEsc(item.requester)}</div>
    <div><strong>Rekomendasi Supplier:</strong> ${pEsc(item.supplierName || '-')}</div>
    <div><strong>Keterangan:</strong> ${pEsc(item.remarks || '-')}</div>
  </div>

  <table>
    <thead>
      <tr>
        <th class="c" style="width: 36px;">No</th>
        <th style="width: 135px;">Part Number</th>
        <th>Nama / Deskripsi Barang</th>
        <th class="c" style="width: 75px;">Qty</th>
        <th class="c" style="width: 70px;">Satuan</th>
        <th style="width: 150px;">Catatan Item</th>
      </tr>
    </thead>
    <tbody>
      ${rows
        .map((r, idx) => {
          const [splitCode, ...splitName] = String(r.partNumber || '').split(' — ');
          const code = r.part_number || splitCode || '-';
          const desc = r.product_name || splitName.join(' — ') || r.partNumber || '-';
          return `<tr>
            <td class="c">${idx + 1}</td>
            <td>${pEsc(code)}</td>
            <td>${pEsc(desc)}</td>
            <td class="c">${pEsc(r.quantity)}</td>
            <td class="c">${pEsc(r.unit)}</td>
            <td>${pEsc(r.notes || '-')}</td>
          </tr>`;
        })
        .join('')}
    </tbody>
  </table>

  <div class="sign-wrap">
    <div class="sign-col">
      <div>Pemohon (Requester),</div>
      <div class="space"></div>
      <div class="line"></div>
      <div>${pEsc(item.requester)}</div>
    </div>
    <div class="sign-col">
      <div>Disetujui Oleh,</div>
      <div class="space"></div>
      <div><strong>${pEsc(PRINT_SIGNER.name)}</strong></div>
      <div class="line"></div>
      <div>${pEsc(PRINT_SIGNER.title)}</div>
    </div>
  </div>
</body>
</html>`;
}

export default function PurchaseRequisition() {
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [inventoryItems, setInventoryItems] = useState(() => readJsonCache(PRODUCTS_CACHE_KEY));
  const [suppliers, setSuppliers] = useState(() => readJsonCache(SUPPLIERS_CACHE_KEY));

  const [viewMode, setViewMode] = useState('list');
  const [editingId, setEditingId] = useState(null);
  const [selectedPR, setSelectedPR] = useState(null);
  const [hasQueuedDraft, setHasQueuedDraft] = useState(false);
  const rowSeq = useRef(1);

  // Tab & Filter Bulan
  const [activeTab, setActiveTab] = useState('list');
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [selectedHistoryYear, setSelectedHistoryYear] = useState(currentYear);
  const [expandedHistoryMonthKey, setExpandedHistoryMonthKey] = useState(null);

  const [prList, setPrList] = useState(() => readJsonCache(PR_STORAGE_KEY).map(normalizePrRecord));

  const [formData, setFormData] = useState({
    prNo: generatePrNo(),
    date: new Date().toISOString().split('T')[0],
    supplierId: '',
    department: 'Inventory & Gudang',
    requester: 'Administrator',
    remarks: '',
    status: 'WAITING APPROVAL',
    items: [{ id: Date.now(), productId: null, partNumber: '', quantity: 1, unit: 'PCS', notes: '' }],
  });

  const loadAllData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [prRes, prodRes, supRes] = await Promise.allSettled([
        api.get('/purchase-requests', { timeout: 8000 }),
        getProducts(''),
        api.get('/suppliers', { timeout: 8000 }),
      ]);

      if (prRes.status === 'fulfilled') {
        const raw = prRes.value?.data?.data || prRes.value?.data || [];
        const normalized = Array.isArray(raw) ? raw.map(normalizePrRecord) : [];
        setPrList(normalized);
        localStorage.setItem(PR_STORAGE_KEY, JSON.stringify(normalized));
      }

      if (prodRes.status === 'fulfilled') {
        const rows = prodRes.value?.data?.data || prodRes.value?.data || [];
        if (Array.isArray(rows) && rows.length > 0) {
          setInventoryItems(rows);
          try {
            localStorage.setItem(PRODUCTS_CACHE_KEY, JSON.stringify(rows));
          } catch {
            // abaikan kuota penuh
          }
        }
      }

      if (supRes.status === 'fulfilled') {
        const rawSup = supRes.value?.data?.data || supRes.value?.data || [];
        if (Array.isArray(rawSup)) {
          setSuppliers(rawSup);
          localStorage.setItem(SUPPLIERS_CACHE_KEY, JSON.stringify(rawSup));
        }
      }
    } catch (err) {
      console.error('Gagal memuat data Purchase Request:', err.response?.data || err.message);
    } finally {
      setLoading(false);
      setLoadingProducts(false);
    }
  }, []);

  useEffect(() => {
    if (inventoryItems.length === 0) setLoadingProducts(true);
    loadAllData(true);
  }, [loadAllData, inventoryItems.length]);

  const productOptions = useMemo(() => {
    const seen = new Set();
    return inventoryItems
      .filter((inv) => {
        const key = inv.id || inv.part_number || inv.product_code;
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map((inv) => {
        const code = inv.part_number || inv.product_code || inv.barcode || `ITEM-${inv.id}`;
        const name = inv.name || inv.description || '';
        return {
          value: inv.id,
          code,
          name,
          unit: inv.unit || 'PCS',
          label: name ? `${code} — ${name}` : code,
          raw: inv,
        };
      });
  }, [inventoryItems]);

  // Baca draf antrean dari Inventory / Smart Repeat Order (jangan dihapus sebelum disimpan/dibatalkan)
  useEffect(() => {
    const rawQueue = localStorage.getItem(PR_QUEUE_KEY);
    if (!rawQueue) return;

    try {
      const parsed = JSON.parse(rawQueue);
      if (parsed?.items?.length) {
        const mappedItems = parsed.items.map((it, idx) => {
          const code = String(it.part_number || '').trim();
          const name = String(it.name || '').trim();
          const matchedProd = inventoryItems.find(
            (p) =>
              (it.productId && String(p.id) === String(it.productId)) ||
              (code && String(p.part_number || p.product_code || '').toLowerCase() === code.toLowerCase())
          );

          const resolvedId = it.productId || matchedProd?.id || null;
          const resolvedCode = code || matchedProd?.part_number || '';
          const resolvedName = name || matchedProd?.name || '';

          return {
            id: Date.now() + idx,
            productId: resolvedId,
            partNumber: resolvedName ? `${resolvedCode} — ${resolvedName}` : resolvedCode,
            quantity: Number(it.quantity || 1),
            unit: it.unit || matchedProd?.unit || 'PCS',
            notes: it.notes || '',
          };
        });

        setHasQueuedDraft(true);
        setEditingId(null);
        setFormData({
          prNo: generatePrNo(),
          date: new Date().toISOString().split('T')[0],
          supplierId: parsed.supplierId || '',
          department: parsed.department || 'Inventory & Gudang',
          requester: 'Administrator Gudang',
          remarks: parsed.remarks || '',
          status: 'WAITING APPROVAL',
          items: mappedItems,
        });
        setViewMode('form');
      } else {
        localStorage.removeItem(PR_QUEUE_KEY);
      }
    } catch {
      localStorage.removeItem(PR_QUEUE_KEY);
    }
  }, [inventoryItems]);

  const availableMonthOptions = useMemo(() => {
    const set = new Set();
    prList.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) set.add(ym.key);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [prList]);

  const filteredPRs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return prList.filter((item) => {
      if (monthFilter !== 'ALL') {
        const ym = extractYearMonth(extractCleanDate(item));
        if (ym?.key !== monthFilter) return false;
      }
      if (!q) return true;
      return (
        String(item.prNo || '').toLowerCase().includes(q) ||
        String(item.department || '').toLowerCase().includes(q) ||
        String(item.requester || '').toLowerCase().includes(q) ||
        String(item.supplierName || '').toLowerCase().includes(q)
      );
    });
  }, [prList, searchTerm, monthFilter]);

  const pagination = usePagination(filteredPRs, 10);

  // Rekap History Per Bulan (Januari s/d Bulan Berjalan)
  const availableYears = useMemo(() => {
    const years = new Set([currentYear]);
    prList.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) years.add(ym.year);
    });
    return Array.from(years).sort((a, b) => b - a);
  }, [prList, currentYear]);

  const monthlyHistoryRecords = useMemo(() => {
    const maxMonth = selectedHistoryYear === currentYear ? currentMonth : 12;
    const grouped = new Map();

    prList.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (!ym || ym.year !== selectedHistoryYear) return;
      if (!grouped.has(ym.key)) grouped.set(ym.key, []);
      grouped.get(ym.key).push(item);
    });

    const records = [];
    for (let m = maxMonth; m >= 1; m -= 1) {
      const key = `${selectedHistoryYear}-${String(m).padStart(2, '0')}`;
      const list = grouped.get(key) || [];
      const totalItemsCount = list.reduce((sum, r) => sum + (Array.isArray(r.items) ? r.items.length : 0), 0);
      const completedCount = list.filter((r) => r.status === 'COMPLETED' || r.status === 'APPROVED').length;

      records.push({
        key,
        month: m,
        year: selectedHistoryYear,
        label: `${MONTHS_ID[m - 1]} ${selectedHistoryYear}`,
        isPastMonth: selectedHistoryYear < currentYear || m < currentMonth,
        items: list,
        totalPR: list.length,
        totalItemsCount,
        completedCount,
      });
    }
    return records;
  }, [prList, selectedHistoryYear, currentYear, currentMonth]);

  const handleOpenAddForm = () => {
    setEditingId(null);
    setFormData({
      prNo: generatePrNo(),
      date: new Date().toISOString().split('T')[0],
      supplierId: '',
      department: 'Inventory & Gudang',
      requester: 'Administrator',
      remarks: '',
      status: 'WAITING APPROVAL',
      items: [{ id: Date.now(), productId: null, partNumber: '', quantity: 1, unit: 'PCS', notes: '' }],
    });
    setViewMode('form');
  };

  const handleOpenEditForm = (item) => {
    const norm = normalizePrRecord(item);
    setEditingId(norm.id);
    setFormData({
      prNo: norm.prNo,
      date: norm.date,
      supplierId: norm.supplierId || '',
      department: norm.department || 'Inventory & Gudang',
      requester: norm.requester || 'Administrator',
      remarks: norm.remarks || '',
      status: norm.status === 'DRAFT' ? 'DRAFT' : 'WAITING APPROVAL',
      items:
        norm.items.length > 0
          ? norm.items
          : [{ id: Date.now(), productId: null, partNumber: '', quantity: 1, unit: 'PCS', notes: '' }],
    });
    setViewMode('form');
  };

  const handleCancelForm = () => {
    if (hasQueuedDraft) {
      localStorage.removeItem(PR_QUEUE_KEY);
      setHasQueuedDraft(false);
    }
    setEditingId(null);
    setViewMode('list');
  };

  const nextRowId = () => Date.now() + rowSeq.current++;

  const handleAddItemRow = () => {
    setFormData((prev) => ({
      ...prev,
      items: [...prev.items, { id: nextRowId(), productId: null, partNumber: '', quantity: 1, unit: 'PCS', notes: '' }],
    }));
  };

  const handleRemoveItemRow = (id) => {
    if (formData.items.length === 1) {
      swalError('Minimal 1 Item', 'Permintaan pembelian minimal harus memiliki 1 baris barang.');
      return;
    }
    setFormData((prev) => ({
      ...prev,
      items: prev.items.filter((i) => i.id !== id),
    }));
  };

  const handleItemChange = (id, field, value) => {
    setFormData((prev) => ({
      ...prev,
      items: prev.items.map((i) => (i.id === id ? { ...i, [field]: value } : i)),
    }));
  };

  const handleProductSelect = (id, option) => {
    setFormData((prev) => ({
      ...prev,
      items: prev.items.map((i) =>
        i.id === id
          ? {
              ...i,
              productId: option ? option.value : null,
              partNumber: option ? option.label : '',
              unit: option ? option.unit || option.raw?.unit || i.unit : i.unit,
            }
          : i
      ),
    }));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!formData.department.trim()) {
      swalError('Data Belum Lengkap', 'Departemen / jenis pengajuan wajib diisi.');
      return;
    }

    const sanitizedItems = [];
    for (const row of formData.items) {
      let pid = row.productId;
      if (!isValidDbId(pid) && row.partNumber) {
        const codePart = String(row.partNumber).split(' — ')[0].trim().toLowerCase();
        const found = inventoryItems.find(
          (inv) => String(inv.part_number || inv.product_code || '').toLowerCase() === codePart
        );
        if (found?.id) pid = found.id;
      }

      if (!isValidDbId(pid)) {
        swalError('Barang Belum Dipilih', 'Setiap baris item wajib dipilih dari master daftar barang inventory.');
        return;
      }

      sanitizedItems.push({
        product_id: Number(pid),
        quantity: Math.max(0.001, Number(row.quantity || 1)),
        unit: row.unit || 'PCS',
        notes: row.notes || null,
      });
    }

    setSaving(true);

    const apiPayload = {
      document_number: formData.prNo.trim(),
      request_date: formData.date,
      supplier_id: isValidDbId(formData.supplierId) ? Number(formData.supplierId) : null,
      request_type: formData.department.trim(),
      notes: formData.remarks.trim() || null,
      status: formData.status || 'WAITING APPROVAL',
      items: sanitizedItems,
    };

    try {
      const isServerUpdate = editingId && isValidDbId(editingId);
      const res = isServerUpdate
        ? await api.put(`/purchase-requests/${editingId}`, apiPayload, { timeout: 10000 })
        : await api.post('/purchase-requests', apiPayload, { timeout: 10000 });

      const savedFromServer = normalizePrRecord(res.data?.data || { ...apiPayload, id: editingId || Date.now() });

      const updatedList = editingId
        ? prList.map((x) => (x.id === editingId ? savedFromServer : x))
        : [savedFromServer, ...prList.filter((x) => x.prNo !== savedFromServer.prNo)];

      setPrList(updatedList);
      localStorage.setItem(PR_STORAGE_KEY, JSON.stringify(updatedList));

      if (hasQueuedDraft) {
        localStorage.removeItem(PR_QUEUE_KEY);
        setHasQueuedDraft(false);
      }

      swalToast(
        res.data?.message || `Purchase Request ${formData.prNo} berhasil disimpan!`,
        'success'
      );
      setViewMode('list');
      setEditingId(null);
      loadAllData(true);
    } catch (err) {
      const serverMsg =
        err.response?.data?.message ||
        (err.response?.data?.errors ? Object.values(err.response.data.errors).flat().join(', ') : null) ||
        err.message;
      swalError('Gagal Menyimpan PR', serverMsg);
    } finally {
      setSaving(false);
    }
  };

  const handleChangeStatus = async (prItem, nextStatus) => {
    const labelMap = {
      APPROVED: 'Setujui Purchase Request?',
      REJECTED: 'Tolak Purchase Request?',
      'WAITING APPROVAL': 'Ajukan Persetujuan PR?',
    };
    const ok = await swalConfirm(
      labelMap[nextStatus] || 'Ubah Status PR?',
      `Dokumen ${prItem.prNo} akan diubah statusnya menjadi ${STATUS_META[nextStatus]?.label || nextStatus}.`
    );
    if (!ok) return;

    try {
      let res;
      if (isValidDbId(prItem.id)) {
        res = await api
          .patch(`/purchase-requests/${prItem.id}/status`, { status: nextStatus }, { timeout: 8000 })
          .catch(() => api.put(`/purchase-requests/${prItem.id}`, { status: nextStatus }, { timeout: 8000 }));
      }

      const updatedItem = res?.data?.data
        ? normalizePrRecord(res.data.data)
        : { ...prItem, status: nextStatus };

      const updatedList = prList.map((item) => (item.id === prItem.id ? updatedItem : item));
      setPrList(updatedList);
      localStorage.setItem(PR_STORAGE_KEY, JSON.stringify(updatedList));
      if (selectedPR?.id === prItem.id) setSelectedPR(updatedItem);

      swalToast(res?.data?.message || `Status PR ${prItem.prNo} diperbarui.`, 'success');
    } catch (err) {
      swalError('Gagal Mengubah Status', err.response?.data?.message || err.message);
    }
  };

  const handleDelete = async (prItem) => {
    const ok = await swalConfirm(
      'Hapus Purchase Request?',
      `Dokumen ${prItem.prNo} akan dihapus secara permanen dari sistem.`
    );
    if (!ok) return;

    try {
      if (isValidDbId(prItem.id)) {
        await api.delete(`/purchase-requests/${prItem.id}`, { timeout: 8000 });
      }
      const updated = prList.filter((item) => item.id !== prItem.id);
      setPrList(updated);
      localStorage.setItem(PR_STORAGE_KEY, JSON.stringify(updated));
      if (selectedPR?.id === prItem.id) setSelectedPR(null);
      swalToast('Purchase Request berhasil dihapus.', 'success');
    } catch (err) {
      swalError('Gagal Menghapus PR', err.response?.data?.message || err.message);
    }
  };

  const handleConvertToPO = async (prItem) => {
    const ok = await swalConfirm(
      'Proses PR ke Purchase Order?',
      `Dokumen ${prItem.prNo} akan dikonversi menjadi draft Purchase Order (PO) baru.`
    );
    if (!ok) return;

    const today = new Date().toISOString().split('T')[0];
    const poNumber = 'PO-' + String(prItem.prNo || '').replace(/^PR-/i, '');
    const supplierDisplay = prItem.supplierName || `Supplier Umum (${prItem.department || 'Gudang'})`;

    const poItems = (prItem.items || []).map((i) => {
      const [code, ...rest] = String(i.partNumber || '').split(' — ');
      return {
        product_id: isValidDbId(i.productId) ? Number(i.productId) : null,
        part_number: i.part_number || code.trim() || 'PART-GENERAL',
        description: i.product_name || rest.join(' — ').trim() || i.partNumber || 'Item PR',
        qty: Number(i.quantity || 1),
        unit: i.unit || 'PCS',
        unit_price: 0,
        amount: 0,
        tax_code: null,
      };
    });

    const payloadToSend = {
      po_number: poNumber,
      customer_po_number: poNumber,
      date: today,
      po_date: today,
      expected_date: null,
      supplier_id: isValidDbId(prItem.supplierId) ? Number(prItem.supplierId) : null,
      supplier_name: supplierDisplay,
      customer_name: supplierDisplay,
      customer_address: 'Jakarta',
      subject: prItem.remarks || `Pengadaan dari ${prItem.prNo}`,
      terms: 'CASH',
      ship_via: '',
      sub_total: 0,
      tax_amount: 0,
      tax_percentage: 0,
      grand_total: 0,
      items: poItems,
      status: 'pending',
    };

    try {
      const res = await api.post('/purchase-orders', payloadToSend, { timeout: 10000 });
      const savedPO = res?.data?.data || { id: Date.now(), ...payloadToSend };

      try {
        const cachedPOs = readJsonCache(PO_CACHE_KEY);
        localStorage.setItem(PO_CACHE_KEY, JSON.stringify([savedPO, ...cachedPOs]));
      } catch {
        // abaikan
      }

      if (isValidDbId(prItem.id)) {
        await api
          .patch(`/purchase-requests/${prItem.id}/status`, { status: 'COMPLETED' }, { timeout: 8000 })
          .catch(() => api.put(`/purchase-requests/${prItem.id}`, { status: 'COMPLETED' }, { timeout: 8000 }))
          .catch(() => {});
      }

      const updatedPRs = prList.map((item) =>
        item.id === prItem.id ? { ...item, status: 'COMPLETED', poNumber } : item
      );
      setPrList(updatedPRs);
      localStorage.setItem(PR_STORAGE_KEY, JSON.stringify(updatedPRs));
      if (selectedPR?.id === prItem.id) {
        setSelectedPR({ ...prItem, status: 'COMPLETED', poNumber });
      }

      swalToast(`PR ${prItem.prNo} berhasil masuk ke Purchase Order (${poNumber})!`, 'success');
    } catch (err) {
      const msg = err?.response?.data?.message || 'Gagal membuat PO di server. Pastikan backend Laravel aktif.';
      swalError('Gagal Proses ke PO', msg);
    }
  };

  const handlePrint = (item) => {
    if (!item) return;
    const logoUrl = new URL(logoPerusahaan, window.location.origin).href;
    const htmlContent = buildPurchaseRequestHtml(normalizePrRecord(item), { logoUrl });

    const oldFrame = document.getElementById('print-pr-frame');
    if (oldFrame) oldFrame.remove();

    const iframe = document.createElement('iframe');
    iframe.id = 'print-pr-frame';
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.visibility = 'hidden';
    document.body.appendChild(iframe);

    const frameDoc = iframe.contentWindow || iframe.contentDocument;
    const doc = frameDoc.document || frameDoc;

    doc.open();
    doc.write(htmlContent);
    doc.close();

    let printed = false;
    const triggerPrint = () => {
      if (printed) return;
      printed = true;
      try {
        iframe.contentWindow.focus();
        iframe.contentWindow.print();
      } catch {
        swalError('Gagal Cetak', 'Browser tidak mendukung cetak otomatis di perangkat ini.');
      }
    };

    const img = doc.querySelector('img.logo');
    if (img && !img.complete) {
      img.onload = triggerPrint;
      img.onerror = triggerPrint;
      setTimeout(triggerPrint, 800);
    } else {
      setTimeout(triggerPrint, 250);
    }
  };

  const pendingApprovalCount = prList.filter((p) => p.status === 'DRAFT' || p.status === 'WAITING APPROVAL').length;
  const approvedOrCompletedCount = prList.filter((p) => p.status === 'APPROVED' || p.status === 'COMPLETED').length;

  const renderStatusBadge = (status) => {
    const norm = normalizeStatus(status);
    const meta = STATUS_META[norm] || STATUS_META['WAITING APPROVAL'];
    const IconComp = meta.icon;
    return (
      <span className={`px-2.5 py-1 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 w-max ${meta.badge}`}>
        <IconComp className="h-3.5 w-3.5" />
        {meta.label}
      </span>
    );
  };

  return (
    <div className="p-4 md:p-8 w-full max-w-full space-y-6">
      {viewMode === 'list' && !selectedPR && (
        <>
          {/* Header */}
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-slate-900 p-6 rounded-2xl border border-slate-800 shadow-sm">
            <div className="flex items-center gap-4">
              <div className="bg-blue-600 p-3 rounded-xl shadow">
                <ClipboardList className="h-6 w-6 text-white" />
              </div>
              <div>
                <h1 className="text-2xl font-extrabold text-white tracking-tight">Purchase Requisition</h1>
                <p className="text-sm text-slate-400 mt-1">
                  Pengajuan kebutuhan barang internal, persetujuan pembelian, &amp; konversi ke Purchase Order (PO).
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => loadAllData(false)}
                className="p-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 transition cursor-pointer"
                title="Muat ulang"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={handleOpenAddForm}
                className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-5 py-2.5 rounded-xl font-semibold shadow-lg shadow-blue-600/25 transition cursor-pointer"
              >
                <Plus className="w-5 h-5" />
                <span>Buat PR Baru</span>
              </button>
            </div>
          </div>

          {/* 3 Kartu KPI */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex items-center justify-between">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-slate-400">Menunggu Persetujuan / Draf</p>
                <p className="text-xl font-extrabold text-amber-400 mt-1">{pendingApprovalCount} Dokumen PR</p>
                <p className="text-xs text-slate-500 mt-1">Perlu review &amp; approval manajemen</p>
              </div>
              <div className="p-3 bg-amber-500/15 text-amber-400 rounded-xl">
                <Clock className="w-6 h-6" />
              </div>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex items-center justify-between">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-slate-400">Disetujui &amp; Diproses ke PO</p>
                <p className="text-xl font-extrabold text-emerald-400 mt-1">{approvedOrCompletedCount} Dokumen PR</p>
                <p className="text-xs text-slate-500 mt-1">Dari total {prList.length} pengajuan pembelian</p>
              </div>
              <div className="p-3 bg-emerald-500/15 text-emerald-400 rounded-xl">
                <CheckCircle2 className="w-6 h-6" />
              </div>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col justify-center">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                Cari No. PR / Departemen / Supplier
              </label>
              <div className="relative">
                <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                <input
                  type="text"
                  placeholder="No. PR, Departemen, Pemohon, Supplier..."
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    pagination.setCurrentPage(1);
                  }}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-10 pr-4 py-2.5 text-sm text-slate-100 outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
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
                    ? 'bg-blue-600 text-white shadow'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                <List className="h-4 w-4" />
                <span>Daftar Purchase Requisition</span>
                <span className={`px-2 py-0.5 text-xs rounded-full ${activeTab === 'list' ? 'bg-black/25' : 'bg-slate-950'}`}>
                  {prList.length}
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
                    ? 'bg-blue-600 text-white shadow'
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
                  className="px-3 py-2 bg-slate-950 border border-slate-800 text-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer"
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
        </>
      )}

      {/* Mode Form Buat / Edit PR */}
      {viewMode === 'form' ? (
        <div className="bg-slate-900 rounded-2xl shadow-xl border border-slate-800 p-8 w-full">
          <div className="flex items-center justify-between mb-8 pb-4 border-b border-slate-800">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleCancelForm}
                className="p-2 hover:bg-slate-800 rounded-xl transition cursor-pointer"
              >
                <ArrowLeft className="h-5 w-5 text-slate-400" />
              </button>
              <div>
                <h2 className="text-xl font-bold text-white">
                  {editingId ? 'Edit Permintaan Pembelian (PR)' : 'Buat Permintaan Pembelian Baru'}
                </h2>
                <p className="text-xs text-slate-400">
                  Formulir pengajuan kebutuhan barang dan material perusahaan
                </p>
              </div>
            </div>
            <span className="px-3 py-1 bg-blue-500/15 border border-blue-500/30 text-blue-400 rounded-full text-xs font-mono font-bold">
              {formData.prNo}
            </span>
          </div>

          <form onSubmit={handleSave} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 bg-slate-950 p-5 rounded-xl border border-slate-800">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">No. PR *</label>
                <input
                  required
                  type="text"
                  value={formData.prNo}
                  onChange={(e) => setFormData({ ...formData, prNo: e.target.value })}
                  className="w-full px-4 py-2.5 bg-slate-900 border border-slate-800 rounded-xl text-sm font-mono font-bold text-blue-400 outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">Tanggal Permintaan *</label>
                <input
                  required
                  type="date"
                  value={formData.date}
                  onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                  className="w-full px-4 py-2.5 bg-slate-900 border border-slate-800 rounded-xl text-sm text-white outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">Departemen / Jenis Pengajuan *</label>
                <input
                  required
                  type="text"
                  placeholder="Contoh: Inventory & Gudang"
                  value={formData.department}
                  onChange={(e) => setFormData({ ...formData, department: e.target.value })}
                  className="w-full px-4 py-2.5 bg-slate-900 border border-slate-800 rounded-xl text-sm text-white outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">Rekomendasi Supplier (Opsional)</label>
                <select
                  value={formData.supplierId}
                  onChange={(e) => setFormData({ ...formData, supplierId: e.target.value })}
                  className="w-full px-4 py-2.5 bg-slate-900 border border-slate-800 rounded-xl text-sm text-white outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer"
                >
                  <option value="">-- Pilih Supplier ({suppliers.length}) --</option>
                  {suppliers.map((sup) => (
                    <option key={sup.id} value={sup.id}>
                      {sup.supplier_name || sup.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">Pemohon (Requester)</label>
                <input
                  required
                  type="text"
                  placeholder="Nama pemohon..."
                  value={formData.requester}
                  onChange={(e) => setFormData({ ...formData, requester: e.target.value })}
                  className="w-full px-4 py-2.5 bg-slate-900 border border-slate-800 rounded-xl text-sm text-white outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">Status Pengajuan</label>
                <select
                  value={formData.status}
                  onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                  className="w-full px-4 py-2.5 bg-slate-900 border border-slate-800 rounded-xl text-sm text-white outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer"
                >
                  <option value="WAITING APPROVAL">Ajukan Persetujuan (Waiting Approval)</option>
                  <option value="DRAFT">Simpan sebagai Draf (Draft)</option>
                </select>
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">Keterangan / Catatan</label>
                <textarea
                  rows="2"
                  placeholder="Catatan atau alasan permintaan..."
                  value={formData.remarks}
                  onChange={(e) => setFormData({ ...formData, remarks: e.target.value })}
                  className="w-full px-4 py-2.5 bg-slate-900 border border-slate-800 rounded-xl text-sm text-white outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-bold uppercase tracking-wider text-slate-300 flex items-center gap-2">
                  <FileText className="h-4 w-4 text-blue-400" /> Daftar Item yang Diminta
                </h3>
                <button
                  type="button"
                  onClick={handleAddItemRow}
                  className="flex items-center gap-1.5 text-xs bg-blue-500/15 hover:bg-blue-500/25 border border-blue-500/30 text-blue-300 font-semibold px-3 py-1.5 rounded-lg transition cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" /> Tambah Baris Item
                </button>
              </div>

              <div className="border border-slate-800 rounded-xl overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-950 text-slate-400 text-xs uppercase font-semibold">
                    <tr>
                      <th className="px-4 py-3 w-12 text-center">#</th>
                      <th className="px-4 py-3 min-w-[280px]">Part Number / Nama Barang *</th>
                      <th className="px-4 py-3 w-32">Kuantitas *</th>
                      <th className="px-4 py-3 w-32">Satuan</th>
                      <th className="px-4 py-3 w-52">Catatan Item</th>
                      <th className="px-4 py-3 w-16 text-center">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800 bg-slate-900">
                    {formData.items.map((item, index) => {
                      const matchedOption =
                        productOptions.find((o) => String(o.value) === String(item.productId)) ||
                        (item.partNumber
                          ? { value: item.productId || item.partNumber, label: item.partNumber, unit: item.unit }
                          : null);

                      return (
                        <tr key={item.id} className="hover:bg-slate-800/30">
                          <td className="px-4 py-3 text-center text-slate-400 font-medium text-xs">{index + 1}</td>
                          <td className="px-4 py-3">
                            <Select
                              inputId={`pr-item-product-${item.id}`}
                              classNamePrefix="pr-select"
                              className="react-select-container text-sm"
                              placeholder="Ketik Part Number / Nama Barang..."
                              isClearable
                              isSearchable
                              isLoading={loadingProducts}
                              options={productOptions}
                              value={matchedOption}
                              onChange={(option) => handleProductSelect(item.id, option)}
                              noOptionsMessage={() => 'Barang tidak ditemukan di inventory'}
                              loadingMessage={() => 'Memuat daftar barang...'}
                              menuPortalTarget={typeof document !== 'undefined' ? document.body : undefined}
                              styles={{
                                control: (provided, state) => ({
                                  ...provided,
                                  backgroundColor: '#020617',
                                  borderColor: state.isFocused ? '#3b82f6' : '#1e293b',
                                  color: '#ffffff',
                                  borderRadius: '0.5rem',
                                  padding: '2px',
                                  boxShadow: 'none',
                                }),
                                menu: (provided) => ({
                                  ...provided,
                                  backgroundColor: '#0f172a',
                                  borderRadius: '0.5rem',
                                  border: '1px solid #334155',
                                  zIndex: 9999,
                                }),
                                option: (provided, state) => ({
                                  ...provided,
                                  backgroundColor: state.isSelected ? '#2563eb' : state.isFocused ? '#1e293b' : '#0f172a',
                                  color: '#ffffff',
                                  cursor: 'pointer',
                                }),
                                singleValue: (provided) => ({ ...provided, color: '#ffffff' }),
                                input: (provided) => ({ ...provided, color: '#ffffff' }),
                                placeholder: (provided) => ({ ...provided, color: '#94a3b8' }),
                                menuPortal: (base) => ({ ...base, zIndex: 9999 }),
                              }}
                            />
                          </td>
                          <td className="px-4 py-3">
                            <input
                              required
                              type="number"
                              min="0.01"
                              step="any"
                              value={item.quantity}
                              onChange={(e) => handleItemChange(item.id, 'quantity', Number(e.target.value))}
                              className="w-full px-3 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-500 text-white"
                            />
                          </td>
                          <td className="px-4 py-3">
                            <select
                              value={item.unit}
                              onChange={(e) => handleItemChange(item.id, 'unit', e.target.value)}
                              className="w-full px-3 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-500 text-white cursor-pointer"
                            >
                              <option value="PCS">PCS</option>
                              <option value="Unit">Unit</option>
                              <option value="Batang">Batang</option>
                              <option value="Kg">Kg</option>
                              <option value="Set">Set</option>
                              <option value="Meter">Meter</option>
                              <option value="ROLL">ROLL</option>
                              <option value="BOX">BOX</option>
                            </select>
                          </td>
                          <td className="px-4 py-3">
                            <input
                              type="text"
                              placeholder="Opsional..."
                              value={item.notes || ''}
                              onChange={(e) => handleItemChange(item.id, 'notes', e.target.value)}
                              className="w-full px-3 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-500 text-white"
                            />
                          </td>
                          <td className="px-4 py-3 text-center">
                            <button
                              type="button"
                              onClick={() => handleRemoveItemRow(item.id)}
                              className="p-1.5 hover:bg-rose-500/20 text-rose-400 rounded-lg transition cursor-pointer"
                              title="Hapus Baris"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-6 border-t border-slate-800">
              <button
                type="button"
                onClick={handleCancelForm}
                className="px-6 py-2.5 text-slate-300 hover:bg-slate-800 rounded-xl font-medium transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white px-6 py-2.5 rounded-xl font-semibold shadow-lg shadow-blue-600/25 transition cursor-pointer"
              >
                {saving ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                <span>{saving ? 'Menyimpan...' : 'Simpan Permintaan (PR)'}</span>
              </button>
            </div>
          </form>
        </div>
      ) : selectedPR ? (
        /* Mode Detail PR */
        <div className="bg-slate-900 rounded-2xl border border-slate-800 p-8 space-y-6 w-full">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center border-b border-slate-800 pb-5 gap-4">
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => setSelectedPR(null)}
                className="p-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition cursor-pointer"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div>
                <h2 className="text-2xl font-black text-white tracking-tight">
                  Purchase Requisition: {selectedPR.prNo}
                </h2>
                <p className="text-sm text-slate-400 flex items-center gap-1.5 mt-1">
                  <Calendar className="w-4 h-4" /> {selectedPR.date}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {renderStatusBadge(selectedPR.status)}

              {(selectedPR.status === 'DRAFT' || selectedPR.status === 'WAITING APPROVAL') && (
                <>
                  <button
                    type="button"
                    onClick={() => handleChangeStatus(selectedPR, 'APPROVED')}
                    className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2.5 rounded-xl text-sm font-semibold transition cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" /> Setujui PR
                  </button>
                  <button
                    type="button"
                    onClick={() => handleChangeStatus(selectedPR, 'REJECTED')}
                    className="flex items-center gap-1.5 bg-rose-600/20 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-500/30 px-4 py-2.5 rounded-xl text-sm font-medium transition cursor-pointer"
                  >
                    <XCircle className="w-4 h-4" /> Tolak
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedPR;
                      setSelectedPR(null);
                      handleOpenEditForm(target);
                    }}
                    className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 px-4 py-2.5 rounded-xl text-sm font-medium transition cursor-pointer"
                  >
                    <Edit3 className="w-4 h-4 text-blue-400" /> Edit
                  </button>
                </>
              )}

              {selectedPR.status === 'APPROVED' && (
                <button
                  type="button"
                  onClick={() => handleConvertToPO(selectedPR)}
                  className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2.5 rounded-xl text-sm font-semibold transition cursor-pointer"
                >
                  <ShoppingCart className="w-4 h-4" /> Proses ke PO
                </button>
              )}

              <button
                type="button"
                onClick={() => handlePrint(selectedPR)}
                className="flex items-center gap-2 bg-slate-800 hover:bg-slate-700 text-white px-4 py-2.5 rounded-xl text-sm font-medium transition cursor-pointer"
              >
                <Printer className="w-4 h-4" /> Cetak PR
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 bg-slate-950 p-6 rounded-2xl border border-slate-800 text-sm">
            <div>
              <p className="text-xs text-slate-500 uppercase font-bold">Departemen / Jenis</p>
              <p className="text-base font-bold text-white mt-0.5">{selectedPR.department}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500 uppercase font-bold">Pemohon &amp; Supplier</p>
              <p className="text-slate-200 font-semibold mt-0.5">
                {selectedPR.requester} {selectedPR.supplierName ? `• ${selectedPR.supplierName}` : ''}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 uppercase font-bold">Keterangan</p>
              <p className="text-slate-300 mt-0.5">{selectedPR.remarks || '-'}</p>
            </div>
          </div>

          <div className="border border-slate-800 rounded-2xl overflow-hidden">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-950 text-slate-400 text-[11px] uppercase tracking-wider border-b border-slate-800">
                <tr>
                  <th className="p-4 w-12 text-center">#</th>
                  <th className="p-4">Part Number / Barang</th>
                  <th className="p-4 text-center">Qty Diminta</th>
                  <th className="p-4 text-center">Satuan</th>
                  <th className="p-4">Catatan Item</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {(selectedPR.items || []).map((it, idx) => (
                  <tr key={it.id || idx}>
                    <td className="p-4 text-center text-slate-400">{idx + 1}</td>
                    <td className="p-4 font-semibold text-white">{it.partNumber}</td>
                    <td className="p-4 text-center font-bold text-blue-400">{it.quantity}</td>
                    <td className="p-4 text-center text-slate-300">{it.unit}</td>
                    <td className="p-4 text-slate-400">{it.notes || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : activeTab === 'list' ? (
        /* ---------- TAB 1: TABEL DAFTAR UTAMA ---------- */
        <div className="bg-slate-900 rounded-2xl shadow-sm border border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm whitespace-nowrap">
              <thead className="bg-slate-950 text-slate-400 border-b border-slate-800 text-xs uppercase font-semibold">
                <tr>
                  <th className="px-6 py-3.5">Tanggal</th>
                  <th className="px-6 py-3.5">No. PR</th>
                  <th className="px-6 py-3.5">Departemen</th>
                  <th className="px-6 py-3.5">Supplier</th>
                  <th className="px-6 py-3.5 text-center">Item</th>
                  <th className="px-6 py-3.5">Status</th>
                  <th className="px-6 py-3.5 text-center">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800 text-slate-300">
                {loading && prList.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="px-6 py-12 text-center text-slate-400">
                      <RefreshCw className="h-5 w-5 animate-spin inline mr-2" /> Memuat data Purchase Requisition...
                    </td>
                  </tr>
                ) : pagination.paginatedItems.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="px-6 py-12 text-center text-slate-500">
                      Tidak ada data Permintaan Pembelian (PR) ditemukan.
                    </td>
                  </tr>
                ) : (
                  pagination.paginatedItems.map((item) => {
                    const canEditOrDelete = item.status === 'DRAFT' || item.status === 'WAITING APPROVAL';
                    return (
                      <tr key={item.id} className="hover:bg-slate-800/40 transition">
                        <td className="px-6 py-4">{item.date}</td>
                        <td className="px-6 py-4 font-mono font-bold text-blue-400">{item.prNo}</td>
                        <td className="px-6 py-4 font-semibold text-white">{item.department}</td>
                        <td className="px-6 py-4 text-slate-300">{item.supplierName || '-'}</td>
                        <td className="px-6 py-4 text-center text-xs text-slate-400">{item.items?.length || 0} item</td>
                        <td className="px-6 py-4">{renderStatusBadge(item.status)}</td>
                        <td className="px-6 py-4 text-center">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSelectedPR(item)}
                              className="inline-flex items-center gap-1 text-indigo-300 hover:text-white text-xs font-semibold bg-indigo-500/15 hover:bg-indigo-600 px-3 py-1.5 rounded-lg transition cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" /> Detail
                            </button>

                            {canEditOrDelete && (
                              <button
                                type="button"
                                onClick={() => handleChangeStatus(item, 'APPROVED')}
                                title="Setujui PR"
                                className="p-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-600 text-emerald-400 hover:text-white transition cursor-pointer"
                              >
                                <CheckCircle2 className="h-4 w-4" />
                              </button>
                            )}

                            {item.status === 'APPROVED' && (
                              <button
                                type="button"
                                onClick={() => handleConvertToPO(item)}
                                title="Proses ke PO"
                                className="inline-flex items-center gap-1 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white px-2.5 py-1.5 rounded-lg transition cursor-pointer"
                              >
                                <ShoppingCart className="h-3.5 w-3.5" /> PO
                              </button>
                            )}

                            {canEditOrDelete && (
                              <button
                                type="button"
                                onClick={() => handleOpenEditForm(item)}
                                title="Edit PR"
                                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-blue-400 transition cursor-pointer"
                              >
                                <Edit3 className="h-4 w-4" />
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => handlePrint(item)}
                              title="Cetak PR"
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition cursor-pointer"
                            >
                              <Printer className="h-4 w-4" />
                            </button>

                            {(canEditOrDelete || item.status === 'REJECTED') && (
                              <button
                                type="button"
                                onClick={() => handleDelete(item)}
                                title="Hapus PR"
                                className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-600 text-rose-400 hover:text-white transition cursor-pointer"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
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
        <div className="bg-slate-900 rounded-2xl border border-slate-800 p-6 space-y-4">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
            <div>
              <h2 className="text-lg font-bold text-white">
                Catatan History Purchase Requisition Per Bulan
              </h2>
              <p className="text-xs text-slate-400">
                Rekap pengajuan PR otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk membuka rinciannya.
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
                className="px-3 py-1.5 bg-slate-950 border border-slate-800 text-slate-200 rounded-xl text-sm font-semibold cursor-pointer"
              >
                {availableYears.map((yr) => (
                  <option key={yr} value={yr}>{yr}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-800 rounded-xl">
            <table className="min-w-full divide-y divide-slate-800">
              <thead className="bg-slate-950">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-slate-400 uppercase">Periode Bulan</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-400 uppercase">Jumlah PR</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-400 uppercase">Total Item</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-400 uppercase">Disetujui / Selesai</th>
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
                            ? 'bg-blue-500/10'
                            : 'hover:bg-slate-800/50'
                        }`}
                      >
                        <td className="px-6 py-3.5 whitespace-nowrap text-sm font-semibold text-white">
                          <div className="flex items-center gap-2">
                            <Calendar className="h-4 w-4 text-blue-400" />
                            <span>{rec.label}</span>
                            {rec.isPastMonth ? (
                              <span className="px-2 py-0.5 text-[10px] rounded bg-slate-800 text-slate-300 border border-slate-700">
                                Arsip Bulan Lalu
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 text-[10px] rounded bg-blue-500/15 text-blue-300 border border-blue-500/30">
                                Bulan Berjalan
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-slate-200 font-semibold">
                          {rec.totalPR} Dokumen
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-slate-300">
                          {rec.totalItemsCount} Item
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-emerald-400 font-semibold">
                          {rec.completedCount} PR
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedHistoryMonthKey(isSelected ? null : rec.key);
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold bg-blue-500/15 hover:bg-blue-500/25 text-blue-300 border border-blue-500/30 transition cursor-pointer"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            <span>{isSelected ? 'Tutup Rincian' : 'Lihat Rincian'}</span>
                            <ChevronRight className={`h-3.5 w-3.5 transition-transform ${isSelected ? 'rotate-90' : ''}`} />
                          </button>
                        </td>
                      </tr>

                      {isSelected && (
                        <tr>
                          <td colSpan={5} className="p-4 bg-slate-950 border-t border-blue-500/30">
                            <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 space-y-3">
                              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-800 pb-2.5">
                                <div>
                                  <h3 className="text-sm font-bold text-white">
                                    Rincian Purchase Requisition — {rec.label}
                                  </h3>
                                  <p className="text-xs text-slate-400">
                                    Total {rec.totalPR} dokumen PR ({rec.totalItemsCount} item)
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
                                  Tidak ada catatan Purchase Requisition pada bulan {rec.label}.
                                </p>
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="min-w-full divide-y divide-slate-800 text-sm">
                                    <thead>
                                      <tr className="text-left text-xs uppercase text-slate-400">
                                        <th className="py-2 px-3">Tanggal</th>
                                        <th className="py-2 px-3">No. PR</th>
                                        <th className="py-2 px-3">Departemen</th>
                                        <th className="py-2 px-3">Supplier</th>
                                        <th className="py-2 px-3">Status</th>
                                        <th className="py-2 px-3 text-center">Aksi</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-800">
                                      {rec.items.map((prItem, i) => (
                                        <tr key={prItem.id || prItem.prNo || i} className="hover:bg-slate-800/40">
                                          <td className="py-2 px-3 text-slate-300 whitespace-nowrap">{extractCleanDate(prItem)}</td>
                                          <td className="py-2 px-3 font-mono font-bold text-blue-400 whitespace-nowrap">
                                            {prItem.prNo}
                                          </td>
                                          <td className="py-2 px-3 text-white font-medium">{prItem.department}</td>
                                          <td className="py-2 px-3 text-slate-300">{prItem.supplierName || '-'}</td>
                                          <td className="py-2 px-3">{renderStatusBadge(prItem.status)}</td>
                                          <td className="py-2 px-3 text-center whitespace-nowrap">
                                            <div className="inline-flex items-center gap-2">
                                              <button
                                                type="button"
                                                onClick={() => setSelectedPR(prItem)}
                                                className="text-indigo-300 hover:text-white inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                              >
                                                <Eye className="h-3.5 w-3.5" /> Detail
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => handlePrint(prItem)}
                                                className="text-slate-300 hover:text-white inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                              >
                                                <Printer className="h-3.5 w-3.5" /> Cetak
                                              </button>
                                            </div>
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