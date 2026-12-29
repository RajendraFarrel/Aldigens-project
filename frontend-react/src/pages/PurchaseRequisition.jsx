import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import {
  Search, Plus, ArrowLeft, Save, Edit3, Trash2,
  Printer, FileText, FileSpreadsheet, CheckCircle2, Clock, ShoppingCart,
  RefreshCw, Calendar, Eye, XCircle, List, History,
  ChevronRight, X, PlusCircle,
} from 'lucide-react';
import Select from 'react-select';
import * as XLSX from 'xlsx';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';
import api from '../services/api';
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
    label: 'DRAFT',
    fullLabel: 'Draf (Draft)',
    badge: 'bg-slate-500/20 text-slate-600 dark:text-slate-300 border-slate-500/30',
    icon: FileText,
  },
  'WAITING APPROVAL': {
    label: 'WAITING',
    fullLabel: 'Menunggu Persetujuan',
    badge: 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/30',
    icon: Clock,
  },
  APPROVED: {
    label: 'APPROVED',
    fullLabel: 'Disetujui (Siap PO)',
    badge: 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    icon: CheckCircle2,
  },
  REJECTED: {
    label: 'REJECTED',
    fullLabel: 'Ditolak',
    badge: 'bg-rose-500/20 text-rose-700 dark:text-rose-300 border-rose-500/30',
    icon: XCircle,
  },
  COMPLETED: {
    label: 'ORDERED',
    fullLabel: 'Diproses ke PO',
    badge: 'bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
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
    <div><strong>Status Dokumen:</strong> ${pEsc(stMeta.fullLabel)}</div>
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

function exportPrExcelFile({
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
    { wch: 14 },
    { wch: 14 },
    { wch: 20 },
  ];
  XLSX.utils.book_append_sheet(wb, wsRecap, recapSheetName);

  const detailRows = monthRecords
    .flatMap((rec) =>
      (rec.items || []).map((prItem) => ({
        'Periode Bulan': rec.label,
        Tanggal: extractCleanDate(prItem) || '-',
        'No. PR': prItem.prNo || '-',
        Departemen: prItem.department || '-',
        Pemohon: prItem.requester || '-',
        Supplier: prItem.supplierName || '-',
        'Jumlah Item': Array.isArray(prItem.items) ? prItem.items.length : 0,
        Status: STATUS_META[normalizeStatus(prItem.status)]?.fullLabel || prItem.status || '-',
        Keterangan: prItem.remarks || '-',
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
        { wch: 22 },
        { wch: 22 },
        { wch: 20 },
        { wch: 24 },
        { wch: 14 },
        { wch: 22 },
        { wch: 30 },
      ]
    : [{ wch: 48 }];
  XLSX.utils.book_append_sheet(wb, wsDetail, detailSheetName);

  const itemRows = monthRecords
    .flatMap((rec) =>
      (rec.items || []).flatMap((prItem) =>
        (prItem.items || []).map((it) => {
          const [splitCode, ...splitName] = String(it.partNumber || '').split(' — ');
          const partNumber = it.part_number || splitCode || '-';
          const productName = it.product_name || splitName.join(' — ') || it.partNumber || '-';
          return {
            'Periode Bulan': rec.label,
            Tanggal: extractCleanDate(prItem) || '-',
            'No. PR': prItem.prNo || '-',
            'Part Number': partNumber,
            'Nama Barang': productName,
            Qty: Number(it.quantity ?? 0),
            Satuan: it.unit || '-',
            'Catatan Item': it.notes || '-',
            'Status PR': STATUS_META[normalizeStatus(prItem.status)]?.fullLabel || prItem.status || '-',
          };
        })
      )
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
        { wch: 22 },
        { wch: 20 },
        { wch: 34 },
        { wch: 10 },
        { wch: 10 },
        { wch: 24 },
        { wch: 22 },
      ]
    : [{ wch: 48 }];
  XLSX.utils.book_append_sheet(wb, wsItems, itemSheetName);

  XLSX.writeFile(wb, fileName);
}

export default function PurchaseRequisition() {
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadingProducts, setLoadingProducts] = useState(() => readJsonCache(PRODUCTS_CACHE_KEY).length === 0);
  const [inventoryItems, setInventoryItems] = useState(() => readJsonCache(PRODUCTS_CACHE_KEY));
  const [suppliers, setSuppliers] = useState(() => readJsonCache(SUPPLIERS_CACHE_KEY));

  const [viewMode, setViewMode] = useState('list');
  const [editingId, setEditingId] = useState(null);
  const [selectedPR, setSelectedPR] = useState(null);
  const [hasQueuedDraft, setHasQueuedDraft] = useState(false);
  const rowSeq = useRef(1);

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
        api.get('/inventory/products', { timeout: 8000 }),
        api.get('/suppliers', { timeout: 8000 }),
      ]);

      const failedSources = [];

      if (prRes.status === 'fulfilled') {
        const raw = prRes.value?.data?.data || prRes.value?.data || [];
        const normalized = Array.isArray(raw) ? raw.map(normalizePrRecord) : [];
        setPrList(normalized);
        try {
          localStorage.setItem(PR_STORAGE_KEY, JSON.stringify(normalized));
        } catch {
          // abaikan kuota penuh
        }
      } else {
        console.error('Gagal memuat /purchase-requests:', prRes.reason?.response?.data || prRes.reason?.message);
        failedSources.push('PR');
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
      } else {
        console.error('Gagal memuat /inventory/products:', prodRes.reason?.response?.data || prodRes.reason?.message);
        failedSources.push('Barang');
      }

      if (supRes.status === 'fulfilled') {
        const rawSup = supRes.value?.data?.data || supRes.value?.data || [];
        if (Array.isArray(rawSup)) {
          setSuppliers(rawSup);
          try {
            localStorage.setItem(SUPPLIERS_CACHE_KEY, JSON.stringify(rawSup));
          } catch {
            // abaikan kuota penuh
          }
        }
      } else {
        console.error('Gagal memuat /suppliers:', supRes.reason?.response?.data || supRes.reason?.message);
        failedSources.push('Supplier');
      }

      if (failedSources.length > 0) {
        swalToast(`Gagal menyinkronkan data ${failedSources.join(', ')} dari server. Menampilkan cache lokal.`, 'warning');
      }
    } catch (err) {
      console.error('Gagal memuat data Purchase Request:', err.response?.data || err.message);
      swalToast('Koneksi ke server bermasalah. Menampilkan cache lokal.', 'warning');
    } finally {
      setLoading(false);
      setLoadingProducts(false);
    }
  }, []);

  useEffect(() => {
    loadAllData(true);
  }, [loadAllData]);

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

  const handleExportYearlyExcel = () => {
    try {
      const recapRows = monthlyHistoryRecords.map((rec) => ({
        'Periode Bulan': rec.label,
        'Status Periode': rec.isPastMonth ? 'Arsip Bulan Lalu' : 'Bulan Berjalan',
        'Jumlah PR': rec.totalPR,
        'Total Item': rec.totalItemsCount,
        'Disetujui / Selesai': rec.completedCount,
      }));

      const totalPR = monthlyHistoryRecords.reduce((sum, r) => sum + r.totalPR, 0);
      const totalItemsCount = monthlyHistoryRecords.reduce((sum, r) => sum + r.totalItemsCount, 0);
      const totalCompleted = monthlyHistoryRecords.reduce((sum, r) => sum + r.completedCount, 0);

      recapRows.push({
        'Periode Bulan': `TOTAL ${selectedHistoryYear}`,
        'Status Periode': '-',
        'Jumlah PR': totalPR,
        'Total Item': totalItemsCount,
        'Disetujui / Selesai': totalCompleted,
      });

      exportPrExcelFile({
        fileName: `Rekap_Purchase_Requisition_${selectedHistoryYear}.xlsx`,
        recapSheetName: `Rekap ${selectedHistoryYear}`,
        detailSheetName: `Rincian PR ${selectedHistoryYear}`,
        itemSheetName: `Detail Item ${selectedHistoryYear}`,
        recapRows,
        monthRecords: monthlyHistoryRecords,
        emptyText: `Belum ada data Purchase Requisition di tahun ${selectedHistoryYear}.`,
      });

      swalToast(`Rekap Excel tahun ${selectedHistoryYear} berhasil diunduh!`, 'success');
    } catch (err) {
      console.error('Gagal export Excel PR:', err);
      swalError('Gagal Export Excel', err.message || 'Terjadi kesalahan saat membuat file Excel.');
    }
  };

  const handleExportMonthExcel = (rec) => {
    if (!rec) return;
    try {
      const recapRows = [{
        'Periode Bulan': rec.label,
        'Status Periode': rec.isPastMonth ? 'Arsip Bulan Lalu' : 'Bulan Berjalan',
        'Jumlah PR': rec.totalPR,
        'Total Item': rec.totalItemsCount,
        'Disetujui / Selesai': rec.completedCount,
      }];

      const safeLabel = String(rec.label).replace(/\s+/g, '_');
      exportPrExcelFile({
        fileName: `Purchase_Requisition_${safeLabel}.xlsx`,
        recapSheetName: 'Rekap',
        detailSheetName: 'Rincian PR',
        itemSheetName: 'Detail Item',
        recapRows,
        monthRecords: [rec],
        emptyText: `Belum ada data Purchase Requisition pada bulan ${rec.label}.`,
      });

      swalToast(`Excel ${rec.label} berhasil diunduh!`, 'success');
    } catch (err) {
      console.error('Gagal export Excel PR bulanan:', err);
      swalError('Gagal Export Excel', err.message || 'Terjadi kesalahan saat membuat file Excel.');
    }
  };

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

      setPrList((prev) => {
        const updatedList = editingId
          ? prev.map((x) => (x.id === editingId ? savedFromServer : x))
          : [savedFromServer, ...prev.filter((x) => x.prNo !== savedFromServer.prNo)];
        try {
          localStorage.setItem(PR_STORAGE_KEY, JSON.stringify(updatedList));
        } catch {
          // abaikan kuota penuh
        }
        return updatedList;
      });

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
      `Dokumen ${prItem.prNo} akan diubah statusnya menjadi ${STATUS_META[nextStatus]?.fullLabel || nextStatus}.`
    );
    if (!ok) return;

    try {
      let res;
      if (isValidDbId(prItem.id)) {
        res = await api.patch(`/purchase-requests/${prItem.id}/status`, { status: nextStatus }, { timeout: 8000 });
      }

      const updatedItem = res?.data?.data
        ? normalizePrRecord(res.data.data)
        : { ...prItem, status: nextStatus };

      setPrList((prev) => {
        const updatedList = prev.map((item) => (item.id === prItem.id ? updatedItem : item));
        try {
          localStorage.setItem(PR_STORAGE_KEY, JSON.stringify(updatedList));
        } catch {
          // abaikan kuota penuh
        }
        return updatedList;
      });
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
      setPrList((prev) => {
        const updated = prev.filter((item) => item.id !== prItem.id);
        try {
          localStorage.setItem(PR_STORAGE_KEY, JSON.stringify(updated));
        } catch {
          // abaikan kuota penuh
        }
        return updated;
      });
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

      let statusUpdated = true;
      if (isValidDbId(prItem.id)) {
        try {
          await api.patch(`/purchase-requests/${prItem.id}/status`, { status: 'COMPLETED' }, { timeout: 8000 });
        } catch (statusErr) {
          statusUpdated = false;
          console.error('PO terbuat, tapi gagal update status PR:', statusErr?.response?.data || statusErr?.message);
        }
      }

      if (statusUpdated) {
        setPrList((prev) => {
          const updatedPRs = prev.map((item) =>
            item.id === prItem.id ? { ...item, status: 'COMPLETED', poNumber } : item
          );
          try {
            localStorage.setItem(PR_STORAGE_KEY, JSON.stringify(updatedPRs));
          } catch {
            // abaikan
          }
          return updatedPRs;
        });
        if (selectedPR?.id === prItem.id) {
          setSelectedPR({ ...prItem, status: 'COMPLETED', poNumber });
        }
        swalToast(`PR ${prItem.prNo} berhasil masuk ke Purchase Order (${poNumber})!`, 'success');
      } else {
        swalToast(
          `PO ${poNumber} sudah dibuat, tetapi status PR ${prItem.prNo} gagal diperbarui di server. Silakan refresh atau ubah status manual.`,
          'warning'
        );
      }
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
    return (
      <span
        className={`px-2.5 py-1 rounded-full text-xs font-semibold border inline-flex items-center w-max ${meta.badge}`}
        title={meta.fullLabel}
      >
        {meta.label}
      </span>
    );
  };

  return (
    <div className="p-6 bg-white dark:bg-slate-800 rounded-lg shadow space-y-5">
      {viewMode === 'list' && !selectedPR && (
        <>
          {/* KPI Summary Cards & Search Bar */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Menunggu Persetujuan / Draf
                </span>
                <Clock className="h-5 w-5 text-amber-400" />
              </div>
              <div className="mt-2">
                <p className="text-2xl font-bold text-amber-500 dark:text-amber-400">
                  {pendingApprovalCount} Dokumen PR
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Perlu review &amp; approval manajemen
                </p>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Disetujui &amp; Diproses ke PO
                </span>
                <CheckCircle2 className="h-5 w-5 text-emerald-400" />
              </div>
              <div className="mt-2">
                <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                  {approvedOrCompletedCount} Dokumen PR
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Dari total {prList.length} pengajuan pembelian
                </p>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-center">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                Cari No. PR / Departemen / Supplier
              </label>
              <div className="relative">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    pagination.setCurrentPage(1);
                    if (activeTab !== 'list') setActiveTab('list');
                  }}
                  placeholder="Ketik No. PR, Departemen, Supplier..."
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
                <span>Daftar Purchase Requisition</span>
                <span className="ml-1 px-2 py-0.5 text-xs rounded-full bg-black/20">
                  {filteredPRs.length}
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
                    className="px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-lg text-sm"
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
                onClick={() => loadAllData(false)}
                className="p-2 rounded-lg bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
                title="Muat ulang"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>

              <button
                type="button"
                onClick={handleOpenAddForm}
                className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-medium flex items-center space-x-2 transition cursor-pointer"
              >
                <PlusCircle className="h-4 w-4" />
                <span>Buat PR Baru</span>
              </button>
            </div>
          </div>
        </>
      )}

      {/* Mode Form Buat / Edit PR */}
      {viewMode === 'form' ? (
        <div className="space-y-6">
          <div className="flex items-center justify-between pb-4 border-b border-gray-200 dark:border-slate-700">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleCancelForm}
                className="p-2 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg transition cursor-pointer"
              >
                <ArrowLeft className="h-5 w-5 text-slate-500 dark:text-slate-300" />
              </button>
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  {editingId ? 'Edit Permintaan Pembelian (PR)' : 'Buat Permintaan Pembelian Baru'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Formulir pengajuan kebutuhan barang dan material perusahaan
                </p>
              </div>
            </div>
            <span className="px-3 py-1 bg-blue-500/15 border border-blue-500/30 text-blue-600 dark:text-blue-400 rounded-full text-xs font-mono font-bold">
              {formData.prNo}
            </span>
          </div>

          <form onSubmit={handleSave} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-slate-50 dark:bg-slate-900/70 p-5 rounded-xl border border-slate-200 dark:border-slate-700">
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">No. PR *</label>
                <input
                  required
                  type="text"
                  value={formData.prNo}
                  onChange={(e) => setFormData({ ...formData, prNo: e.target.value })}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm font-mono font-bold text-blue-600 dark:text-blue-400 outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">Tanggal Permintaan *</label>
                <input
                  required
                  type="date"
                  value={formData.date}
                  onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">Departemen / Jenis Pengajuan *</label>
                <input
                  required
                  type="text"
                  placeholder="Contoh: Inventory & Gudang"
                  value={formData.department}
                  onChange={(e) => setFormData({ ...formData, department: e.target.value })}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">Rekomendasi Supplier (Opsional)</label>
                <select
                  value={formData.supplierId}
                  onChange={(e) => setFormData({ ...formData, supplierId: e.target.value })}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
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
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">Pemohon (Requester)</label>
                <input
                  required
                  type="text"
                  placeholder="Nama pemohon..."
                  value={formData.requester}
                  onChange={(e) => setFormData({ ...formData, requester: e.target.value })}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">Status Pengajuan</label>
                <select
                  value={formData.status}
                  onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
                >
                  <option value="WAITING APPROVAL">Ajukan Persetujuan (Waiting Approval)</option>
                  <option value="DRAFT">Simpan sebagai Draf (Draft)</option>
                </select>
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">Keterangan / Catatan</label>
                <textarea
                  rows="2"
                  placeholder="Catatan atau alasan permintaan..."
                  value={formData.remarks}
                  onChange={(e) => setFormData({ ...formData, remarks: e.target.value })}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2">
                  <FileText className="h-4 w-4 text-blue-500" /> Daftar Item yang Diminta
                </h3>
                <button
                  type="button"
                  onClick={handleAddItemRow}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs px-3 py-1.5 rounded-lg font-medium flex items-center gap-1 cursor-pointer transition"
                >
                  <Plus className="h-3.5 w-3.5" /> Tambah Baris Item
                </button>
              </div>

              <div className="border border-gray-200 dark:border-slate-700 rounded-xl overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-gray-50 dark:bg-slate-900 text-gray-500 dark:text-slate-400 text-xs uppercase font-semibold">
                    <tr>
                      <th className="px-4 py-3 w-12 text-center">#</th>
                      <th className="px-4 py-3 min-w-[280px]">Part Number / Nama Barang *</th>
                      <th className="px-4 py-3 w-32">Kuantitas *</th>
                      <th className="px-4 py-3 w-32">Satuan</th>
                      <th className="px-4 py-3 w-52">Catatan Item</th>
                      <th className="px-4 py-3 w-16 text-center">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200 dark:divide-slate-700 bg-white dark:bg-slate-800">
                    {formData.items.map((item, index) => {
                      const matchedOption =
                        productOptions.find((o) => String(o.value) === String(item.productId)) ||
                        (item.partNumber
                          ? { value: item.productId || item.partNumber, label: item.partNumber, unit: item.unit }
                          : null);

                      return (
                        <tr key={item.id} className="hover:bg-slate-50 dark:hover:bg-slate-700/30">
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
                                  backgroundColor: '#0f172a',
                                  borderColor: state.isFocused ? '#3b82f6' : '#475569',
                                  color: '#ffffff',
                                  borderRadius: '0.5rem',
                                  padding: '1px',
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
                              className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg text-sm outline-none focus:border-blue-500 text-slate-900 dark:text-white"
                            />
                          </td>
                          <td className="px-4 py-3">
                            <select
                              value={item.unit}
                              onChange={(e) => handleItemChange(item.id, 'unit', e.target.value)}
                              className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg text-sm outline-none focus:border-blue-500 text-slate-900 dark:text-white cursor-pointer"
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
                              className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg text-sm outline-none focus:border-blue-500 text-slate-900 dark:text-white"
                            />
                          </td>
                          <td className="px-4 py-3 text-center">
                            <button
                              type="button"
                              onClick={() => handleRemoveItemRow(item.id)}
                              className="p-1.5 hover:bg-rose-500/20 text-rose-500 dark:text-rose-400 rounded-lg transition cursor-pointer"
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

            <div className="flex justify-end gap-3 pt-4 border-t border-gray-200 dark:border-slate-700">
              <button
                type="button"
                onClick={handleCancelForm}
                className="px-4 py-2 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg text-sm font-medium transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white px-5 py-2 rounded-lg text-sm font-medium transition cursor-pointer"
              >
                {saving ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                <span>{saving ? 'Menyimpan...' : 'Simpan Permintaan (PR)'}</span>
              </button>
            </div>
          </form>
        </div>
      ) : selectedPR ? (
        /* Mode Detail PR */
        <div className="space-y-5">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center border-b border-gray-200 dark:border-slate-700 pb-4 gap-4">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setSelectedPR(null)}
                className="p-2 rounded-lg bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  Detail PR — <span className="font-mono text-blue-600 dark:text-blue-400">{selectedPR.prNo}</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                  <Calendar className="w-3.5 h-3.5" /> {selectedPR.date}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {renderStatusBadge(selectedPR.status)}

              {(selectedPR.status === 'DRAFT' || selectedPR.status === 'WAITING APPROVAL') && (
                <>
                  <button
                    type="button"
                    onClick={() => handleChangeStatus(selectedPR, 'APPROVED')}
                    className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> Setujui PR
                  </button>
                  <button
                    type="button"
                    onClick={() => handleChangeStatus(selectedPR, 'REJECTED')}
                    className="flex items-center gap-1.5 bg-rose-50 dark:bg-rose-500/20 hover:bg-rose-600 text-rose-600 dark:text-rose-300 hover:text-white border border-rose-200 dark:border-rose-500/30 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5" /> Tolak
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedPR;
                      setSelectedPR(null);
                      handleOpenEditForm(target);
                    }}
                    className="flex items-center gap-1.5 bg-amber-100 dark:bg-amber-600/25 hover:bg-amber-200 dark:hover:bg-amber-600/40 text-amber-700 dark:text-amber-200 border border-amber-200 dark:border-amber-500/40 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" /> Edit
                  </button>
                </>
              )}

              {selectedPR.status === 'APPROVED' && (
                <button
                  type="button"
                  onClick={() => handleConvertToPO(selectedPR)}
                  className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer"
                >
                  <ShoppingCart className="w-3.5 h-3.5" /> Proses ke PO
                </button>
              )}

              <button
                type="button"
                onClick={() => handlePrint(selectedPR)}
                className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-600 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" /> Cetak PR
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-slate-50 dark:bg-slate-900/70 p-5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm">
            <div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 uppercase font-semibold">Departemen / Jenis</p>
              <p className="font-bold text-slate-900 dark:text-white mt-0.5">{selectedPR.department}</p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 uppercase font-semibold">Pemohon &amp; Supplier</p>
              <p className="text-slate-800 dark:text-slate-200 font-semibold mt-0.5">
                {selectedPR.requester} {selectedPR.supplierName ? `• ${selectedPR.supplierName}` : ''}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 uppercase font-semibold">Keterangan</p>
              <p className="text-slate-600 dark:text-slate-300 mt-0.5">{selectedPR.remarks || '-'}</p>
            </div>
          </div>

          <div className="border border-gray-200 dark:border-slate-700 rounded-xl overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-gray-50 dark:bg-slate-900 text-gray-500 dark:text-slate-400 text-xs uppercase border-b border-gray-200 dark:border-slate-700">
                <tr>
                  <th className="px-4 py-3 w-12 text-center">#</th>
                  <th className="px-4 py-3">Part Number / Barang</th>
                  <th className="px-4 py-3 text-center">Qty Diminta</th>
                  <th className="px-4 py-3 text-center">Satuan</th>
                  <th className="px-4 py-3">Catatan Item</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-slate-700">
                {(selectedPR.items || []).map((it, idx) => (
                  <tr key={it.id || idx}>
                    <td className="px-4 py-3 text-center text-slate-400">{idx + 1}</td>
                    <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">{it.partNumber}</td>
                    <td className="px-4 py-3 text-center font-bold text-blue-600 dark:text-blue-400">{it.quantity}</td>
                    <td className="px-4 py-3 text-center text-slate-600 dark:text-slate-300">{it.unit}</td>
                    <td className="px-4 py-3 text-slate-500 dark:text-slate-400">{it.notes || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : activeTab === 'list' ? (
        /* ---------- TAB 1: TABEL DAFTAR UTAMA ---------- */
        <div>
          <div className="flex justify-between items-center mb-3">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              {monthFilter === 'ALL'
                ? 'Semua Purchase Requisition'
                : `Purchase Requisition Bulan ${formatMonthLabel(monthFilter)}`}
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
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">No. PR / Departemen</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Tanggal</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Supplier</th>
                  <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Item</th>
                  <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Status</th>
                  <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Aksi</th>
                </tr>
              </thead>
              <tbody className="bg-white dark:bg-slate-800 divide-y divide-gray-200 dark:divide-slate-700">
                {loading && prList.length === 0 ? (
                  <tr>
                    <td colSpan="6" className="px-6 py-8 text-center text-sm text-slate-400">
                      <RefreshCw className="h-4 w-4 animate-spin inline mr-2" /> Memuat data Purchase Requisition...
                    </td>
                  </tr>
                ) : pagination.paginatedItems.length === 0 ? (
                  <tr>
                    <td colSpan="6" className="px-6 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                      {searchTerm
                        ? `Tidak ada dokumen PR yang cocok dengan "${searchTerm}".`
                        : 'Tidak ada data Permintaan Pembelian (PR) ditemukan.'}
                    </td>
                  </tr>
                ) : (
                  pagination.paginatedItems.map((item) => {
                    const canEditOrDelete = item.status === 'DRAFT' || item.status === 'WAITING APPROVAL';
                    return (
                      <tr key={item.id} className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition">
                        <td className="px-6 py-4 whitespace-nowrap text-sm">
                          <div className="font-mono font-bold text-blue-600 dark:text-blue-400">
                            {item.prNo}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {item.department}
                          </div>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500 dark:text-slate-300">
                          {item.date}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500 dark:text-slate-300">
                          {item.supplierName || '-'}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-center text-slate-600 dark:text-slate-300">
                          {item.items?.length || 0} item
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-center text-sm">
                          {renderStatusBadge(item.status)}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-center text-xs font-medium">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSelectedPR(item)}
                              className="text-indigo-700 dark:text-indigo-200 bg-indigo-100 dark:bg-indigo-600/30 hover:bg-indigo-200 dark:hover:bg-indigo-600/50 border border-indigo-200 dark:border-indigo-500/40 px-2.5 py-1.5 rounded-md transition cursor-pointer inline-flex items-center gap-1"
                              title="Lihat Detail PR"
                            >
                              <Eye className="h-3.5 w-3.5" /> Detail
                            </button>

                            {canEditOrDelete && (
                              <button
                                type="button"
                                onClick={() => handleOpenEditForm(item)}
                                className="text-amber-700 dark:text-amber-200 bg-amber-100 dark:bg-amber-600/25 hover:bg-amber-200 dark:hover:bg-amber-600/40 border border-amber-200 dark:border-amber-500/40 px-2.5 py-1.5 rounded-md transition cursor-pointer inline-flex items-center gap-1"
                                title="Edit PR"
                              >
                                <Edit3 className="h-3.5 w-3.5" /> Edit
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => handlePrint(item)}
                              className="text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 px-2.5 py-1.5 rounded-md transition cursor-pointer inline-flex items-center gap-1"
                              title="Cetak PR"
                            >
                              <Printer className="h-3.5 w-3.5" /> Cetak
                            </button>

                            {canEditOrDelete && (
                              <button
                                type="button"
                                onClick={() => handleChangeStatus(item, 'APPROVED')}
                                className="text-white bg-emerald-600 hover:bg-emerald-700 px-2.5 py-1.5 rounded-md transition cursor-pointer"
                                title="Setujui PR"
                              >
                                Setujui
                              </button>
                            )}

                            {item.status === 'APPROVED' && (
                              <button
                                type="button"
                                onClick={() => handleConvertToPO(item)}
                                className="text-white bg-indigo-600 hover:bg-indigo-700 px-2.5 py-1.5 rounded-md transition cursor-pointer inline-flex items-center gap-1"
                                title="Proses ke PO"
                              >
                                <ShoppingCart className="h-3.5 w-3.5" /> PO
                              </button>
                            )}

                            {(canEditOrDelete || item.status === 'REJECTED') && (
                              <button
                                type="button"
                                onClick={() => handleDelete(item)}
                                className="text-rose-600 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/20 hover:bg-rose-100 dark:hover:bg-rose-500/35 border border-rose-200 dark:border-rose-500/30 p-1.5 rounded-md transition cursor-pointer inline-flex items-center"
                                title="Hapus PR"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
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
                Catatan History Purchase Requisition Per Bulan
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Rekap pengajuan PR otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk langsung melihat rinciannya.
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
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-sm font-semibold transition cursor-pointer"
                title={`Export rekap Excel tahun ${selectedHistoryYear}`}
              >
                <FileSpreadsheet className="h-4 w-4" />
                <span>Export Excel</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto border border-gray-200 dark:border-slate-700 rounded-xl">
            <table className="min-w-full divide-y divide-gray-200 dark:divide-slate-700">
              <thead className="bg-gray-50 dark:bg-slate-900">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Periode Bulan</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Jumlah PR</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Total Item</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Disetujui / Selesai</th>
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
                            <Calendar className="h-4 w-4 text-indigo-400" />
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
                          {rec.totalPR} Dokumen
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-slate-600 dark:text-slate-300">
                          {rec.totalItemsCount} Item
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-emerald-600 dark:text-emerald-400 font-semibold">
                          {rec.completedCount} PR
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              disabled={rec.totalPR === 0}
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
                          <td colSpan={5} className="p-4 bg-slate-50 dark:bg-slate-950/80 border-t border-indigo-500/30">
                            <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
                              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
                                <div>
                                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                                    Rincian Purchase Requisition — {rec.label}
                                  </h3>
                                  <p className="text-xs text-slate-500 dark:text-slate-400">
                                    Total {rec.totalPR} dokumen PR ({rec.totalItemsCount} item)
                                  </p>
                                </div>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={rec.totalPR === 0}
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
                                  Tidak ada catatan Purchase Requisition pada bulan {rec.label}.
                                </p>
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                                    <thead>
                                      <tr className="text-left text-xs uppercase text-slate-500 dark:text-slate-400">
                                        <th className="py-2 px-3">Tanggal</th>
                                        <th className="py-2 px-3">No. PR</th>
                                        <th className="py-2 px-3">Departemen</th>
                                        <th className="py-2 px-3">Supplier</th>
                                        <th className="py-2 px-3">Status</th>
                                        <th className="py-2 px-3 text-center">Aksi</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                      {rec.items.map((prItem, i) => (
                                        <tr key={prItem.id || prItem.prNo || i} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                          <td className="py-2 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">{extractCleanDate(prItem)}</td>
                                          <td className="py-2 px-3 font-mono font-bold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                                            {prItem.prNo}
                                          </td>
                                          <td className="py-2 px-3 text-slate-800 dark:text-white font-medium">{prItem.department}</td>
                                          <td className="py-2 px-3 text-slate-600 dark:text-slate-300">{prItem.supplierName || '-'}</td>
                                          <td className="py-2 px-3">{renderStatusBadge(prItem.status)}</td>
                                          <td className="py-2 px-3 text-center whitespace-nowrap">
                                            <div className="inline-flex items-center gap-2">
                                              <button
                                                type="button"
                                                onClick={() => setSelectedPR(prItem)}
                                                className="text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                              >
                                                <Eye className="h-3.5 w-3.5" /> Detail
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => handlePrint(prItem)}
                                                className="text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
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