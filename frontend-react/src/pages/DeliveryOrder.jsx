import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import * as XLSX from 'xlsx';
import {
  Truck, Plus, PlusCircle, ArrowLeft, Save, Trash2, Printer, Package, RefreshCw,
  Calendar, CheckCircle2, BadgeCheck, Factory, AlertTriangle, Wrench,
  List, History, ChevronRight, FileText, FileSpreadsheet, Search, Eye, X, Clock,
} from 'lucide-react';
import api, { approveDeliveryOrder } from '../services/api';
import logoPerusahaan from '../../LOGO ALDIGENS2.jpeg';
import { swalConfirm, swalError, swalSuccess, swalToast } from '../utils/swal';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';

const DO_STORAGE_KEY = 'aldigens_delivery_orders';
const SO_STORAGE_KEY = 'aldigens_sales_orders';

const INACTIVE_DO_STATUSES = ['cancelled', 'batal', 'void', 'rejected'];
const CLOSED_SO_STATUSES = [
  'diproses do', 'terkirim', 'closed', 'selesai', 'shipped',
  'delivered', 'invoiced', 'batal', 'cancelled', 'do created',
];

const normKey = (val) => String(val ?? '').trim().toLowerCase();

const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

const readCacheArray = (keys = []) => {
  for (const key of keys) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // abaikan
    }
  }
  return [];
};

const extractCleanDate = (item) => {
  const raw = String(item?.do_date || item?.date || item?.created_at || '');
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

const sortNewestDO = (list = []) =>
  [...list].sort((a, b) => {
    const dateA = new Date(a.do_date || a.date || a.created_at || 0).getTime();
    const dateB = new Date(b.do_date || b.date || b.created_at || 0).getTime();
    if (dateB !== dateA) return dateB - dateA;

    const createdA = new Date(a.created_at || 0).getTime();
    const createdB = new Date(b.created_at || 0).getTime();
    if (createdB !== createdA) return createdB - createdA;

    return Number(b.id || 0) - Number(a.id || 0);
  });

const sumDoQty = (doItem) =>
  (doItem?.items || []).reduce((sum, it) => sum + Number(it?.qty_sent ?? it?.qty ?? 0), 0);

const DO_COMPANY = {
  name: 'PT. ALDIGENS PUTERA PERSADA',
  address: ['Ruko Bekasi Mas Blok C-25', 'Jl. Jend Ahmad Yani, Margajaya', 'Bekasi Selatan - 17141'],
};
const DO_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

const dEsc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dLines = (v) => dEsc(v).replace(/\r?\n/g, '<br/>');
const dFmt = (n) => Number(n || 0).toLocaleString('id-ID', { maximumFractionDigits: 2 });

const dPrintDate = (value) => {
  if (!value) return '-';
  const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(value);
  return `${Number(m[3])} ${DO_MONTHS[Number(m[2]) - 1]} ${m[1]}`;
};

const formatShipToHtml = (rawShipTo, fallbackName, fallbackAddr) => {
  const text = String(rawShipTo || '').trim();
  if (!text) {
    const nameHtml = fallbackName ? `<div class="bold">${dEsc(fallbackName)}</div>` : '';
    const addrHtml = fallbackAddr ? `<div>${dLines(fallbackAddr)}</div>` : '';
    return nameHtml + addrHtml || '-';
  }
  const lines = text.split(/\r?\n/);
  if (lines.length === 1) return `<div class="bold">${dEsc(lines[0])}</div>`;
  return `<div class="bold">${dEsc(lines[0])}</div><div>${lines.slice(1).map(dEsc).join('<br/>')}</div>`;
};

const isValidDbId = (id) => {
  const num = Number(id);
  return Number.isInteger(num) && num > 0 && num < 2147483647;
};

const generateNextDoNumber = (existingDOs = [], dateValue = '') => {
  const dateMatch = String(dateValue || '').match(/^(\d{4})-(\d{2})/);
  const now = new Date();
  const yy = dateMatch ? dateMatch[1].slice(-2) : String(now.getFullYear()).slice(-2);
  const mm = dateMatch ? dateMatch[2] : String(now.getMonth() + 1).padStart(2, '0');
  const prefix = `${yy}${mm}`;
  const pattern = new RegExp(`^${prefix}(\\d{4})$`);

  let maxSeq = 0;
  (existingDOs || []).forEach((d) => {
    const raw = String(d?.do_number || d?.doNo || '')
      .trim()
      .replace(/^DO-?/i, '')
      .replace(/-/g, '');
    const match = raw.match(pattern);
    if (match) {
      const seq = parseInt(match[1], 10);
      if (!Number.isNaN(seq) && seq > maxSeq) maxSeq = seq;
    }
  });

  return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
};

const statusBadgeClass = (status) => {
  const s = normKey(status);
  if (s === 'ready' || s === 'shipped') {
    return 'bg-blue-500/20 text-blue-700 dark:text-blue-300 border-blue-500/30';
  }
  if (s === 'waiting production') {
    return 'bg-rose-500/20 text-rose-700 dark:text-rose-300 border-rose-500/30';
  }
  if (s === 'in production' || s === 'draft') {
    return 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/30';
  }
  if (s === 'ready to ship') {
    return 'bg-teal-500/20 text-teal-700 dark:text-teal-300 border-teal-500/30';
  }
  if (s === 'approved' || s === 'delivered') {
    return 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
  }
  if (s === 'invoiced') {
    return 'bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 border-indigo-500/30';
  }
  if (s === 'cancelled' || s === 'batal' || s === 'void' || s === 'rejected') {
    return 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-600';
  }
  return 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-600';
};

const PRINT_DO_STYLE = `
  @page { size: A4 portrait; margin: 0; }
- { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 10px; color: #000; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .page { padding: 10mm 14mm; }
  .bold { font-weight: 700; }

  .head { display: flex; justify-content: space-between; align-items: flex-start; }
  .logo { width: 62mm; height: auto; display: block; margin-bottom: 2mm; filter: brightness(1.06); }
  .co-name { font-weight: 700; }
  .co-addr { line-height: 1.35; }
  .head-right { text-align: right; padding-top: 7mm; }
  .doc-title { font-size: 17px; font-weight: 700; text-decoration: underline; letter-spacing: .4px; }
  .doc-no { font-size: 12px; font-weight: 700; margin-top: 2px; }

  .party-row { display: flex; justify-content: space-between; align-items: flex-start; margin-top: 8mm; gap: 4mm; }
  .party-col { flex: 0 0 33%; line-height: 1.4; }
  .ship-col { flex: 0 0 36%; line-height: 1.4; }
  .meta-col { flex: 0 0 29%; text-align: right; line-height: 1.75; }
  .party-label { margin-bottom: 2px; }

  .items { width: 100%; border-collapse: collapse; table-layout: fixed; margin-top: 3mm; }
  .items th { border: 1px solid #000; padding: 4px; font-weight: 700; text-align: center; background: #ececec; }
  .items td { border-left: 1px solid #000; border-right: 1px solid #000; padding: 2px 5px; vertical-align: top; word-wrap: break-word; }
  .items tr.fill td { border-bottom: 1px solid #000; }
  .items .c { text-align: center; }

  .printed-by { text-align: right; font-size: 9px; margin-top: 2px; }

  .notes-section { margin-top: 2mm; page-break-inside: avoid; }
  .notes-label { margin-bottom: 2px; }
  .notes-box { border: 1px solid #000; width: 56%; min-height: 13mm; padding: 4px 6px; line-height: 1.35; }

  .sign-row { display: flex; justify-content: space-between; margin-top: 10mm; page-break-inside: avoid; }
  .sign-col { width: 30%; text-align: center; }
  .sign-header { height: 14px; }
  .sign-space { height: 22mm; }
  .sign-line { border-top: 1px solid #000; padding-top: 3px; font-weight: 700; }
`;

function buildDeliveryOrderHtml(doData = {}, { autoPrint = false, logoUrl = '' } = {}) {
  const rawItems = doData.items || [];
  const rows = rawItems
    .map(
      (it, idx) => `
        <tr>
          <td class="c">${idx + 1}</td>
          <td>${dEsc(it.part_number || '')}</td>
          <td>${dEsc(it.description || '')}</td>
          <td class="c">${dFmt(it.qty_sent ?? it.qty ?? 0)} ${dEsc(it.unit || 'PCS')}</td>
          <td>${dEsc(it.notes || it.item_notes || '')}</td>
        </tr>`
    )
    .join('');

  const fillHeightMm = Math.max(12, 92 - rawItems.length * 6);
  const customerName = doData.customer_name || '-';
  const sentBy = doData.vehicle_number || doData.driver_name || '-';
  const warehouse = doData.warehouse || '-';

  const logoTag = logoUrl
    ? `<img class="logo" src="${dEsc(logoUrl)}" alt="PT. Aldigens Putera Persada" onerror="this.style.display='none'" />`
    : '';

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>DELIVERY ORDER ${dEsc(doData.do_number || '')}</title>
  <style>${PRINT_DO_STYLE}</style>
</head>
<body>
<div class="page">
  <div class="head">
    <div class="head-left">
      ${logoTag}
      <div class="co-name">${dEsc(DO_COMPANY.name)}</div>
      <div class="co-addr">${DO_COMPANY.address.map(dEsc).join('<br/>')}</div>
    </div>
    <div class="head-right">
      <div class="doc-title">DELIVERY ORDER</div>
      <div class="doc-no">No. ${dEsc(doData.do_number || '-')}</div>
    </div>
  </div>

  <div class="party-row">
    <div class="party-col">
      <div class="party-label">Pelanggan :</div>
      <div class="bold">${dEsc(customerName)}</div>
      <div>${dLines(doData.customer_address || '')}</div>
    </div>
    <div class="ship-col">
      <div class="party-label">Dikirim Ke :</div>
      ${formatShipToHtml(doData.delivery_address, customerName, doData.customer_address)}
    </div>
    <div class="meta-col">
      <div>Tanggal : ${dEsc(dPrintDate(doData.do_date))}</div>
      <div>Reff PO No : ${dEsc(doData.ref_po || '-')}</div>
      <div>Dikirim Oleh : ${dEsc(sentBy)}</div>
      <div>Gudang : ${dEsc(warehouse)}</div>
    </div>
  </div>

  <table class="items">
    <colgroup>
      <col style="width:5.5%" />
      <col style="width:23.5%" />
      <col style="width:38%" />
      <col style="width:12%" />
      <col style="width:21%" />
    </colgroup>
    <thead>
      <tr>
        <th>No.</th>
        <th>Kode Barang</th>
        <th>Nama Barang</th>
        <th>Qty</th>
        <th>Keterangan</th>
      </tr>
    </thead>
    <tbody>
      ${rows}
      <tr class="fill"><td style="height:${fillHeightMm}mm"></td><td></td><td></td><td></td><td></td></tr>
    </tbody>
  </table>

  <div class="printed-by">Dicetak oleh ADMIN</div>

  <div class="notes-section">
    <div class="notes-label">Keterangan :</div>
    <div class="notes-box">${dLines(doData.notes || '')}</div>
  </div>

  <div class="sign-row">
    <div class="sign-col">
      <div class="sign-header">Dikirim Oleh</div>
      <div class="sign-space"></div>
      <div class="sign-line">${dEsc(DO_COMPANY.name)}</div>
    </div>
    <div class="sign-col">
      <div class="sign-header">Diterima dan Diperiksa Oleh :</div>
      <div class="sign-space"></div>
      <div class="sign-line">${dEsc(customerName)}</div>
    </div>
    <div class="sign-col">
      <div class="sign-header">&nbsp;</div>
      <div class="sign-space"></div>
      <div class="sign-line">${dEsc(customerName)}</div>
    </div>
  </div>
</div>
${autoPrint ? '<script>window.onload = function () { window.focus(); setTimeout(function () { window.print(); }, 450); };</script>' : ''}
</body>
</html>`;
}

function exportDeliveryOrderExcelFile({
  fileName,
  recapSheetName,
  detailSheetName,
  customerSheetName,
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
    { wch: 20 },
    { wch: 20 },
  ];
  XLSX.utils.book_append_sheet(wb, wsRecap, recapSheetName);

  const detailRows = monthRecords
    .flatMap((rec) =>
      (rec.items || []).map((dItem) => ({
        'Periode Bulan': rec.label,
        Tanggal: extractCleanDate(dItem) || '-',
        'No. DO': dItem.do_number || '-',
        'Ref. SO': dItem.so_number || '-',
        'Reff PO No': dItem.ref_po || '-',
        Pelanggan: dItem.customer_name || '-',
        Gudang: dItem.warehouse || '-',
        'Dikirim Oleh': dItem.vehicle_number || dItem.driver_name || '-',
        Status: dItem.status || '-',
        'Total Qty Dikirim': sumDoQty(dItem),
        Keterangan: dItem.notes || '-',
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
      { wch: 16 },
      { wch: 16 },
      { wch: 18 },
      { wch: 28 },
      { wch: 20 },
      { wch: 18 },
      { wch: 18 },
      { wch: 18 },
      { wch: 30 },
    ]
    : [{ wch: 48 }];
  XLSX.utils.book_append_sheet(wb, wsDetail, detailSheetName);

  const customerMap = new Map();
  monthRecords.forEach((rec) => {
    (rec.items || []).forEach((dItem) => {
      const name = String(dItem.customer_name || 'Tanpa Nama Pelanggan').trim();
      const key = name.toLowerCase();
      const prev = customerMap.get(key) || {
        customerName: name,
        totalDO: 0,
        approvedDO: 0,
        totalQty: 0,
        lastDate: '',
      };
      const doDate = extractCleanDate(dItem);
      prev.totalDO += 1;
      if (['approved', 'delivered', 'invoiced'].includes(normKey(dItem.status))) {
        prev.approvedDO += 1;
      }
      prev.totalQty += sumDoQty(dItem);
      if (doDate >= prev.lastDate) prev.lastDate = doDate;
      customerMap.set(key, prev);
    });
  });

  const customerRows = Array.from(customerMap.values())
    .sort((a, b) => b.totalQty - a.totalQty)
    .map((c, idx) => ({
      No: idx + 1,
      'Nama Pelanggan': c.customerName,
      'Jumlah DO': c.totalDO,
      'Approved / Invoiced': c.approvedDO,
      'Total Qty Dikirim': c.totalQty,
      'Tanggal Terakhir': c.lastDate || '-',
    }));

  const wsCustomer = XLSX.utils.json_to_sheet(
    customerRows.length > 0 ? customerRows : [{ Info: emptyText }]
  );
  wsCustomer['!cols'] = customerRows.length > 0
    ? [
      { wch: 6 },
      { wch: 30 },
      { wch: 12 },
      { wch: 20 },
      { wch: 18 },
      { wch: 16 },
    ]
    : [{ wch: 48 }];
  XLSX.utils.book_append_sheet(wb, wsCustomer, customerSheetName);

  XLSX.writeFile(wb, fileName);
}

export default function DeliveryOrder() {
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  const [deliveryOrders, setDeliveryOrders] = useState(() =>
    sortNewestDO(readCacheArray([DO_STORAGE_KEY, 'delivery_orders']))
  );
  const [salesOrders, setSalesOrders] = useState(() =>
    readCacheArray([SO_STORAGE_KEY, 'sales_orders'])
  );
  const [loading, setLoading] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [selectedDO, setSelectedDO] = useState(null);
  const [saving, setSaving] = useState(false);
  const [approving, setApproving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const isDoNoEditedRef = useRef(false);

  const [searchTerm, setSearchTerm] = useState('');
  const [activeTab, setActiveTab] = useState('list');
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [selectedHistoryYear, setSelectedHistoryYear] = useState(currentYear);
  const [expandedHistoryMonthKey, setExpandedHistoryMonthKey] = useState(null);

  // Filter SO yang belum dibuatkan DO aktif (aturan 1 SO = 1 DO)
  const availableSalesOrders = useMemo(() => {
    const usedSoNumbers = new Set();
    const usedSoIds = new Set();

    deliveryOrders.forEach((d) => {
      const doStatus = normKey(d.status);
      if (INACTIVE_DO_STATUSES.includes(doStatus)) return;

      const soNum = normKey(d.so_number || d.ref_so || d.soNo);
      if (soNum && soNum !== '-') usedSoNumbers.add(soNum);

      const soId = Number(d.sales_order_id || 0);
      if (soId > 0) usedSoIds.add(soId);
    });

    return salesOrders.filter((so) => {
      const soStatus = normKey(so.status);
      if (CLOSED_SO_STATUSES.includes(soStatus)) return false;

      const soNum = normKey(so.so_number || so.soNo);
      const soId = Number(so.id || 0);

      if (soId > 0 && usedSoIds.has(soId)) return false;
      if (soNum && usedSoNumbers.has(soNum)) return false;

      return true;
    });
  }, [salesOrders, deliveryOrders]);

  const availableMonthOptions = useMemo(() => {
    const set = new Set();
    deliveryOrders.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) set.add(ym.key);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [deliveryOrders]);

  const filteredDeliveryOrders = useMemo(() => {
    const keyword = searchTerm.trim().toLowerCase();
    return deliveryOrders.filter((item) => {
      if (monthFilter !== 'ALL') {
        const ym = extractYearMonth(extractCleanDate(item));
        if (ym?.key !== monthFilter) return false;
      }
      if (!keyword) return true;
      return (
        String(item.do_number || '').toLowerCase().includes(keyword) ||
        String(item.customer_name || '').toLowerCase().includes(keyword) ||
        String(item.so_number || '').toLowerCase().includes(keyword) ||
        String(item.ref_po || '').toLowerCase().includes(keyword) ||
        String(item.warehouse || '').toLowerCase().includes(keyword) ||
        String(item.vehicle_number || item.driver_name || '').toLowerCase().includes(keyword)
      );
    });
  }, [deliveryOrders, monthFilter, searchTerm]);

  const pagination = usePagination(filteredDeliveryOrders, 10);

  // KPI Summary
  const completedCount = deliveryOrders.filter((d) =>
    ['approved', 'delivered', 'invoiced'].includes(normKey(d.status))
  ).length;
  const totalQtyAll = deliveryOrders.reduce((sum, d) => sum + sumDoQty(d), 0);
  const waitingProductionCount = deliveryOrders.filter(
    (d) => normKey(d.status) === 'waiting production'
  ).length;
  const inProductionCount = deliveryOrders.filter(
    (d) => normKey(d.status) === 'in production'
  ).length;
  const readyApproveCount = deliveryOrders.filter((d) =>
    ['ready', 'ready to ship', 'shipped'].includes(normKey(d.status))
  ).length;
  const pendingActionCount = waitingProductionCount + inProductionCount + readyApproveCount;

  // Rekap History Per Bulan (Januari s/d Bulan Berjalan)
  const availableYears = useMemo(() => {
    const years = new Set([currentYear]);
    deliveryOrders.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) years.add(ym.year);
    });
    return Array.from(years).sort((a, b) => b - a);
  }, [deliveryOrders, currentYear]);

  const monthlyHistoryRecords = useMemo(() => {
    const maxMonth = selectedHistoryYear === currentYear ? currentMonth : 12;
    const grouped = new Map();

    deliveryOrders.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (!ym || ym.year !== selectedHistoryYear) return;
      if (!grouped.has(ym.key)) grouped.set(ym.key, []);
      grouped.get(ym.key).push(item);
    });

    const records = [];
    for (let m = maxMonth; m >= 1; m -= 1) {
      const key = `${selectedHistoryYear}-${String(m).padStart(2, '0')}`;
      const list = grouped.get(key) || [];
      const approvedCount = list.filter((d) =>
        ['approved', 'delivered', 'invoiced'].includes(normKey(d.status))
      ).length;
      const totalQtySent = list.reduce((sum, d) => sum + sumDoQty(d), 0);

      records.push({
        key,
        month: m,
        year: selectedHistoryYear,
        label: `${MONTHS_ID[m - 1]} ${selectedHistoryYear}`,
        isPastMonth: selectedHistoryYear < currentYear || m < currentMonth,
        items: list,
        totalDO: list.length,
        approvedCount,
        totalQtySent,
      });
    }
    return records;
  }, [deliveryOrders, selectedHistoryYear, currentYear, currentMonth]);

  const handleExportYearlyExcel = () => {
    if (exporting) return;
    setExporting(true);
    try {
      const recapRows = monthlyHistoryRecords.map((rec) => ({
        'Periode Bulan': rec.label,
        'Status Periode': rec.isPastMonth ? 'Arsip Bulan Lalu' : 'Bulan Berjalan',
        'Jumlah DO': rec.totalDO,
        'Approved / Invoiced': rec.approvedCount,
        'Total Qty Dikirim': rec.totalQtySent,
      }));

      recapRows.push({
        'Periode Bulan': `TOTAL ${selectedHistoryYear}`,
        'Status Periode': '-',
        'Jumlah DO': monthlyHistoryRecords.reduce((s, r) => s + r.totalDO, 0),
        'Approved / Invoiced': monthlyHistoryRecords.reduce((s, r) => s + r.approvedCount, 0),
        'Total Qty Dikirim': monthlyHistoryRecords.reduce((s, r) => s + r.totalQtySent, 0),
      });

      exportDeliveryOrderExcelFile({
        fileName: `Rekap_Delivery_Order_${selectedHistoryYear}.xlsx`,
        recapSheetName: `Rekap ${selectedHistoryYear}`,
        detailSheetName: `Rincian DO ${selectedHistoryYear}`,
        customerSheetName: `Per Pelanggan ${selectedHistoryYear}`,
        recapRows,
        monthRecords: monthlyHistoryRecords,
        emptyText: `Belum ada data Delivery Order di tahun ${selectedHistoryYear}.`,
      });

      swalSuccess('Berhasil', `Rekap Excel tahun ${selectedHistoryYear} berhasil diunduh!`);
    } catch (err) {
      console.error('Gagal export Excel Delivery Order:', err);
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
        'Jumlah DO': rec.totalDO,
        'Approved / Invoiced': rec.approvedCount,
        'Total Qty Dikirim': rec.totalQtySent,
      }];

      const safeLabel = String(rec.label).replace(/\s+/g, '_');
      exportDeliveryOrderExcelFile({
        fileName: `Delivery_Order_${safeLabel}.xlsx`,
        recapSheetName: 'Rekap',
        detailSheetName: 'Rincian DO',
        customerSheetName: 'Per Pelanggan',
        recapRows,
        monthRecords: [rec],
        emptyText: `Belum ada data Delivery Order pada bulan ${rec.label}.`,
      });

      swalSuccess('Berhasil', `Excel ${rec.label} berhasil diunduh!`);
    } catch (err) {
      console.error('Gagal export Excel bulanan Delivery Order:', err);
      swalError('Gagal Export Excel', err.message || 'Terjadi kesalahan saat membuat file Excel.');
    } finally {
      setExporting(false);
    }
  };

  const [formData, setFormData] = useState(() => {
    const today = new Date().toISOString().split('T')[0];
    return {
      sales_order_id: '',
      do_number: generateNextDoNumber(deliveryOrders, today),
      do_date: today,
      ref_po: '',
      vehicle_number: '',
      warehouse: 'GUDANG ELECTRICAL',
      customer_name: '',
      customer_address: '',
      delivery_address: '',
      notes: '',
      tax_percentage: 0,
      items: [],
    };
  });

  useEffect(() => {
    if (!isCreating || isDoNoEditedRef.current) return;
    const nextNo = generateNextDoNumber(deliveryOrders, formData.do_date);
    setFormData((prev) => (prev.do_number === nextNo ? prev : { ...prev, do_number: nextNo }));
  }, [isCreating, deliveryOrders, formData.do_date]);

  const formatDate = (val) => {
    if (!val) return '-';
    const match = String(val).match(/^(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : String(val);
  };

  const fetchDOs = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await api.get('/delivery-orders', { timeout: 8000 });
      const rawApi = res.data?.data?.data || res.data?.data || res.data || [];
      const apiData = Array.isArray(rawApi) ? rawApi : [];

      const localSaved = readCacheArray([DO_STORAGE_KEY, 'delivery_orders']);
      const localMap = new Map(
        localSaved
          .filter((item) => item?.do_number)
          .map((item) => [item.do_number, item])
      );

      const mergedMap = new Map();
      apiData.forEach((apiItem) => {
        if (!apiItem?.do_number) return;
        const localMatch = localMap.get(apiItem.do_number);
        mergedMap.set(apiItem.do_number, {
          ...(localMatch || {}),
          ...apiItem,
          customer_address: apiItem.customer_address || apiItem.sales_order?.customer_address || localMatch?.customer_address || '',
          warehouse: apiItem.warehouse || localMatch?.warehouse || 'GUDANG ELECTRICAL',
          tax_percentage: localMatch?.tax_percentage ?? apiItem.tax_percentage ?? 0,
          items: (apiItem.items && apiItem.items.length ? apiItem.items : localMatch?.items || []).map((it, idx) => ({
            ...(localMatch?.items?.[idx] || {}),
            ...it,
            notes: it.notes || localMatch?.items?.[idx]?.notes || '',
          })),
        });
      });

      const mergedList = sortNewestDO(Array.from(mergedMap.values()));
      setDeliveryOrders(mergedList);
      localStorage.setItem(DO_STORAGE_KEY, JSON.stringify(mergedList));

      setSelectedDO((prev) => {
        if (!prev) return null;
        return mergedList.find((d) => d.do_number === prev.do_number || (d.id && prev.id && d.id === prev.id)) || null;
      });
    } catch (err) {
      console.error('Gagal memuat Delivery Order dari server:', err.response?.data || err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchSOs = useCallback(async () => {
    try {
      const res = await api.get('/sales-orders', { timeout: 8000 });
      const rawSO = res.data?.data?.data || res.data?.data || res.data || [];
      const apiSOs = Array.isArray(rawSO) ? rawSO : [];

      if (apiSOs.length > 0) {
        setSalesOrders(apiSOs);
        localStorage.setItem(SO_STORAGE_KEY, JSON.stringify(apiSOs));
      }
    } catch (err) {
      console.error('Gagal memuat Sales Order untuk DO:', err.response?.data || err.message);
    }
  }, []);

  useEffect(() => {
    fetchDOs();
    fetchSOs();
  }, [fetchDOs, fetchSOs]);

  const handleSelectSO = (soId) => {
    setFormData((prev) => ({ ...prev, sales_order_id: soId, ref_po: '', items: [] }));
    if (!soId) return;

    const so = availableSalesOrders.find(
      (s) =>
        String(s.id) === String(soId) ||
        String(s.soNo) === String(soId) ||
        String(s.so_number) === String(soId)
    );
    if (!so) return;

    const custName = so.customer_name || so.customer || '';
    const custAddr = so.customer_address || so.address || '';
    const shipTo = so.delivery_address || so.shipTo || [custName, custAddr].filter(Boolean).join('\n');
    const hasTax = Number(so.tax_amount || 0) > 0 || (so.items || []).some((x) => String(x.tax_code || '').toUpperCase() === 'T');

    const items = (so.items || []).map((it) => ({
      sales_order_item_id: isValidDbId(it.id) ? Number(it.id) : null,
      product_id: isValidDbId(it.product_id) ? Number(it.product_id) : null,
      part_number: it.part_number || it.code || it.inventory_part_number || '',
      description: it.description || it.name || '-',
      qty_sent: Number(it.qty || it.qty_sent || 1),
      unit: it.unit || 'PCS',
      unit_price: Number(it.unit_price ?? it.price ?? 0),
      tax_code: it.tax_code || '',
      notes: it.notes || it.keterangan || '',
    }));

    setFormData((prev) => ({
      ...prev,
      sales_order_id: soId,
      ref_po: so.client_po_number || so.refPo || so.reff_po || so.customer_po || '',
      customer_name: custName,
      customer_address: custAddr,
      delivery_address: shipTo,
      vehicle_number: so.delivery_by || so.sentBy || prev.vehicle_number,
      warehouse: so.warehouse || prev.warehouse || 'GUDANG ELECTRICAL',
      notes: so.notes || prev.notes,
      tax_percentage: hasTax ? Number(so.tax_percentage || 11) : 0,
      items: items.length
        ? items
        : [{ part_number: '', description: '-', qty_sent: 1, unit: 'PCS', unit_price: 0, tax_code: '', notes: '' }],
    }));
  };

  const handleItemChange = (index, field, value) => {
    setFormData((prev) => {
      const items = [...prev.items];
      items[index] = {
        ...items[index],
        [field]: field === 'qty_sent' ? Number(value) : value,
      };
      return { ...prev, items };
    });
  };

  const handleAddItem = () => {
    setFormData((prev) => ({
      ...prev,
      items: [
        ...prev.items,
        { part_number: '', description: '', qty_sent: 1, unit: 'PCS', unit_price: 0, tax_code: '', notes: '' },
      ],
    }));
  };

  const handleRemoveItem = (index) => {
    setFormData((prev) => ({
      ...prev,
      items: prev.items.filter((_, i) => i !== index),
    }));
  };

  const resetForm = (sourceDOs = deliveryOrders) => {
    isDoNoEditedRef.current = false;
    const today = new Date().toISOString().split('T')[0];
    setFormData({
      sales_order_id: '',
      do_number: generateNextDoNumber(sourceDOs, today),
      do_date: today,
      ref_po: '',
      vehicle_number: '',
      warehouse: 'GUDANG ELECTRICAL',
      customer_name: '',
      customer_address: '',
      delivery_address: '',
      notes: '',
      tax_percentage: 0,
      items: [],
    });
    setError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.sales_order_id) {
      setError('Pilih Sales Order terlebih dahulu.');
      return;
    }
    if (formData.items.length === 0) {
      setError('Minimal ada 1 barang yang dikirim.');
      return;
    }
    setSaving(true);
    setError('');

    const sanitizedItems = formData.items.map((it) => ({
      ...(isValidDbId(it.sales_order_item_id) ? { sales_order_item_id: Number(it.sales_order_item_id) } : {}),
      ...(isValidDbId(it.product_id) ? { product_id: Number(it.product_id) } : {}),
      part_number: it.part_number || '',
      description: it.description || '-',
      qty_sent: Math.max(1, Math.round(Number(it.qty_sent || 1))),
      unit: it.unit || 'PCS',
      unit_price: Number(it.unit_price || 0),
      tax_code: it.tax_code || '',
      notes: it.notes || '',
    }));

    const matchedSO = salesOrders.find(
      (s) =>
        String(s.id) === String(formData.sales_order_id) ||
        String(s.soNo) === String(formData.sales_order_id) ||
        String(s.so_number) === String(formData.sales_order_id)
    );

    const cleanDoNumber = formData.do_number.trim() || generateNextDoNumber(deliveryOrders, formData.do_date);

    const payload = {
      sales_order_id: matchedSO && isValidDbId(matchedSO.id) ? Number(matchedSO.id) : null,
      so_number: matchedSO?.so_number || matchedSO?.soNo || String(formData.sales_order_id),
      do_number: cleanDoNumber,
      do_date: formData.do_date,
      ref_po: formData.ref_po,
      vehicle_number: formData.vehicle_number,
      driver_name: formData.vehicle_number,
      warehouse: formData.warehouse,
      customer_name: formData.customer_name,
      customer_address: formData.customer_address,
      delivery_address: formData.delivery_address,
      notes: formData.notes,
      items: sanitizedItems,
    };

    try {
      const response = await api.post('/delivery-orders', payload, { timeout: 10000 });
      const apiCreated = response.data?.data || {};
      const serverMessage = response.data?.message || 'Surat Jalan berhasil dibuat.';

      const createdDO = {
        ...payload,
        ...apiCreated,
        created_at: apiCreated.created_at || new Date().toISOString(),
        status: apiCreated.status || 'Ready',
        customer_address: formData.customer_address,
        warehouse: formData.warehouse,
        tax_percentage: formData.tax_percentage ?? 0,
        items: (apiCreated.items && apiCreated.items.length ? apiCreated.items : sanitizedItems).map((it, idx) => ({
          ...(sanitizedItems[idx] || {}),
          ...it,
          notes: sanitizedItems[idx]?.notes || it.notes || '',
        })),
      };

      const existing = readCacheArray([DO_STORAGE_KEY]).filter(
        (d) => d.do_number !== createdDO.do_number
      );
      const updatedList = sortNewestDO([createdDO, ...existing]);
      localStorage.setItem(DO_STORAGE_KEY, JSON.stringify(updatedList));
      setDeliveryOrders(updatedList);

      if (matchedSO) {
        const targetSoNum = normKey(matchedSO.so_number || matchedSO.soNo);
        const updatedSOs = salesOrders.map((so) =>
          (matchedSO.id && so.id === matchedSO.id) || (targetSoNum && normKey(so.so_number || so.soNo) === targetSoNum)
            ? { ...so, status: 'Diproses DO' }
            : so
        );
        setSalesOrders(updatedSOs);
        localStorage.setItem(SO_STORAGE_KEY, JSON.stringify(updatedSOs));
      }

      setSuccessMsg(serverMessage);
      swalToast(serverMessage, createdDO.status === 'Waiting Production' ? 'warning' : 'success');
      setIsCreating(false);
      setActiveTab('list');
      resetForm(updatedList);
      fetchDOs(true);
      fetchSOs();
      setTimeout(() => setSuccessMsg(''), 4000);
    } catch (err) {
      console.error('GAGAL SIMPAN DO:', err.response?.data || err.message);
      const serverMsg =
        err.response?.data?.message ||
        (err.response?.data?.errors ? Object.values(err.response.data.errors).flat().join(', ') : null) ||
        err.message;
      setError('Gagal menyimpan Delivery Order ke server: ' + serverMsg);
      swalError('Gagal Menyimpan DO', serverMsg);

      if (err.response?.status === 422) {
        fetchDOs(true);
        fetchSOs();
      }
    } finally {
      setSaving(false);
    }
  };

  const updateDoStatusLocally = (doNumber, newStatus) => {
    setDeliveryOrders((prev) =>
      prev.map((d) => (d.do_number === doNumber ? { ...d, status: newStatus } : d))
    );
    if (selectedDO && selectedDO.do_number === doNumber) {
      setSelectedDO((prev) => ({ ...prev, status: newStatus }));
    }
    const updatedLocal = readCacheArray([DO_STORAGE_KEY]).map((d) =>
      d.do_number === doNumber ? { ...d, status: newStatus } : d
    );
    localStorage.setItem(DO_STORAGE_KEY, JSON.stringify(updatedLocal));
  };

  const handleCreateWO = async (doData) => {
    const ok = await swalConfirm({
      title: 'Terbitkan Work Order?',
      text: `Stok gudang tidak cukup. Terbitkan Surat Perintah Kerja (WO) ke Manufaktur untuk pesanan ${doData.so_number}?`,
      confirmText: 'Ya, Buat WO',
      cancelText: 'Batal',
      icon: 'warning',
    });
    if (!ok) return;

    try {
      const newWO = {
        id: Date.now(),
        wo_number: `WO-MFG-${Math.floor(1000 + Math.random() * 9000)}`,
        wo_date: new Date().toISOString().split('T')[0],
        ref_do: doData.do_number,
        ref_so: doData.so_number,
        customer_name: doData.customer_name,
        status: 'Draft',
        items: doData.items.map((it) => ({
          part_number: it.part_number,
          description: it.description,
          target_qty: it.qty_sent,
          unit: it.unit,
        })),
      };

      const existingWO = readCacheArray(['aldigens_work_orders']);
      localStorage.setItem('aldigens_work_orders', JSON.stringify([newWO, ...existingWO]));

      try {
        await api.post('/work-orders', newWO);
      } catch {
        // jika endpoint work-orders belum tersedia, tetap lanjutkan
      }

      swalToast(`Work Order ${newWO.wo_number} berhasil dikirim ke Pabrik!`, 'success');
      updateDoStatusLocally(doData.do_number, 'In Production');
    } catch {
      swalError('Gagal', 'Sistem gagal meneruskan perintah ke Manufaktur.');
    }
  };

  const simulateProductionFinish = (doData) => {
    swalToast('Simulasi: Produksi selesai. Barang disetor ke Gudang!', 'success');
    updateDoStatusLocally(doData.do_number, 'Ready to Ship');
  };

  const handleApprove = async (doData) => {
    const ok = await swalConfirm({
      title: 'Approve Delivery Order?',
      text: `DO "${doData.do_number || '-'}" akan disetujui dan stok Inventory otomatis berkurang sesuai barang yang dikirim.`,
      confirmText: 'Ya, Approve',
      cancelText: 'Batal',
      icon: 'question',
    });
    if (!ok) return;

    setApproving(true);
    try {
      let targetId = isValidDbId(doData.id) ? Number(doData.id) : null;

      if (!targetId) {
        const listRes = await api.get('/delivery-orders');
        const rows = listRes.data?.data?.data || listRes.data?.data || listRes.data || [];
        const foundInApi = (Array.isArray(rows) ? rows : []).find(
          (item) => item.do_number === doData.do_number
        );
        if (foundInApi && isValidDbId(foundInApi.id)) {
          targetId = Number(foundInApi.id);
        }
      }

      if (!targetId) {
        swalError(
          'DO Belum Tersimpan di Server',
          'Data Delivery Order ini belum memiliki ID valid di database. Silakan refresh data terlebih dahulu.'
        );
        return;
      }

      const approveRes = await approveDeliveryOrder(targetId);
      const msg = approveRes?.data?.message || 'Delivery Order berhasil di-approve. Stok Inventory berkurang.';
      swalToast(msg, 'success');

      updateDoStatusLocally(doData.do_number, 'Approved');
      fetchDOs(true);
      fetchSOs();
    } catch (err) {
      console.error('GAGAL APPROVE DO:', err.response?.data || err.message);
      const serverMsg = err.response?.data?.message || err.message;
      swalError('Gagal Approve', `Pesan Server: ${serverMsg}`);
    } finally {
      setApproving(false);
    }
  };

  const printSuratJalan = (doData) => {
    if (!doData) return;

    const logoUrl = new URL(logoPerusahaan, window.location.href).href;
    const htmlContent = buildDeliveryOrderHtml(doData, { autoPrint: false, logoUrl });

    const oldFrame = document.getElementById('print-do-frame');
    if (oldFrame) oldFrame.remove();

    const iframe = document.createElement('iframe');
    iframe.id = 'print-do-frame';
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

  return (
    <div className="p-6 bg-white dark:bg-slate-800 rounded-lg shadow space-y-5">
      {!isCreating && !selectedDO && (
        <>
          {/* KPI Summary Cards & Search Bar */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Total Surat Jalan
                </span>
                <Truck className="h-5 w-5 text-blue-500 dark:text-blue-400" />
              </div>
              <div className="mt-2">
                <p className="text-2xl font-bold text-blue-600 dark:text-blue-400">
                  {deliveryOrders.length} DO
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {completedCount} Approved / Invoiced • {totalQtyAll.toLocaleString('id-ID')} Unit/Pcs
                </p>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Menunggu Produksi / Approve
                </span>
                <Clock className="h-5 w-5 text-amber-400" />
              </div>
              <div className="mt-2">
                <p className="text-2xl font-bold text-amber-500 dark:text-amber-400">
                  {pendingActionCount} DO
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {waitingProductionCount} Waiting Production • {readyApproveCount} Siap Approve
                </p>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-center">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                Cari No. DO / Pelanggan / Ref. SO / PO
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
                  placeholder="Ketik No. DO, Pelanggan, SO, PO..."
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
                <span>Daftar Delivery Order</span>
                <span className="ml-1 px-2 py-0.5 text-xs rounded-full bg-black/20">
                  {filteredDeliveryOrders.length}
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
                onClick={() => {
                  fetchDOs(false);
                  fetchSOs();
                }}
                className="p-2 rounded-lg bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
                title="Muat ulang data dari server"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>

              <button
                type="button"
                onClick={() => {
                  resetForm(deliveryOrders);
                  fetchDOs(true);
                  fetchSOs();
                  setIsCreating(true);
                }}
                className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-medium flex items-center space-x-2 transition cursor-pointer"
              >
                <PlusCircle className="h-4 w-4" />
                <span>Buat Surat Jalan</span>
              </button>
            </div>
          </div>
        </>
      )}

      {successMsg && (
        <div className="bg-emerald-500/15 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-sm px-4 py-3 rounded-lg flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 flex-shrink-0" /> {successMsg}
        </div>
      )}
      {error && (
        <div className="bg-rose-500/15 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-sm px-4 py-3 rounded-lg">
          {error}
        </div>
      )}

      {/* ---------- FORM INPUT DELIVERY ORDER ---------- */}
      {isCreating ? (
        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-gray-200 dark:border-slate-700 pb-4">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setIsCreating(false)}
                className="p-2 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg transition cursor-pointer"
              >
                <ArrowLeft className="h-5 w-5 text-slate-500 dark:text-slate-300" />
              </button>
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  Formulir Delivery Order Baru
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Isi sesuai format Surat Jalan (Pelanggan, Dikirim Ke, Reff PO, Gudang, dan Rincian Barang).
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="px-3 py-1 bg-blue-500/15 border border-blue-500/30 text-blue-600 dark:text-blue-400 rounded-full text-xs font-mono font-bold">
                {formData.do_number}
              </span>
              <button
                type="submit"
                disabled={saving}
                className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white px-5 py-2 rounded-lg text-sm font-medium transition cursor-pointer"
              >
                {saving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                <span>{saving ? 'Menyimpan...' : 'Simpan DO'}</span>
              </button>
            </div>
          </div>

          <div className="space-y-5 bg-slate-50 dark:bg-slate-900/70 p-5 rounded-xl border border-slate-200 dark:border-slate-700">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Referensi Sales Order <span className="text-rose-500">*</span>
                </label>
                <select
                  required
                  value={formData.sales_order_id}
                  onChange={(e) => handleSelectSO(e.target.value)}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
                >
                  <option value="">
                    {availableSalesOrders.length === 0
                      ? '-- Semua SO sudah dibuatkan DO --'
                      : '-- Pilih SO --'}
                  </option>
                  {availableSalesOrders.map((so) => {
                    const soNum = so.so_number || so.soNo || so.id;
                    const custName = so.customer_name || so.customer || '';
                    return (
                      <option key={so.id || soNum} value={soNum}>
                        {soNum} {custName ? `- ${custName}` : ''}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  No. Delivery Order <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="26120001"
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm font-mono font-semibold text-blue-600 dark:text-blue-400 outline-none focus:border-blue-500"
                  value={formData.do_number}
                  onChange={(e) => {
                    isDoNoEditedRef.current = true;
                    setFormData((prev) => ({ ...prev, do_number: e.target.value }));
                  }}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Tanggal <span className="text-rose-500">*</span>
                </label>
                <input
                  type="date"
                  required
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                  value={formData.do_date}
                  onChange={(e) => {
                    const newDate = e.target.value;
                    setFormData((prev) => ({
                      ...prev,
                      do_date: newDate,
                      ...(isDoNoEditedRef.current
                        ? {}
                        : { do_number: generateNextDoNumber(deliveryOrders, newDate) }),
                    }));
                  }}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold uppercase text-blue-600 dark:text-blue-400 mb-1.5">
                  Reff PO No
                </label>
                <input
                  type="text"
                  placeholder="4600019767"
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-blue-400 dark:border-blue-500/60 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                  value={formData.ref_po}
                  onChange={(e) => setFormData({ ...formData, ref_po: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Dikirim Oleh (No. Kendaraan / Kurir)
                </label>
                <input
                  type="text"
                  placeholder="B 1234 SZT"
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                  value={formData.vehicle_number}
                  onChange={(e) => setFormData({ ...formData, vehicle_number: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Gudang
                </label>
                <input
                  type="text"
                  list="warehouse-options"
                  placeholder="GUDANG ELECTRICAL"
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                  value={formData.warehouse}
                  onChange={(e) => setFormData({ ...formData, warehouse: e.target.value })}
                />
                <datalist id="warehouse-options">
                  <option value="GUDANG ELECTRICAL" />
                  <option value="GUDANG UTAMA" />
                  <option value="GUDANG MECHANICAL" />
                </datalist>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                    Pelanggan (Nama Perusahaan) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="PT. UNITED TRACTORS Tbk"
                    className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                    value={formData.customer_name}
                    onChange={(e) => setFormData({ ...formData, customer_name: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                    Alamat Pelanggan
                  </label>
                  <textarea
                    rows={3}
                    placeholder={'Jl. Raya Bekasi Km.22\nCakung, Jakarta Timur\nJAKARTA 13910'}
                    className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 resize-none"
                    value={formData.customer_address}
                    onChange={(e) => setFormData({ ...formData, customer_address: e.target.value })}
                  />
                </div>
              </div>

              <div className="flex flex-col">
                <div className="flex justify-between items-center mb-1.5">
                  <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300">
                    Dikirim Ke (Tujuan Pengiriman) <span className="text-rose-500">*</span>
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setFormData((prev) => ({
                        ...prev,
                        delivery_address: [prev.customer_name, prev.customer_address].filter(Boolean).join('\n'),
                      }))
                    }
                    className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    Salin dari Pelanggan
                  </button>
                </div>
                <textarea
                  rows={6}
                  required
                  placeholder={'PT. UNITED TRACTORS Tbk\nJl. Raya Bekasi Km.22\nCakung, Jakarta Timur\nJAKARTA 13910 021-24579999'}
                  className="w-full flex-1 px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 resize-none"
                  value={formData.delivery_address}
                  onChange={(e) => setFormData({ ...formData, delivery_address: e.target.value })}
                />
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <div className="flex justify-between items-center">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-2">
                <Package className="w-4 h-4 text-blue-500 dark:text-blue-400" />
                Rincian Barang (Tanpa Harga)
              </h3>
              <button
                type="button"
                onClick={handleAddItem}
                className="flex items-center gap-1.5 bg-slate-800 dark:bg-slate-700 hover:bg-slate-700 dark:hover:bg-slate-600 text-white text-xs font-semibold px-3.5 py-2 rounded-lg transition cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Tambah Baris
              </button>
            </div>

            {formData.items.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-900/60 border border-dashed border-slate-300 dark:border-slate-600 rounded-xl p-6 text-center">
                Pilih Sales Order di atas untuk memuat daftar barang secara otomatis.
              </p>
            ) : (
              <div className="border border-gray-200 dark:border-slate-700 rounded-xl overflow-x-auto">
                <table className="w-full text-left text-sm whitespace-nowrap">
                  <thead className="bg-gray-50 dark:bg-slate-900 text-gray-500 dark:text-slate-400 text-xs uppercase font-medium">
                    <tr>
                      <th className="px-4 py-3 w-12 text-center">#</th>
                      <th className="px-4 py-3 min-w-[180px]">Kode Barang</th>
                      <th className="px-4 py-3 min-w-[240px]">Nama Barang</th>
                      <th className="px-4 py-3 w-24 text-center">Qty</th>
                      <th className="px-4 py-3 w-24 text-center">Satuan</th>
                      <th className="px-4 py-3 min-w-[180px]">Keterangan Item</th>
                      <th className="px-4 py-3 w-16 text-center">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200 dark:divide-slate-700 bg-white dark:bg-slate-800">
                    {formData.items.map((item, index) => (
                      <tr key={index} className="hover:bg-slate-50 dark:hover:bg-slate-700/30">
                        <td className="px-4 py-3 text-center text-slate-400 font-medium text-xs">
                          {index + 1}
                        </td>
                        <td className="px-4 py-3">
                          <input
                            type="text"
                            placeholder="A_FE6KG1PCE_KCME"
                            className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg text-sm font-mono text-slate-900 dark:text-white outline-none focus:border-blue-500"
                            value={item.part_number}
                            onChange={(e) => handleItemChange(index, 'part_number', e.target.value)}
                          />
                        </td>
                        <td className="px-4 py-3">
                          <input
                            type="text"
                            required
                            placeholder="FIRE EXTINGUISHER 6 KG 1 PCS"
                            className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                            value={item.description}
                            onChange={(e) => handleItemChange(index, 'description', e.target.value)}
                          />
                        </td>
                        <td className="px-4 py-3">
                          <input
                            type="number"
                            min="1"
                            required
                            className="w-full px-2 py-1.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-center text-slate-900 dark:text-white outline-none focus:border-blue-500"
                            value={item.qty_sent}
                            onChange={(e) => handleItemChange(index, 'qty_sent', e.target.value)}
                          />
                        </td>
                        <td className="px-4 py-3">
                          <input
                            type="text"
                            placeholder="SET"
                            className="w-full px-2 py-1.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-center uppercase text-slate-900 dark:text-white outline-none focus:border-blue-500"
                            value={item.unit}
                            onChange={(e) => handleItemChange(index, 'unit', e.target.value)}
                          />
                        </td>
                        <td className="px-4 py-3">
                          <input
                            type="text"
                            placeholder="Opsional"
                            className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                            value={item.notes || ''}
                            onChange={(e) => handleItemChange(index, 'notes', e.target.value)}
                          />
                        </td>
                        <td className="px-4 py-3 text-center">
                          {formData.items.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveItem(index)}
                              className="p-1.5 text-rose-500 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/20 rounded-lg transition cursor-pointer"
                              title="Hapus Baris"
                            >
                              <Trash2 className="w-4 h-4" />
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

          <div className="bg-slate-50 dark:bg-slate-900/70 p-5 rounded-xl border border-slate-200 dark:border-slate-700">
            <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
              Keterangan (Kotak Catatan Bawah Surat Jalan)
            </label>
            <textarea
              rows={2}
              placeholder="Contoh: SPK 1X GD535 SN J10450"
              className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 resize-none"
              value={formData.notes}
              onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
            />
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-gray-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setIsCreating(false)}
              className="px-4 py-2 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg text-sm font-medium transition cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white px-5 py-2 rounded-lg text-sm font-medium transition cursor-pointer"
            >
              {saving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>{saving ? 'Menyimpan...' : 'Simpan DO'}</span>
            </button>
          </div>
        </form>
      ) : selectedDO ? (
        /* ---------- DETAIL DELIVERY ORDER ---------- */
        <div className="space-y-5">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center border-b border-gray-200 dark:border-slate-700 pb-4 gap-4">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setSelectedDO(null)}
                className="p-2 rounded-lg bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  Detail Delivery Order —{' '}
                  <span className="font-mono text-blue-600 dark:text-blue-400">
                    {selectedDO.do_number}
                  </span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                  <Calendar className="w-3.5 h-3.5" /> Tanggal: {formatDate(selectedDO.do_date)} | Ref. SO: {selectedDO.so_number || '-'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${statusBadgeClass(selectedDO.status)}`}>
                {selectedDO.status}
              </span>

              {selectedDO.status === 'Waiting Production' && (
                <button
                  type="button"
                  onClick={() => handleCreateWO(selectedDO)}
                  className="flex items-center gap-1.5 bg-rose-600 hover:bg-rose-700 text-white px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer"
                >
                  <Factory className="w-3.5 h-3.5" /> Buat Work Order (WO)
                </button>
              )}

              {selectedDO.status === 'In Production' && (
                <>
                  <button
                    type="button"
                    disabled
                    className="flex items-center gap-1.5 bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-not-allowed"
                  >
                    <Wrench className="w-3.5 h-3.5" /> Sedang Dirakit...
                  </button>
                  <button
                    type="button"
                    onClick={() => simulateProductionFinish(selectedDO)}
                    className="flex items-center gap-1.5 bg-slate-800 dark:bg-slate-700 hover:bg-slate-700 dark:hover:bg-slate-600 text-white px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer"
                    title="Simulasi penyelesaian produksi"
                  >
                    (Simulasi: Produksi Selesai)
                  </button>
                </>
              )}

              {['Ready', 'Ready to Ship', 'Shipped'].includes(selectedDO.status) && (
                <button
                  type="button"
                  disabled={approving}
                  onClick={() => handleApprove(selectedDO)}
                  className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer"
                >
                  <BadgeCheck className="w-3.5 h-3.5" /> {approving ? 'Memproses...' : 'Approve DO'}
                </button>
              )}

              <button
                type="button"
                onClick={() => printSuratJalan(selectedDO)}
                className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-600 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" /> Cetak Delivery Order
              </button>
            </div>
          </div>

          {selectedDO.status === 'Waiting Production' && (
            <div className="bg-rose-500/15 border border-rose-500/30 text-rose-700 dark:text-rose-300 p-4 rounded-xl flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-500 dark:text-rose-400 mt-0.5 flex-shrink-0" />
              <div>
                <h4 className="font-bold text-sm">Stok Gudang Tidak Mencukupi!</h4>
                <p className="text-xs mt-1 opacity-90">
                  Delivery Order ini ditahan sementara. Silakan terbitkan Work Order (WO) agar bagian pabrik segera memproduksi barang pesanan ini.
                </p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 bg-slate-50 dark:bg-slate-900/70 p-5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm">
            <div>
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase mb-1">
                Pelanggan
              </p>
              <p className="font-bold text-slate-900 dark:text-white text-base">
                {selectedDO.customer_name}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-line mt-1">
                {selectedDO.customer_address || '-'}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase mb-1">
                Dikirim Ke
              </p>
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-pre-line">
                {selectedDO.delivery_address || '-'}
              </p>
            </div>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase">
                    Reff PO No
                  </p>
                  <p className="font-mono font-semibold text-blue-600 dark:text-blue-400 mt-0.5">
                    {selectedDO.ref_po || '-'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase">
                    Ref. SO
                  </p>
                  <p className="font-mono font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                    {selectedDO.so_number || '-'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase">
                    Dikirim Oleh
                  </p>
                  <p className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                    {selectedDO.vehicle_number || selectedDO.driver_name || '-'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase">
                    Gudang
                  </p>
                  <p className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                    {selectedDO.warehouse || '-'}
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto border border-gray-200 dark:border-slate-700 rounded-xl">
            <table className="min-w-full divide-y divide-gray-200 dark:divide-slate-700">
              <thead className="bg-gray-50 dark:bg-slate-900">
                <tr>
                  <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider w-14">No.</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider w-48">Kode Barang</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Nama Barang</th>
                  <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider w-32">Qty</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider w-56">Keterangan</th>
                </tr>
              </thead>
              <tbody className="bg-white dark:bg-slate-800 divide-y divide-gray-200 dark:divide-slate-700 text-sm">
                {(selectedDO.items || []).length === 0 ? (
                  <tr>
                    <td colSpan="5" className="px-6 py-10 text-center text-slate-500 dark:text-slate-400">
                      Tidak ada item pengiriman.
                    </td>
                  </tr>
                ) : (
                  selectedDO.items.map((it, idx) => (
                    <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition">
                      <td className="px-4 py-3 text-center text-slate-500 dark:text-slate-400 font-semibold">{idx + 1}</td>
                      <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-300">{it.part_number || '-'}</td>
                      <td className="px-4 py-3 font-medium text-slate-800 dark:text-slate-100">{it.description}</td>
                      <td className="px-4 py-3 text-center font-bold text-slate-900 dark:text-white">{it.qty_sent} {it.unit || 'PCS'}</td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{it.notes || '-'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>

            <div className="bg-slate-50 dark:bg-slate-900/80 border-t border-gray-200 dark:border-slate-700 px-5 py-3 flex justify-end items-center gap-4 text-sm">
              <span className="font-semibold text-slate-500 dark:text-slate-400">Total Qty Dikirim:</span>
              <span className="font-extrabold text-blue-600 dark:text-blue-400 text-base">
                {sumDoQty(selectedDO).toLocaleString('id-ID')} Unit/Pcs
              </span>
            </div>
          </div>

          {selectedDO.notes && (
            <div className="bg-slate-50 dark:bg-slate-900/70 p-4 rounded-xl border border-slate-200 dark:border-slate-700">
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase mb-1">
                Keterangan
              </p>
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200 whitespace-pre-line">
                {selectedDO.notes}
              </p>
            </div>
          )}
        </div>
      ) : activeTab === 'list' ? (
        /* ---------- TAB 1: TABEL DAFTAR UTAMA ---------- */
        <div>
          <div className="flex justify-between items-center mb-3">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              {monthFilter === 'ALL'
                ? 'Semua Delivery Order'
                : `Delivery Order Bulan ${formatMonthLabel(monthFilter)}`}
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
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">No. DO / Pelanggan</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Ref. SO</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Reff PO No</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Tanggal</th>
                  <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Status</th>
                  <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Aksi</th>
                </tr>
              </thead>
              <tbody className="bg-white dark:bg-slate-800 divide-y divide-gray-200 dark:divide-slate-700">
                {loading && deliveryOrders.length === 0 ? (
                  <tr>
                    <td colSpan="6" className="px-6 py-8 text-center text-sm text-slate-400">
                      <RefreshCw className="h-4 w-4 animate-spin inline mr-2" /> Memuat data Delivery Order...
                    </td>
                  </tr>
                ) : filteredDeliveryOrders.length === 0 ? (
                  <tr>
                    <td colSpan="6" className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                      <div className="flex flex-col items-center justify-center space-y-2">
                        <Truck className="w-10 h-10 text-slate-400 dark:text-slate-500" />
                        <p className="font-medium">
                          {searchTerm
                            ? `Tidak ada Delivery Order yang cocok dengan "${searchTerm}".`
                            : 'Belum ada Surat Jalan yang diterbitkan.'}
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  pagination.paginatedItems.map((d, index) => (
                    <tr
                      key={d.id || d.do_number || index}
                      className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition"
                    >
                      <td className="px-6 py-4 whitespace-nowrap text-sm">
                        <div className="font-mono font-bold text-blue-600 dark:text-blue-400">
                          {d.do_number}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {d.customer_name}
                        </div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-mono text-slate-600 dark:text-slate-300">
                        {d.so_number || '-'}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-mono text-blue-600 dark:text-blue-400">
                        {d.ref_po || '-'}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500 dark:text-slate-300">
                        {formatDate(d.do_date)}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-center text-sm">
                        <span className={`px-2.5 py-1 rounded-full text-xs font-semibold border inline-flex items-center gap-1 w-max ${statusBadgeClass(d.status)}`}>
                          {d.status}
                        </span>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-center text-xs font-medium">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedDO(d)}
                            className="text-indigo-700 dark:text-indigo-200 bg-indigo-100 dark:bg-indigo-600/30 hover:bg-indigo-200 dark:hover:bg-indigo-600/50 border border-indigo-200 dark:border-indigo-500/40 px-2.5 py-1.5 rounded-md transition cursor-pointer inline-flex items-center gap-1"
                            title="Lihat Detail Delivery Order"
                          >
                            <Eye className="h-3.5 w-3.5" /> Detail
                          </button>
                          <button
                            type="button"
                            onClick={() => printSuratJalan(d)}
                            className="text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 px-2.5 py-1.5 rounded-md transition cursor-pointer inline-flex items-center gap-1"
                            title="Cetak Delivery Order"
                          >
                            <Printer className="h-3.5 w-3.5" /> Cetak
                          </button>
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
                Catatan History Delivery Order Per Bulan
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Rekap surat jalan otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk langsung membuka rinciannya.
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
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Jumlah DO</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Approved / Invoiced</th>
                  <th className="px-6 py-3 text-right text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Total Qty Dikirim</th>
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
                          {rec.totalDO} DO
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-emerald-600 dark:text-emerald-400 font-semibold">
                          {rec.approvedCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-right text-sm font-bold text-blue-600 dark:text-blue-400">
                          {rec.totalQtySent.toLocaleString('id-ID')} Unit/Pcs
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              disabled={rec.totalDO === 0 || exporting}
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
                                    Rincian Delivery Order — {rec.label}
                                  </h3>
                                  <p className="text-xs text-slate-500 dark:text-slate-400">
                                    Total {rec.totalDO} surat jalan • Total Qty Dikirim: {rec.totalQtySent.toLocaleString('id-ID')} Unit/Pcs
                                  </p>
                                </div>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={rec.totalDO === 0 || exporting}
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
                                  Tidak ada catatan Delivery Order pada bulan {rec.label}.
                                </p>
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                                    <thead>
                                      <tr className="text-left text-xs uppercase text-slate-500 dark:text-slate-400">
                                        <th className="py-2 px-3">Tanggal</th>
                                        <th className="py-2 px-3">No. DO</th>
                                        <th className="py-2 px-3">Pelanggan</th>
                                        <th className="py-2 px-3">Ref. SO / PO</th>
                                        <th className="py-2 px-3 text-center">Status</th>
                                        <th className="py-2 px-3 text-center">Aksi</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                      {rec.items.map((dItem, i) => (
                                        <tr key={dItem.id || i} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                          <td className="py-2 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                            {extractCleanDate(dItem)}
                                          </td>
                                          <td className="py-2 px-3 font-mono font-bold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                                            {dItem.do_number}
                                          </td>
                                          <td className="py-2 px-3 text-slate-800 dark:text-white font-medium">
                                            {dItem.customer_name}
                                          </td>
                                          <td className="py-2 px-3 font-mono text-slate-500 dark:text-slate-400 text-xs">
                                            {dItem.so_number || '-'} / {dItem.ref_po || '-'}
                                          </td>
                                          <td className="py-2 px-3 text-center whitespace-nowrap">
                                            <span className={`px-2 py-0.5 rounded-full text-xs font-semibold border ${statusBadgeClass(dItem.status)}`}>
                                              {dItem.status}
                                            </span>
                                          </td>
                                          <td className="py-2 px-3 text-center whitespace-nowrap space-x-2">
                                            <button
                                              type="button"
                                              onClick={() => setSelectedDO(dItem)}
                                              className="text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                            >
                                              <Eye className="h-3.5 w-3.5" /> Detail
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => printSuratJalan(dItem)}
                                              className="text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                            >
                                              <Printer className="h-3.5 w-3.5" /> Cetak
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