import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import * as XLSX from 'xlsx';
import {
  Receipt, PlusCircle, ArrowLeft, Save, Edit3, Trash2, Printer,
  RefreshCw, Search, Eye, Wallet, Calendar, CheckCircle2,
  List, History, ChevronRight, FileText, FileSpreadsheet, X,
} from 'lucide-react';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';
import api, {
  getPurchasePayments,
  getPurchaseInvoices,
  createPurchasePayment,
  updatePurchasePayment,
  deletePurchasePayment,
} from '../services/api';
import logoPerusahaan from '../../LOGO ALDIGENS2.jpeg';
import { swalConfirm, swalSuccess, swalError } from '../utils/swal';

const PP_STORAGE_KEY = 'aldigens_purchase_payments';
const PI_STORAGE_KEY = 'aldigens_purchase_invoices';
const SUPPLIER_STORAGE_KEY = 'aldigens_suppliers';

const INACTIVE_INVOICE_STATUSES = ['cancelled', 'canceled', 'batal', 'void', 'rejected'];

const PAYMENT_METHOD_OPTIONS = [
  'Bank Permata (070.224.339-4)',
  'Kas Kecil (Petty Cash)',
  'Transfer Bank (BCA)',
  'Transfer Bank (Mandiri)',
  'Cek / Giro',
];

const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

const safeReadStorage = (key, fallback = []) => {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || 'null');
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
};

const safeWriteStorage = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // abaikan jika kuota storage penuh / tidak tersedia
  }
};

const isValidDbId = (id) => {
  const num = Number(id);
  return Number.isInteger(num) && num > 0 && num < 2147483647;
};

const isInvoiceInactive = (inv) => {
  const st = String(inv?.status || '').trim().toLowerCase();
  return INACTIVE_INVOICE_STATUSES.includes(st);
};

const extractCleanDate = (item) => {
  const raw = String(item?.date || item?.payment_date || item?.created_at || '');
  return raw.includes('T') ? raw.split('T')[0] : raw.slice(0, 10);
};

const normalizePaymentRecord = (item = {}) => {
  const paymentNo = String(item.paymentNo || item.payment_no || '').trim();
  const vendorName = String(item.vendorName || item.vendor_name || item.supplier_name || item.supplier?.supplier_name || '').trim();
  const paymentMethod = String(item.paymentMethod || item.payment_method || PAYMENT_METHOD_OPTIONS[0]).trim();
  const invoiceRef = String(item.invoice_reference || item.invoice_no || item.invoice_number || '').trim();
  const cleanDate = extractCleanDate(item);

  return {
    ...item,
    paymentNo,
    payment_no: paymentNo,
    vendorName,
    vendor_name: vendorName,
    paymentMethod,
    payment_method: paymentMethod,
    invoice_reference: invoiceRef,
    date: cleanDate,
    amount: Number(item.amount || 0),
    notes: item.notes ?? item.description ?? '',
  };
};

const sortPaymentsLatest = (list = []) =>
  [...list].sort((a, b) => {
    const dateA = extractCleanDate(a);
    const dateB = extractCleanDate(b);
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    const idA = isValidDbId(a?.id) ? Number(a.id) : 0;
    const idB = isValidDbId(b?.id) ? Number(b.id) : 0;
    if (idB !== idA) return idB - idA;
    return String(b?.paymentNo || b?.payment_no || '').localeCompare(String(a?.paymentNo || a?.payment_no || ''));
  });

const mergeAndSortPayments = (apiList = [], localList = [], trustApi = false) => {
  const map = new Map();
  const localByKey = new Map();

  localList.forEach((raw) => {
    const p = normalizePaymentRecord(raw);
    const key = String(p.paymentNo || p.id || '').trim().toLowerCase();
    if (key) localByKey.set(key, p);
  });

  apiList.forEach((raw) => {
    const p = normalizePaymentRecord(raw);
    const key = String(p.paymentNo || p.id || '').trim().toLowerCase();
    if (!key) return;
    const localMatch = localByKey.get(key);
    map.set(key, {
      ...(localMatch || {}),
      ...p,
    });
  });

  localList.forEach((raw) => {
    const p = normalizePaymentRecord(raw);
    if (trustApi && isValidDbId(p?.id)) return;
    const key = String(p.paymentNo || p.id || '').trim().toLowerCase();
    if (key && !map.has(key)) {
      map.set(key, p);
    }
  });

  return sortPaymentsLatest(Array.from(map.values()));
};

const mergeInvoices = (apiList = [], localList = [], trustApi = false) => {
  const map = new Map();
  const localByKey = new Map();

  localList.forEach((inv) => {
    const key = String(inv?.invoice_number || inv?.supplier_invoice_number || inv?.id || '').trim().toLowerCase();
    if (key) localByKey.set(key, inv);
  });

  apiList.forEach((inv) => {
    const key = String(inv?.invoice_number || inv?.supplier_invoice_number || inv?.id || '').trim().toLowerCase();
    if (!key) return;
    const localMatch = localByKey.get(key);
    const apiItems = inv.items || inv.details || inv.lines || [];
    const localItems = localMatch?.items || localMatch?.details || localMatch?.lines || [];
    map.set(key, {
      ...(localMatch || {}),
      ...inv,
      items: Array.isArray(apiItems) && apiItems.length > 0 ? apiItems : localItems,
    });
  });

  localList.forEach((inv) => {
    if (trustApi && isValidDbId(inv?.id)) return;
    const key = String(inv?.invoice_number || inv?.supplier_invoice_number || inv?.id || '').trim().toLowerCase();
    if (key && !map.has(key)) map.set(key, inv);
  });

  return Array.from(map.values());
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

const formatRupiah = (n) =>
  `Rp ${Math.round(Number(n || 0)).toLocaleString('id-ID')}`;

const getInvoiceTotal = (inv) =>
  Number(inv?.grand_total ?? inv?.total_amount ?? inv?.amount ?? 0);

const getInvoiceNumber = (inv) =>
  String(inv?.invoice_number || inv?.supplier_invoice_number || '').trim();

const getInvoiceSupplierName = (inv) =>
  String(inv?.supplier?.supplier_name || inv?.supplier_name || 'Supplier').trim();

const matchesInvoiceRef = (inv, ref) => {
  const cleanRef = String(ref || '').trim().toLowerCase();
  if (!cleanRef) return false;
  const invNo = String(inv?.invoice_number || '').trim().toLowerCase();
  const supNo = String(inv?.supplier_invoice_number || '').trim().toLowerCase();
  return invNo === cleanRef || supNo === cleanRef;
};

const buildPaidByInvoiceMap = (payments = [], excludeId = null) => {
  const map = new Map();
  payments.forEach((raw) => {
    const p = normalizePaymentRecord(raw);
    if (excludeId != null && String(p.id) === String(excludeId)) return;
    const refKey = String(p.invoice_reference || '').trim().toLowerCase();
    if (!refKey) return;
    map.set(refKey, (map.get(refKey) || 0) + Number(p.amount || 0));
  });
  return map;
};

const getPaidForInvoiceFromMap = (inv, paidMap) => {
  const invKey = String(inv?.invoice_number || '').trim().toLowerCase();
  const supKey = String(inv?.supplier_invoice_number || '').trim().toLowerCase();
  const primary = invKey ? (paidMap.get(invKey) || 0) : 0;
  const alt = supKey && supKey !== invKey ? (paidMap.get(supKey) || 0) : 0;
  const hasMappedEntry = (invKey && paidMap.has(invKey)) || (supKey && paidMap.has(supKey));
  return { mappedPaid: primary + alt, hasMappedEntry };
};

const generatePaymentNumber = (dateStr, existingPayments = []) => {
  const fallbackDate = new Date().toISOString().split('T')[0];
  const match = String(dateStr || fallbackDate).match(/^(\d{4})-(\d{2})/);
  const now = new Date();
  const yy = match ? match[1].slice(2) : String(now.getFullYear()).slice(2);
  const mm = match ? match[2] : String(now.getMonth() + 1).padStart(2, '0');
  const prefix = `PP-${yy}${mm}`;

  let maxSeq = 0;
  existingPayments.forEach((p) => {
    const text = String(p?.paymentNo || p?.payment_no || '').trim().toUpperCase();
    if (text.startsWith(prefix)) {
      const seqPart = text.slice(prefix.length).replace(/^[-/\s]+/, '');
      if (/^\d+$/.test(seqPart)) {
        maxSeq = Math.max(maxSeq, Number(seqPart));
      }
    }
  });

  return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
};

const createEmptyForm = (existingPayments = []) => {
  const today = new Date().toISOString().split('T')[0];
  return {
    paymentNo: generatePaymentNumber(today, existingPayments),
    date: today,
    invoice_id: '',
    invoice_reference: '',
    vendorName: '',
    paymentMethod: PAYMENT_METHOD_OPTIONS[0],
    invoiceTotal: 0,
    alreadyPaid: 0,
    remainingBalance: 0,
    amount: '',
    notes: '',
  };
};

function terbilang(nilai) {
  const angka = Math.round(Math.abs(Number(nilai) || 0));
  if (angka === 0) return 'Nol Rupiah';
  const huruf = ['', 'Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 'Enam', 'Tujuh', 'Delapan', 'Sembilan', 'Sepuluh', 'Sebelas'];
  const bagi = (n) => {
    if (n < 12) return ' ' + huruf[n];
    if (n < 20) return bagi(n - 10) + ' Belas';
    if (n < 100) return bagi(Math.floor(n / 10)) + ' Puluh' + bagi(n % 10);
    if (n < 200) return ' Seratus' + bagi(n - 100);
    if (n < 1000) return bagi(Math.floor(n / 100)) + ' Ratus' + bagi(n % 100);
    if (n < 2000) return ' Seribu' + bagi(n - 1000);
    if (n < 1000000) return bagi(Math.floor(n / 1000)) + ' Ribu' + bagi(n % 1000);
    if (n < 1000000000) return bagi(Math.floor(n / 1000000)) + ' Juta' + bagi(n % 1000000);
    if (n < 1000000000000) return bagi(Math.floor(n / 1000000000)) + ' Miliar' + bagi(n % 1000000000);
    if (n < 1000000000000000) return bagi(Math.floor(n / 1000000000000)) + ' Triliun' + bagi(n % 1000000000000);
    return '';
  };
  return bagi(angka).trim() + ' Rupiah';
}

const PRINT_COMPANY = {
  name: 'PT. ALDIGENS PUTERA PERSADA',
  address: ['Ruko Bekasi Mas Blok C-25', 'Jl. Jend Ahmad Yani, Margajaya', 'Bekasi Selatan - 17141'],
};
const PRINT_SIGNER = { name: 'KHAFID YUSUF', title: 'Direktur' };

const pEsc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pFmtRp = (n) => Math.round(Number(n || 0)).toLocaleString('id-ID');

const PRINT_PAYMENT_STYLE = `
  @media screen {
    #aldigens-print-root { display: none !important; }
  }
  @media print {
    @page { size: A4 portrait; margin: 12mm 15mm; }
    body > *:not(#aldigens-print-root) { display: none !important; }
    html, body {
      margin: 0 !important;
      padding: 0 !important;
      background: #fff !important;
      visibility: visible !important;
      height: auto !important;
      overflow: visible !important;
    }
    #aldigens-print-root,
    #aldigens-print-root * {
      visibility: visible !important;
      opacity: 1 !important;
      box-sizing: border-box;
    }
    #aldigens-print-root {
      display: block !important;
      position: static !important;
      width: 100% !important;
      font-family: Arial, Helvetica, sans-serif;
      font-size: 11px;
      color: #000;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    #aldigens-print-root .head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #000;
      padding-bottom: 10px;
    }
    #aldigens-print-root .logo { width: 58mm; height: auto; display: block; margin-bottom: 4px; }
    #aldigens-print-root .co-name { font-weight: 700; font-size: 12px; }
    #aldigens-print-root .co-addr { line-height: 1.4; font-size: 10px; }
    #aldigens-print-root .head-right { text-align: right; padding-top: 6mm; }
    #aldigens-print-root .doc-title { font-size: 16px; font-weight: 700; text-decoration: underline; }
    #aldigens-print-root .doc-no { font-size: 12px; font-weight: 700; margin-top: 3px; }
    #aldigens-print-root .box { margin-top: 14px; border: 1px solid #000; padding: 12px; }
    #aldigens-print-root .row { display: flex; padding: 5px 0; border-bottom: 1px dashed #ccc; }
    #aldigens-print-root .row:last-child { border-bottom: none; }
    #aldigens-print-root .lbl { width: 185px; font-weight: 700; }
    #aldigens-print-root .val { flex: 1; }
    #aldigens-print-root .amount-box {
      margin-top: 14px;
      border: 2px solid #000;
      background: #f3f4f6;
      padding: 10px 14px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 13px;
      font-weight: 700;
    }
    #aldigens-print-root .terbilang {
      margin-top: 6px;
      font-size: 10.5px;
      font-style: italic;
    }
    #aldigens-print-root .sign-wrap {
      display: flex;
      justify-content: space-between;
      margin-top: 28px;
      text-align: center;
      page-break-inside: avoid;
    }
    #aldigens-print-root .sign-col { width: 45%; }
    #aldigens-print-root .space { height: 20mm; }
    #aldigens-print-root .line { border-top: 1px dashed #000; width: 52mm; margin: 2px auto; }
  }
`;

function buildPaymentVoucherHtml(rawItem, { logoUrl = '' } = {}) {
  const item = normalizePaymentRecord(rawItem);
  const amount = Number(item.amount || 0);

  const logoTag = logoUrl
    ? `<img class="logo" src="${pEsc(logoUrl)}" alt="PT. Aldigens Putera Persada" onerror="this.style.display='none'" />`
    : '';

  return `
  <div class="head">
    <div>
      ${logoTag}
      <div class="co-name">${pEsc(PRINT_COMPANY.name)}</div>
      <div class="co-addr">${PRINT_COMPANY.address.map(pEsc).join('<br/>')}</div>
    </div>
    <div class="head-right">
      <div class="doc-title">BUKTI PENGELUARAN KAS / BANK</div>
      <div class="doc-no">No. ${pEsc(item.paymentNo || '-')}</div>
    </div>
  </div>

  <div class="box">
    <div class="row"><div class="lbl">Tanggal Pembayaran</div><div class="val">: ${pEsc(extractCleanDate(item) || '-')}</div></div>
    <div class="row"><div class="lbl">Dibayarkan Kepada (Supplier)</div><div class="val">: <strong>${pEsc(item.vendorName || '-')}</strong></div></div>
    <div class="row"><div class="lbl">Referensi Purchase Invoice</div><div class="val">: ${pEsc(item.invoice_reference || '-')}</div></div>
    <div class="row"><div class="lbl">Akun Kas / Bank Keluar</div><div class="val">: ${pEsc(item.paymentMethod || '-')}</div></div>
    <div class="row"><div class="lbl">Keterangan</div><div class="val">: ${pEsc(item.notes || '-')}</div></div>
  </div>

  <div class="amount-box">
    <span>TOTAL DIBAYARKAN :</span>
    <span>Rp ${pFmtRp(amount)}</span>
  </div>
  <div class="terbilang">Terbilang: ${pEsc(terbilang(amount))}</div>

  <div class="sign-wrap">
    <div class="sign-col">
      <div>Penerima / Supplier,</div>
      <div class="space"></div>
      <div class="line"></div>
      <div>${pEsc(item.vendorName || '-')}</div>
    </div>
    <div class="sign-col">
      <div>${pEsc(PRINT_COMPANY.name)}</div>
      <div class="space"></div>
      <div><strong>${pEsc(PRINT_SIGNER.name)}</strong></div>
      <div class="line"></div>
      <div>${pEsc(PRINT_SIGNER.title)}</div>
    </div>
  </div>`;
}

function cleanupBlockingOverlays() {
  document.querySelectorAll('.swal2-container').forEach((el) => el.remove());
  document.body.classList.remove('swal2-shown', 'swal2-height-auto', 'swal2-no-backdrop');
  document.body.style.overflow = '';
  document.body.style.paddingRight = '';
}

function printPaymentDocument(item, logoUrl) {
  cleanupBlockingOverlays();

  let printRoot = document.getElementById('aldigens-print-root');
  if (!printRoot) {
    printRoot = document.createElement('div');
    printRoot.id = 'aldigens-print-root';
    printRoot.setAttribute('data-gramm', 'false');
    printRoot.setAttribute('data-gramm_editor', 'false');
    document.body.appendChild(printRoot);
  }

  printRoot.innerHTML = buildPaymentVoucherHtml(item, { logoUrl });

  const disabledRules = [];
  const disablePrintRules = (rules) => {
    for (const rule of Array.from(rules || [])) {
      if (rule.type === CSSRule.MEDIA_RULE && rule.conditionText?.includes('print')) {
        disabledRules.push({ rule, media: rule.media.mediaText });
        rule.media.mediaText = 'not all';
      } else if (rule.cssRules) {
        disablePrintRules(rule.cssRules);
      }
    }
  };

  for (const sheet of Array.from(document.styleSheets)) {
    if (sheet.ownerNode?.id === 'aldigens-print-style') continue;
    try {
      disablePrintRules(sheet.cssRules);
    } catch {
      // abaikan stylesheet cross-origin
    }
  }

  let styleEl = document.getElementById('aldigens-print-style');
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'aldigens-print-style';
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = PRINT_PAYMENT_STYLE;

  const restore = () => {
    disabledRules.forEach(({ rule, media }) => {
      rule.media.mediaText = media;
    });
    window.removeEventListener('afterprint', restore);
  };
  window.addEventListener('afterprint', restore);

  let printed = false;
  const triggerPrint = () => {
    if (printed) return;
    printed = true;
    window.print();
  };

  const img = printRoot.querySelector('img.logo');
  if (img && !img.complete) {
    img.onload = triggerPrint;
    img.onerror = triggerPrint;
    setTimeout(triggerPrint, 300);
  } else {
    requestAnimationFrame(triggerPrint);
  }
}

function exportPaymentExcelFile({
  fileName,
  recapSheetName,
  detailSheetName,
  vendorSheetName,
  recapRows,
  monthRecords,
  emptyText,
}) {
  const wb = XLSX.utils.book_new();

  const wsRecap = XLSX.utils.json_to_sheet(recapRows);
  wsRecap['!cols'] = [
    { wch: 20 },
    { wch: 18 },
    { wch: 16 },
    { wch: 16 },
    { wch: 24 },
  ];
  XLSX.utils.book_append_sheet(wb, wsRecap, recapSheetName);

  const detailRows = monthRecords
    .flatMap((rec) =>
      (rec.items || []).map((raw) => {
        const pay = normalizePaymentRecord(raw);
        return {
          'Periode Bulan': rec.label,
          'Tanggal Bayar': extractCleanDate(pay) || '-',
          'No. Payment': pay.paymentNo || '-',
          Supplier: pay.vendorName || '-',
          'Ref. Invoice': pay.invoice_reference || '-',
          'Akun Kas / Bank': pay.paymentMethod || '-',
          'Nominal Dibayar (Rp)': Math.round(Number(pay.amount || 0)),
          Keterangan: pay.notes || '-',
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
      { wch: 28 },
      { wch: 18 },
      { wch: 28 },
      { wch: 22 },
      { wch: 36 },
    ]
    : [{ wch: 48 }];
  XLSX.utils.book_append_sheet(wb, wsDetail, detailSheetName);

  const vendorMap = new Map();
  monthRecords.forEach((rec) => {
    (rec.items || []).forEach((raw) => {
      const pay = normalizePaymentRecord(raw);
      const name = pay.vendorName || 'Tanpa Nama Supplier';
      const key = name.toLowerCase();
      const prev = vendorMap.get(key) || {
        vendorName: name,
        txCount: 0,
        lastDate: '',
        lastMethod: pay.paymentMethod || '-',
        totalAmount: 0,
      };
      const payDate = extractCleanDate(pay);
      prev.txCount += 1;
      prev.totalAmount += Number(pay.amount || 0);
      if (payDate >= prev.lastDate) {
        prev.lastDate = payDate;
        prev.lastMethod = pay.paymentMethod || prev.lastMethod;
      }
      vendorMap.set(key, prev);
    });
  });

  const vendorRows = Array.from(vendorMap.values())
    .sort((a, b) => b.totalAmount - a.totalAmount)
    .map((v, idx) => ({
      No: idx + 1,
      'Nama Supplier': v.vendorName,
      'Total Transaksi': v.txCount,
      'Tanggal Terakhir': v.lastDate || '-',
      'Akun Terakhir': v.lastMethod,
      'Total Dibayar (Rp)': Math.round(v.totalAmount),
    }));

  const wsVendor = XLSX.utils.json_to_sheet(
    vendorRows.length > 0 ? vendorRows : [{ Info: emptyText }]
  );
  wsVendor['!cols'] = vendorRows.length > 0
    ? [
      { wch: 6 },
      { wch: 30 },
      { wch: 16 },
      { wch: 16 },
      { wch: 28 },
      { wch: 22 },
    ]
    : [{ wch: 48 }];
  XLSX.utils.book_append_sheet(wb, wsVendor, vendorSheetName);

  XLSX.writeFile(wb, fileName);
}

export default function PurchasePayment() {
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  const [searchTerm, setSearchTerm] = useState('');
  const [viewMode, setViewMode] = useState('list');
  const [activeTab, setActiveTab] = useState('list');
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [selectedHistoryYear, setSelectedHistoryYear] = useState(currentYear);
  const [expandedHistoryMonthKey, setExpandedHistoryMonthKey] = useState(null);

  const [editingId, setEditingId] = useState(null);
  const [isManualPaymentNo, setIsManualPaymentNo] = useState(false);
  const [selectedPayment, setSelectedPayment] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [payments, setPayments] = useState(() =>
    sortPaymentsLatest(safeReadStorage(PP_STORAGE_KEY, []).map(normalizePaymentRecord))
  );
  const [allInvoices, setAllInvoices] = useState(() => safeReadStorage(PI_STORAGE_KEY, []));
  const [suppliers, setSuppliers] = useState(() => safeReadStorage(SUPPLIER_STORAGE_KEY, []));
  const [error, setError] = useState('');

  const [formData, setFormData] = useState(() => createEmptyForm([]));

  const suppliersLoadedRef = useRef(false);

  const loadSuppliersOnce = useCallback(async (force = false) => {
    if (!force && suppliersLoadedRef.current) return;
    suppliersLoadedRef.current = true;
    try {
      const supRes = await api.get('/suppliers', { timeout: 5000 });
      const rawSup = supRes?.data?.data?.data ?? supRes?.data?.data ?? supRes?.data;
      if (Array.isArray(rawSup) && rawSup.length > 0) {
        setSuppliers(rawSup);
        safeWriteStorage(SUPPLIER_STORAGE_KEY, rawSup);
      }
    } catch {
      setSuppliers(safeReadStorage(SUPPLIER_STORAGE_KEY, []));
    }
  }, []);

  const loadData = useCallback(async (isInitial = false) => {
    if (!isInitial) setLoading(true);
    setError('');

    const invTask = getPurchaseInvoices()
      .then((invRes) => {
        const localInv = safeReadStorage(PI_STORAGE_KEY, []);
        const rawInv = invRes?.data?.data?.data ?? invRes?.data?.data ?? invRes?.data ?? invRes;
        if (Array.isArray(rawInv)) {
          const mergedInv = mergeInvoices(rawInv, localInv, true);
          setAllInvoices(mergedInv);
          safeWriteStorage(PI_STORAGE_KEY, mergedInv);
        } else {
          setAllInvoices(localInv);
        }
      })
      .catch(() => {
        setAllInvoices(safeReadStorage(PI_STORAGE_KEY, []));
      });

    const payTask = getPurchasePayments()
      .then((payRes) => {
        const localPay = safeReadStorage(PP_STORAGE_KEY, []);
        const rawPay = payRes?.data?.data?.data ?? payRes?.data?.data ?? payRes?.data ?? payRes;
        if (Array.isArray(rawPay)) {
          const mergedPay = mergeAndSortPayments(rawPay, localPay, true);
          setPayments(mergedPay);
          safeWriteStorage(PP_STORAGE_KEY, mergedPay);
        } else {
          setPayments(mergeAndSortPayments([], localPay, false));
        }
      })
      .catch(() => {
        setPayments(mergeAndSortPayments([], safeReadStorage(PP_STORAGE_KEY, []), false));
      });

    try {
      await Promise.allSettled([invTask, payTask]);
    } catch {
      setError('Gagal memuat data dari server.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    cleanupBlockingOverlays();
    loadData(true);
  }, [loadData]);

  useEffect(() => {
    if (viewMode === 'form') {
      loadSuppliersOnce();
    }
  }, [viewMode, loadSuppliersOnce]);

  const paidByInvoiceMap = useMemo(
    () => buildPaidByInvoiceMap(payments, editingId),
    [payments, editingId]
  );

  const unpaidInvoices = useMemo(() => {
    return allInvoices
      .filter((inv) => !isInvoiceInactive(inv))
      .map((inv) => {
        const invNo = getInvoiceNumber(inv);
        const total = getInvoiceTotal(inv);
        const { mappedPaid, hasMappedEntry } = getPaidForInvoiceFromMap(inv, paidByInvoiceMap);
        const paid = hasMappedEntry ? mappedPaid : Number(inv.paid_amount || 0);
        const remaining = Math.max(0, total - paid);
        const supplierName = getInvoiceSupplierName(inv);
        return {
          ...inv,
          invoice_number: invNo,
          _total: total,
          _paid: paid,
          _remaining: remaining,
          _supplierName: supplierName,
        };
      })
      .filter((inv) => {
        const st = String(inv.status || '').trim().toUpperCase();
        return st !== 'PAID' && st !== 'LUNAS' && inv._remaining > 0;
      });
  }, [allInvoices, paidByInvoiceMap]);

  const supplierOptions = useMemo(() => {
    const map = new Map();
    const register = (name) => {
      const clean = String(name || '').trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (!map.has(key)) map.set(key, clean);
    };
    suppliers.forEach((s) => register(s?.supplier_name));
    allInvoices.forEach((inv) => register(getInvoiceSupplierName(inv)));
    payments.forEach((p) => register(p?.vendorName || p?.vendor_name));
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }, [suppliers, allInvoices, payments]);

  const paymentMethodSelectOptions = useMemo(() => {
    const current = String(formData.paymentMethod || '').trim();
    if (current && !PAYMENT_METHOD_OPTIONS.includes(current)) {
      return [current, ...PAYMENT_METHOD_OPTIONS];
    }
    return PAYMENT_METHOD_OPTIONS;
  }, [formData.paymentMethod]);

  const handleSelectInvoice = (invoiceNo) => {
    if (!invoiceNo) {
      setFormData((prev) => ({
        ...prev,
        invoice_id: '',
        invoice_reference: '',
        vendorName: '',
        invoiceTotal: 0,
        alreadyPaid: 0,
        remainingBalance: 0,
        amount: '',
        notes: prev.notes.startsWith('Pembayaran Purchase Invoice ') ? '' : prev.notes,
      }));
      return;
    }

    const selectedInv = unpaidInvoices.find((inv) => inv.invoice_number === invoiceNo);
    if (selectedInv) {
      setFormData((prev) => {
        const shouldReplaceNote = !prev.notes || prev.notes.startsWith('Pembayaran Purchase Invoice ');
        return {
          ...prev,
          invoice_id: selectedInv.id || '',
          invoice_reference: selectedInv.invoice_number,
          vendorName: selectedInv._supplierName,
          invoiceTotal: selectedInv._total,
          alreadyPaid: selectedInv._paid,
          remainingBalance: selectedInv._remaining,
          amount: selectedInv._remaining,
          notes: shouldReplaceNote
            ? `Pembayaran Purchase Invoice ${selectedInv.invoice_number} - ${selectedInv._supplierName}`
            : prev.notes,
        };
      });
      setError('');
    }
  };

  const availableMonthOptions = useMemo(() => {
    const set = new Set();
    payments.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) set.add(ym.key);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [payments]);

  const monthFilteredPayments = useMemo(() => {
    if (monthFilter === 'ALL') return payments;
    return payments.filter((item) => extractYearMonth(extractCleanDate(item))?.key === monthFilter);
  }, [payments, monthFilter]);

  const filteredPayments = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return monthFilteredPayments;
    return monthFilteredPayments.filter((item) => (
      String(item.paymentNo || item.payment_no || '').toLowerCase().includes(q) ||
      String(item.vendorName || item.vendor_name || '').toLowerCase().includes(q) ||
      String(item.invoice_reference || '').toLowerCase().includes(q) ||
      String(item.paymentMethod || item.payment_method || '').toLowerCase().includes(q) ||
      String(item.notes || '').toLowerCase().includes(q)
    ));
  }, [monthFilteredPayments, searchTerm]);

  const kpiStats = useMemo(() => {
    const totalPaid = monthFilteredPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
    const totalUnpaidDebt = unpaidInvoices.reduce((sum, inv) => sum + Number(inv._remaining || 0), 0);
    return {
      totalPaid,
      totalTx: monthFilteredPayments.length,
      totalUnpaidDebt,
      unpaidCount: unpaidInvoices.length,
    };
  }, [monthFilteredPayments, unpaidInvoices]);

  const pagination = usePagination(filteredPayments, 10);

  const availableYears = useMemo(() => {
    const years = new Set([currentYear]);
    payments.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) years.add(ym.year);
    });
    return Array.from(years).sort((a, b) => b - a);
  }, [payments, currentYear]);

  const monthlyHistoryRecords = useMemo(() => {
    const maxMonth = selectedHistoryYear === currentYear ? currentMonth : 12;
    const grouped = new Map();

    payments.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (!ym || ym.year !== selectedHistoryYear) return;
      if (!grouped.has(ym.key)) grouped.set(ym.key, []);
      grouped.get(ym.key).push(item);
    });

    const records = [];
    for (let m = maxMonth; m >= 1; m -= 1) {
      const key = `${selectedHistoryYear}-${String(m).padStart(2, '0')}`;
      const list = grouped.get(key) || [];
      const totalAmount = list.reduce((sum, p) => sum + Number(p.amount || 0), 0);
      const uniqueVendors = new Set(
        list
          .map((p) => String(p.vendorName || p.vendor_name || '').trim().toLowerCase())
          .filter(Boolean)
      );

      records.push({
        key,
        month: m,
        year: selectedHistoryYear,
        label: `${MONTHS_ID[m - 1]} ${selectedHistoryYear}`,
        isPastMonth: selectedHistoryYear < currentYear || m < currentMonth,
        items: list,
        totalTx: list.length,
        vendorCount: uniqueVendors.size,
        totalAmount,
      });
    }
    return records;
  }, [payments, selectedHistoryYear, currentYear, currentMonth]);

  const syncLocalInvoicesFromPayments = (paymentList, refList = []) => {
    const cleanRefs = refList
      .map((r) => String(r || '').trim().toLowerCase())
      .filter(Boolean);
    if (cleanRefs.length === 0) return;

    const paidMap = buildPaidByInvoiceMap(paymentList, null);
    const existingInv = safeReadStorage(PI_STORAGE_KEY, allInvoices);
    const updatedInv = existingInv.map((inv) => {
      const hit = cleanRefs.some((ref) => matchesInvoiceRef(inv, ref));
      if (!hit || isInvoiceInactive(inv)) return inv;

      const grand = getInvoiceTotal(inv);
      const { mappedPaid } = getPaidForInvoiceFromMap(inv, paidMap);
      let nextStatus = 'UNPAID';
      if (grand > 0 && mappedPaid >= grand) {
        nextStatus = 'PAID';
      } else if (mappedPaid > 0) {
        nextStatus = 'PARTIAL';
      }
      return { ...inv, status: nextStatus, paid_amount: mappedPaid };
    });

    safeWriteStorage(PI_STORAGE_KEY, updatedInv);
    setAllInvoices(updatedInv);
  };

  const handleOpenAddForm = () => {
    setEditingId(null);
    setSelectedPayment(null);
    setIsManualPaymentNo(false);
    setError('');
    setFormData(createEmptyForm(payments));
    setViewMode('form');
    if (allInvoices.length === 0) {
      loadData(true);
    }
  };

  const handleOpenEditForm = (rawItem) => {
    const item = normalizePaymentRecord(rawItem);
    setSelectedPayment(null);
    setEditingId(item.id);
    setIsManualPaymentNo(true);
    setError('');

    const matchedInv = allInvoices.find((inv) => matchesInvoiceRef(inv, item.invoice_reference));
    const paidMapExcludingSelf = buildPaidByInvoiceMap(payments, item.id);

    const total = matchedInv ? getInvoiceTotal(matchedInv) : 0;
    const { mappedPaid, hasMappedEntry } = matchedInv
      ? getPaidForInvoiceFromMap(matchedInv, paidMapExcludingSelf)
      : { mappedPaid: 0, hasMappedEntry: false };
    const fallbackPriorPaid = matchedInv
      ? Math.max(0, Number(matchedInv.paid_amount || 0) - Number(item.amount || 0))
      : 0;
    const alreadyPaid = hasMappedEntry ? mappedPaid : fallbackPriorPaid;
    const remaining = matchedInv ? Math.max(0, total - alreadyPaid) : 0;

    setFormData({
      paymentNo: item.paymentNo,
      date: extractCleanDate(item) || new Date().toISOString().split('T')[0],
      invoice_id: matchedInv?.id || '',
      invoice_reference: item.invoice_reference,
      vendorName: item.vendorName,
      paymentMethod: item.paymentMethod || PAYMENT_METHOD_OPTIONS[0],
      invoiceTotal: total,
      alreadyPaid,
      remainingBalance: remaining,
      amount: item.amount || '',
      notes: item.notes || '',
    });
    setViewMode('form');
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (saving) return;

    const isEditing = editingId != null;
    const cleanPaymentNo = formData.paymentNo.trim();
    const cleanVendor = formData.vendorName.trim();
    const cleanRef = formData.invoice_reference.trim();
    const payAmount = Number(formData.amount || 0);

    if (!cleanPaymentNo || !cleanVendor) {
      setError('Nomor payment dan nama supplier wajib diisi.');
      return;
    }
    if (payAmount <= 0) {
      setError('Nominal pembayaran harus lebih besar dari Rp 0.');
      return;
    }
    if (cleanRef && formData.invoiceTotal > 0 && payAmount > formData.remainingBalance + 1) {
      setError(`Nominal melebihi sisa utang tagihan (${formatRupiah(formData.remainingBalance)}).`);
      return;
    }

    setSaving(true);
    setError('');

    const apiPayload = {
      paymentNo: cleanPaymentNo,
      payment_no: cleanPaymentNo,
      date: formData.date,
      invoice_reference: cleanRef,
      vendorName: cleanVendor,
      vendor_name: cleanVendor,
      paymentMethod: formData.paymentMethod,
      payment_method: formData.paymentMethod,
      amount: payAmount,
      notes: formData.notes.trim(),
    };

    const previousRecord = isEditing
      ? payments.find((p) => String(p.id) === String(editingId))
      : null;

    let savedRecord = normalizePaymentRecord({
      ...apiPayload,
      id: editingId ?? `pp-${Date.now()}`,
    });
    let savedToApi = false;

    try {
      if (isEditing) {
        if (isValidDbId(editingId)) {
          try {
            const res = await updatePurchasePayment(editingId, apiPayload);
            const updatedApi = res?.data?.data ?? res?.data;
            if (updatedApi && typeof updatedApi === 'object' && !Array.isArray(updatedApi)) {
              savedRecord = normalizePaymentRecord({ ...savedRecord, ...updatedApi });
            }
            savedToApi = true;
          } catch (apiErr) {
            if (apiErr?.response) throw apiErr;
            savedToApi = false;
          }
        }
      } else {
        try {
          const res = await createPurchasePayment(apiPayload);
          const createdApi = res?.data?.data ?? res?.data;
          if (createdApi && typeof createdApi === 'object' && !Array.isArray(createdApi)) {
            savedRecord = normalizePaymentRecord({ ...savedRecord, ...createdApi });
          }
          savedToApi = true;
        } catch (apiErr) {
          if (apiErr?.response) throw apiErr;
          savedToApi = false;
        }
      }

      const existingPay = safeReadStorage(PP_STORAGE_KEY, payments).map(normalizePaymentRecord);
      const updatedPay = sortPaymentsLatest(
        isEditing
          ? [
            savedRecord,
            ...existingPay.filter(
              (p) =>
                String(p.id) !== String(editingId) &&
                String(p.paymentNo).toLowerCase() !== String(savedRecord.paymentNo).toLowerCase()
            ),
          ]
          : [
            savedRecord,
            ...existingPay.filter(
              (p) => String(p.paymentNo).toLowerCase() !== String(savedRecord.paymentNo).toLowerCase()
            ),
          ]
      );
      safeWriteStorage(PP_STORAGE_KEY, updatedPay);
      setPayments(updatedPay);

      syncLocalInvoicesFromPayments(updatedPay, [
        cleanRef,
        previousRecord?.invoice_reference,
      ]);

      if (!isEditing) {
        pagination.setCurrentPage(1);
      }
      setEditingId(null);
      setIsManualPaymentNo(false);
      setViewMode('list');

      swalSuccess(
        isEditing ? 'Pembayaran Diperbarui' : 'Pembayaran Tersimpan',
        savedToApi
          ? `${savedRecord.paymentNo} sebesar ${formatRupiah(payAmount)} berhasil dicatat.`
          : `${savedRecord.paymentNo} sebesar ${formatRupiah(payAmount)} disimpan ke penyimpanan lokal.`
      );
      loadData(true);
    } catch (err) {
      const validationErrors = err?.response?.data?.errors;
      const msg = validationErrors
        ? Object.values(validationErrors).flat().join(', ')
        : (err?.response?.data?.message || err?.response?.data?.error || err?.message || 'Terjadi kesalahan saat menyimpan.');
      swalError('Gagal Menyimpan', msg);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (itemOrId) => {
    const target =
      typeof itemOrId === 'object'
        ? normalizePaymentRecord(itemOrId)
        : payments.find((p) => String(p.id) === String(itemOrId));
    const targetId = target?.id ?? itemOrId;
    const label = target?.paymentNo ? ` ${target.paymentNo}` : '';

    const ok = await swalConfirm({
      title: 'Hapus Bukti Pembayaran?',
      text: `Bukti pembayaran${label} akan dihapus secara permanen.`,
      confirmText: 'Ya, Hapus',
      cancelText: 'Batal',
      icon: 'warning',
    });
    cleanupBlockingOverlays();
    if (!ok) return;

    try {
      if (isValidDbId(targetId)) {
        try {
          await deletePurchasePayment(targetId);
        } catch (apiErr) {
          if (apiErr?.response) throw apiErr;
        }
      }

      const existingPay = safeReadStorage(PP_STORAGE_KEY, payments).map(normalizePaymentRecord);
      const updatedPay = existingPay.filter((p) => String(p.id) !== String(targetId));
      safeWriteStorage(PP_STORAGE_KEY, updatedPay);
      setPayments(updatedPay);

      if (target?.invoice_reference) {
        syncLocalInvoicesFromPayments(updatedPay, [target.invoice_reference]);
      }

      if (selectedPayment && String(selectedPayment.id) === String(targetId)) {
        setSelectedPayment(null);
      }

      swalSuccess('Terhapus', 'Data pembayaran pembelian berhasil dihapus.');
      loadData(true);
    } catch (err) {
      swalError(
        'Gagal Menghapus',
        err?.response?.data?.message || err?.response?.data?.error || 'Bukti pembayaran gagal dihapus.'
      );
    }
  };

  const handlePrint = (item) => {
    if (!item) return;
    const logoUrl = new URL(logoPerusahaan, window.location.href).href;
    printPaymentDocument(item, logoUrl);
  };

  const handleExportYearlyExcel = () => {
    if (exporting) return;
    setExporting(true);
    try {
      const recapRows = monthlyHistoryRecords.map((rec) => ({
        'Periode Bulan': rec.label,
        'Status Periode': rec.isPastMonth ? 'Arsip Bulan Lalu' : 'Bulan Berjalan',
        'Total Transaksi': rec.totalTx,
        'Jumlah Supplier': rec.vendorCount,
        'Total Pengeluaran (Rp)': Math.round(rec.totalAmount),
      }));

      recapRows.push({
        'Periode Bulan': `TOTAL ${selectedHistoryYear}`,
        'Status Periode': '-',
        'Total Transaksi': monthlyHistoryRecords.reduce((s, r) => s + r.totalTx, 0),
        'Jumlah Supplier': new Set(
          monthlyHistoryRecords.flatMap((r) =>
            r.items.map((p) => String(p.vendorName || p.vendor_name || '').trim().toLowerCase()).filter(Boolean)
          )
        ).size,
        'Total Pengeluaran (Rp)': Math.round(monthlyHistoryRecords.reduce((s, r) => s + r.totalAmount, 0)),
      });

      exportPaymentExcelFile({
        fileName: `Rekap_Purchase_Payment_${selectedHistoryYear}.xlsx`,
        recapSheetName: `Rekap ${selectedHistoryYear}`,
        detailSheetName: `Rincian Payment ${selectedHistoryYear}`,
        vendorSheetName: `Per Supplier ${selectedHistoryYear}`,
        recapRows,
        monthRecords: monthlyHistoryRecords,
        emptyText: `Belum ada data Purchase Payment di tahun ${selectedHistoryYear}.`,
      });

      swalSuccess('Berhasil', `Rekap Excel tahun ${selectedHistoryYear} berhasil diunduh!`);
    } catch (err) {
      console.error('Gagal export Excel Purchase Payment:', err);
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
        'Total Transaksi': rec.totalTx,
        'Jumlah Supplier': rec.vendorCount,
        'Total Pengeluaran (Rp)': Math.round(rec.totalAmount),
      }];

      const safeLabel = String(rec.label).replace(/\s+/g, '_');
      exportPaymentExcelFile({
        fileName: `Purchase_Payment_${safeLabel}.xlsx`,
        recapSheetName: 'Rekap',
        detailSheetName: 'Rincian Payment',
        vendorSheetName: 'Per Supplier',
        recapRows,
        monthRecords: [rec],
        emptyText: `Belum ada data Purchase Payment pada bulan ${rec.label}.`,
      });

      swalSuccess('Berhasil', `Excel ${rec.label} berhasil diunduh!`);
    } catch (err) {
      console.error('Gagal export Excel bulanan Purchase Payment:', err);
      swalError('Gagal Export Excel', err.message || 'Terjadi kesalahan saat membuat file Excel.');
    } finally {
      setExporting(false);
    }
  };

  const liveAmountNum = Number(formData.amount || 0);
  const remainingAfterPay = formData.invoiceTotal > 0
    ? Math.max(0, formData.remainingBalance - liveAmountNum)
    : 0;

  return (
    <div className="p-6 bg-white dark:bg-slate-800 rounded-lg shadow space-y-5">
      {viewMode === 'list' && !selectedPayment && (
        <>
          {/* KPI Summary Cards & Search Bar */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Total Pembayaran Ke Supplier
                </span>
                <Wallet className="h-5 w-5 text-rose-400" />
              </div>
              <div className="mt-2">
                <p className="text-2xl font-bold text-rose-500 dark:text-rose-400">
                  {formatRupiah(kpiStats.totalPaid)}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {kpiStats.totalTx} transaksi pembayaran
                  {monthFilter !== 'ALL' ? ` (${formatMonthLabel(monthFilter)})` : ''}
                </p>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Sisa Utang Belum Lunas
                </span>
                <Receipt className="h-5 w-5 text-amber-400" />
              </div>
              <div className="mt-2">
                <p className="text-2xl font-bold text-amber-500 dark:text-amber-400">
                  {formatRupiah(kpiStats.totalUnpaidDebt)}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {kpiStats.unpaidCount} invoice aktif menunggu pelunasan
                </p>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-center">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                Cari No. Payment / Invoice / Supplier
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
                  placeholder="Ketik No. Payment, Invoice, Supplier..."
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
                <span>Daftar Purchase Payment</span>
                <span className="ml-1 px-2 py-0.5 text-xs rounded-full bg-black/20">
                  {filteredPayments.length}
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
                onClick={() => loadData(false)}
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
                <span>Input Pembayaran</span>
              </button>
            </div>
          </div>
        </>
      )}

      {/* Mode Form Input / Edit Pembayaran */}
      {viewMode === 'form' ? (
        <div className="space-y-6">
          <div className="flex items-center justify-between pb-4 border-b border-gray-200 dark:border-slate-700">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setViewMode('list');
                  setEditingId(null);
                  setIsManualPaymentNo(false);
                  setError('');
                }}
                disabled={saving}
                className="p-2 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 rounded-lg transition cursor-pointer"
              >
                <ArrowLeft className="h-5 w-5 text-slate-500 dark:text-slate-300" />
              </button>
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  {editingId != null ? 'Edit Pembayaran Supplier' : 'Input Purchase Payment (Pengeluaran Kas/Bank)'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Pilih tagihan Purchase Invoice aktif untuk pelunasan penuh atau termin bertahap
                </p>
              </div>
            </div>
            <span className="px-3 py-1 bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-400 rounded-full text-xs font-mono font-bold">
              {formData.paymentNo}
            </span>
          </div>

          {error && (
            <div className="bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-sm px-4 py-3 rounded-xl">
              {error}
            </div>
          )}

          <form onSubmit={handleSave} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-slate-50 dark:bg-slate-900/70 p-5 rounded-xl border border-slate-200 dark:border-slate-700">
              <div>
                <div className="flex justify-between items-center mb-1.5">
                  <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300">
                    No. Payment (PP) *
                  </label>
                  {editingId == null && isManualPaymentNo && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsManualPaymentNo(false);
                        setFormData((prev) => ({
                          ...prev,
                          paymentNo: generatePaymentNumber(prev.date, payments),
                        }));
                      }}
                      className="text-[11px] text-blue-500 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Reset Auto
                    </button>
                  )}
                </div>
                <input
                  required
                  type="text"
                  name="paymentNo"
                  placeholder="PP-26120001"
                  value={formData.paymentNo}
                  onChange={(e) => {
                    setIsManualPaymentNo(true);
                    setFormData((prev) => ({ ...prev, paymentNo: e.target.value }));
                  }}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm font-mono font-bold text-rose-600 dark:text-rose-400 outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Tanggal Bayar *
                </label>
                <input
                  required
                  type="date"
                  name="date"
                  value={formData.date}
                  onChange={(e) => {
                    const nextDate = e.target.value;
                    setFormData((prev) => ({
                      ...prev,
                      date: nextDate,
                      paymentNo:
                        editingId == null && !isManualPaymentNo
                          ? generatePaymentNumber(nextDate, payments)
                          : prev.paymentNo,
                    }));
                  }}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Pilih Purchase Invoice Belum Lunas
                </label>
                <select
                  value={formData.invoice_reference}
                  onChange={(e) => handleSelectInvoice(e.target.value)}
                  disabled={editingId != null}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer disabled:opacity-60"
                >
                  <option value="">-- Pilih No. Purchase Invoice ({unpaidInvoices.length} aktif) --</option>
                  {editingId != null &&
                    formData.invoice_reference &&
                    !unpaidInvoices.some((inv) => inv.invoice_number === formData.invoice_reference) && (
                      <option value={formData.invoice_reference}>
                        {formData.invoice_reference} - {formData.vendorName || 'Supplier'}
                      </option>
                  )}
                  {unpaidInvoices.map((inv, idx) => (
                    <option key={`${inv.invoice_number || inv.id}-${idx}`} value={inv.invoice_number}>
                      {inv.invoice_number} - {inv._supplierName} (Sisa: {formatRupiah(inv._remaining)})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Nama Supplier / Vendor *
                </label>
                <input
                  required
                  type="text"
                  list="pp-supplier-options"
                  name="vendorName"
                  value={formData.vendorName}
                  onChange={(e) => setFormData((prev) => ({ ...prev, vendorName: e.target.value }))}
                  placeholder="Pilih atau ketik nama supplier..."
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                />
                <datalist id="pp-supplier-options">
                  {supplierOptions.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Akun Sumber Dana (Kas &amp; Bank)
                </label>
                <select
                  name="paymentMethod"
                  value={formData.paymentMethod}
                  onChange={(e) => setFormData((prev) => ({ ...prev, paymentMethod: e.target.value }))}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
                >
                  {paymentMethodSelectOptions.map((method) => (
                    <option key={method} value={method}>{method}</option>
                  ))}
                </select>
              </div>
            </div>

            {formData.invoice_reference && formData.invoiceTotal > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 rounded-xl p-5">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Total Tagihan Supplier
                  </p>
                  <p className="text-lg font-bold text-slate-900 dark:text-slate-200 mt-1">
                    {formatRupiah(formData.invoiceTotal)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Sudah Dibayar Sebelumnya
                  </p>
                  <p className="text-lg font-bold text-sky-600 dark:text-sky-400 mt-1">
                    {formatRupiah(formData.alreadyPaid)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Sisa Utang Tagihan
                  </p>
                  <p className="text-lg font-extrabold text-amber-600 dark:text-amber-400 mt-1">
                    {formatRupiah(formData.remainingBalance)}
                  </p>
                </div>
              </div>
            )}

            <div className="bg-slate-50 dark:bg-slate-900/70 p-5 rounded-xl border border-slate-200 dark:border-slate-700 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <div className="flex justify-between items-center mb-1.5">
                    <label className="block text-xs font-semibold uppercase text-rose-600 dark:text-rose-400">
                      Nominal Dibayarkan (Rp) *
                    </label>
                    {formData.remainingBalance > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setFormData((prev) => ({ ...prev, amount: prev.remainingBalance }));
                          setError('');
                        }}
                        className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        Lunasi Sisa ({formatRupiah(formData.remainingBalance)})
                      </button>
                    )}
                  </div>
                  <input
                    required
                    type="number"
                    min="1"
                    step="any"
                    name="amount"
                    value={formData.amount}
                    onChange={(e) => {
                      setFormData((prev) => ({ ...prev, amount: e.target.value }));
                      if (error) setError('');
                    }}
                    placeholder="Masukkan nominal pembayaran..."
                    className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-rose-400 dark:border-rose-500/60 rounded-lg text-base font-extrabold text-rose-600 dark:text-rose-400 outline-none focus:border-rose-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                    Keterangan / Referensi
                  </label>
                  <input
                    type="text"
                    name="notes"
                    value={formData.notes}
                    onChange={(e) => setFormData((prev) => ({ ...prev, notes: e.target.value }))}
                    placeholder="Contoh: Pelunasan Purchase Invoice / DP..."
                    className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row justify-between sm:items-center gap-2">
                <p className="text-xs italic text-slate-500 dark:text-slate-400">
                  Terbilang: {liveAmountNum > 0 ? terbilang(liveAmountNum) : 'Nol Rupiah'}
                </p>
                {formData.invoiceTotal > 0 && liveAmountNum > 0 && (
                  <span
                    className={`px-2.5 py-1 rounded-full text-xs font-semibold w-max ${
                      liveAmountNum >= formData.remainingBalance
                        ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                        : 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30'
                    }`}
                  >
                    {liveAmountNum > formData.remainingBalance + 1
                      ? 'Melebihi sisa utang'
                      : liveAmountNum >= formData.remainingBalance
                        ? 'Status Faktur: PAID (Lunas)'
                        : `Status Faktur: PARTIAL (Sisa ${formatRupiah(remainingAfterPay)})`}
                  </span>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-4 border-t border-gray-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => {
                  setViewMode('list');
                  setEditingId(null);
                  setIsManualPaymentNo(false);
                  setError('');
                }}
                disabled={saving}
                className="px-4 py-2 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 rounded-lg text-sm font-medium transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white px-5 py-2 rounded-lg text-sm font-medium transition cursor-pointer"
              >
                {saving ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                <span>
                  {saving
                    ? 'Menyimpan...'
                    : editingId != null
                      ? 'Simpan Perubahan'
                      : 'Simpan & Update Utang'}
                </span>
              </button>
            </div>
          </form>
        </div>
      ) : selectedPayment ? (
        /* Mode Detail Bukti Pembayaran */
        <div className="space-y-5">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center border-b border-gray-200 dark:border-slate-700 pb-4 gap-4">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setSelectedPayment(null)}
                className="p-2 rounded-lg bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  Detail Purchase Payment —{' '}
                  <span className="font-mono text-rose-600 dark:text-rose-400">
                    {selectedPayment.paymentNo || selectedPayment.payment_no}
                  </span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                  <Calendar className="w-3.5 h-3.5" /> {extractCleanDate(selectedPayment) || '-'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="px-3 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1.5 bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/30">
                <CheckCircle2 className="w-3.5 h-3.5" /> Dibayarkan
              </span>
              <button
                type="button"
                onClick={() => handleOpenEditForm(selectedPayment)}
                className="flex items-center gap-1.5 bg-amber-600 hover:bg-amber-700 text-white px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" /> Edit
              </button>
              <button
                type="button"
                onClick={() => handlePrint(selectedPayment)}
                className="flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" /> Cetak Bukti Kas Keluar
              </button>
              <button
                type="button"
                onClick={() => handleDelete(selectedPayment)}
                className="flex items-center gap-1.5 bg-rose-50 dark:bg-rose-500/20 hover:bg-rose-100 dark:hover:bg-rose-500/35 text-rose-600 dark:text-rose-300 border border-rose-200 dark:border-rose-500/30 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> Hapus
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5 bg-slate-50 dark:bg-slate-900/70 p-5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm">
            <div className="space-y-3">
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 uppercase font-semibold">
                  Dibayarkan Ke (Supplier)
                </p>
                <p className="font-bold text-slate-900 dark:text-white mt-0.5">
                  {selectedPayment.vendorName || selectedPayment.vendor_name || '-'}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 uppercase font-semibold">
                  Referensi Purchase Invoice
                </p>
                <p className="font-mono font-semibold text-blue-600 dark:text-blue-400 mt-0.5">
                  {selectedPayment.invoice_reference || '-'}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 uppercase font-semibold">
                  Keterangan
                </p>
                <p className="text-slate-700 dark:text-slate-300 mt-0.5">
                  {selectedPayment.notes || '-'}
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 uppercase font-semibold">
                  Akun Sumber Dana
                </p>
                <p className="text-slate-800 dark:text-slate-200 font-semibold mt-0.5">
                  {selectedPayment.paymentMethod || selectedPayment.payment_method || '-'}
                </p>
              </div>
              <div className="pt-3 border-t border-slate-200 dark:border-slate-700">
                <p className="text-[11px] text-slate-500 dark:text-slate-400 uppercase font-semibold">
                  Nominal Dibayar
                </p>
                <p className="text-2xl font-extrabold text-rose-600 dark:text-rose-400 mt-1">
                  {formatRupiah(selectedPayment.amount)}
                </p>
              </div>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 text-xs italic text-slate-500 dark:text-slate-400">
            Terbilang: {terbilang(selectedPayment.amount)}
          </div>
        </div>
      ) : activeTab === 'list' ? (
        /* ---------- TAB 1: TABEL DAFTAR UTAMA ---------- */
        <div>
          <div className="flex justify-between items-center mb-3">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              {monthFilter === 'ALL'
                ? 'Semua Purchase Payment'
                : `Purchase Payment Bulan ${formatMonthLabel(monthFilter)}`}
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
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">No. Payment / Supplier</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Tanggal</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Ref. Invoice</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Akun Keluar</th>
                  <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Nominal Dibayar</th>
                  <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Status</th>
                  <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Aksi</th>
                </tr>
              </thead>
              <tbody className="bg-white dark:bg-slate-800 divide-y divide-gray-200 dark:divide-slate-700">
                {loading && payments.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="px-6 py-8 text-center text-sm text-slate-400">
                      <RefreshCw className="h-4 w-4 animate-spin inline mr-2" /> Memuat data pembayaran...
                    </td>
                  </tr>
                ) : pagination.paginatedItems.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="px-6 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                      {searchTerm
                        ? `Tidak ada bukti pembayaran yang cocok dengan "${searchTerm}".`
                        : 'Belum ada bukti pembayaran pembelian (Purchase Payment).'}
                    </td>
                  </tr>
                ) : (
                  pagination.paginatedItems.map((item, idx) => (
                    <tr
                      key={item.id || `${item.paymentNo || item.payment_no}-${idx}`}
                      className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition"
                    >
                      <td className="px-6 py-4 whitespace-nowrap text-sm">
                        <div className="font-mono font-bold text-rose-600 dark:text-rose-400">
                          {item.paymentNo || item.payment_no}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {item.vendorName || item.vendor_name}
                        </div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500 dark:text-slate-300">
                        {extractCleanDate(item) || '-'}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-mono text-blue-600 dark:text-blue-400">
                        {item.invoice_reference || '-'}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-xs text-slate-600 dark:text-slate-400">
                        {item.paymentMethod || item.payment_method}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-bold text-rose-600 dark:text-rose-400">
                        {formatRupiah(item.amount)}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-center text-sm">
                        <span className="px-2.5 py-1 rounded-full text-xs font-semibold border inline-flex items-center w-max bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/30">
                          Dibayarkan
                        </span>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-center text-xs font-medium">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedPayment(normalizePaymentRecord(item))}
                            className="text-indigo-700 dark:text-indigo-200 bg-indigo-100 dark:bg-indigo-600/30 hover:bg-indigo-200 dark:hover:bg-indigo-600/50 border border-indigo-200 dark:border-indigo-500/40 px-2.5 py-1.5 rounded-md transition cursor-pointer inline-flex items-center gap-1"
                            title="Lihat Detail Pembayaran"
                          >
                            <Eye className="h-3.5 w-3.5" /> Detail
                          </button>

                          <button
                            type="button"
                            onClick={() => handleOpenEditForm(item)}
                            className="text-amber-700 dark:text-amber-200 bg-amber-100 dark:bg-amber-600/25 hover:bg-amber-200 dark:hover:bg-amber-600/40 border border-amber-200 dark:border-amber-500/40 px-2.5 py-1.5 rounded-md transition cursor-pointer inline-flex items-center gap-1"
                            title="Edit Pembayaran"
                          >
                            <Edit3 className="h-3.5 w-3.5" /> Edit
                          </button>

                          <button
                            type="button"
                            onClick={() => handlePrint(item)}
                            className="text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 px-2.5 py-1.5 rounded-md transition cursor-pointer inline-flex items-center gap-1"
                            title="Cetak Bukti Pengeluaran Kas"
                          >
                            <Printer className="h-3.5 w-3.5" /> Cetak
                          </button>

                          <button
                            type="button"
                            onClick={() => handleDelete(item)}
                            className="text-rose-600 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/20 hover:bg-rose-100 dark:hover:bg-rose-500/35 border border-rose-200 dark:border-rose-500/30 p-1.5 rounded-md transition cursor-pointer inline-flex items-center"
                            title="Hapus Pembayaran"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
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
                Catatan History Purchase Payment Per Bulan
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Rekap pembayaran ke supplier otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk langsung membuka rinciannya.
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
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Total Transaksi</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Supplier Dibayar</th>
                  <th className="px-6 py-3 text-right text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Total Pengeluaran</th>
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
                            <Calendar className="h-4 w-4 text-rose-400" />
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
                          {rec.totalTx} Bukti Bayar
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-sky-600 dark:text-sky-400 font-semibold">
                          {rec.vendorCount} Supplier
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-right text-sm font-bold text-rose-600 dark:text-rose-400">
                          {formatRupiah(rec.totalAmount)}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              disabled={rec.totalTx === 0 || exporting}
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
                                    Rincian Pembayaran Pembelian — {rec.label}
                                  </h3>
                                  <p className="text-xs text-slate-500 dark:text-slate-400">
                                    Total {rec.totalTx} transaksi &bull; Total Kas/Bank Keluar: {formatRupiah(rec.totalAmount)}
                                  </p>
                                </div>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={rec.totalTx === 0 || exporting}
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
                                  Tidak ada catatan pembayaran supplier pada bulan {rec.label}.
                                </p>
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                                    <thead>
                                      <tr className="text-left text-xs uppercase text-slate-500 dark:text-slate-400">
                                        <th className="py-2 px-3">Tanggal</th>
                                        <th className="py-2 px-3">No. Payment</th>
                                        <th className="py-2 px-3">Supplier</th>
                                        <th className="py-2 px-3">Ref. Invoice</th>
                                        <th className="py-2 px-3">Akun Keluar</th>
                                        <th className="py-2 px-3 text-right">Nominal Dibayar</th>
                                        <th className="py-2 px-3 text-center">Aksi</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                      {rec.items.map((pay, i) => (
                                        <tr key={pay.id || i} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                          <td className="py-2 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                            {extractCleanDate(pay) || '-'}
                                          </td>
                                          <td className="py-2 px-3 font-mono font-bold text-rose-600 dark:text-rose-400 whitespace-nowrap">
                                            {pay.paymentNo || pay.payment_no}
                                          </td>
                                          <td className="py-2 px-3 text-slate-800 dark:text-white font-medium">
                                            {pay.vendorName || pay.vendor_name}
                                          </td>
                                          <td className="py-2 px-3 font-mono text-blue-600 dark:text-blue-400 text-xs">
                                            {pay.invoice_reference || '-'}
                                          </td>
                                          <td className="py-2 px-3 text-slate-500 dark:text-slate-400 text-xs">
                                            {pay.paymentMethod || pay.payment_method}
                                          </td>
                                          <td className="py-2 px-3 text-right font-semibold text-rose-600 dark:text-rose-400 whitespace-nowrap">
                                            {formatRupiah(pay.amount)}
                                          </td>
                                          <td className="py-2 px-3 text-center whitespace-nowrap">
                                            <div className="inline-flex items-center gap-2">
                                              <button
                                                type="button"
                                                onClick={() => setSelectedPayment(normalizePaymentRecord(pay))}
                                                className="text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                              >
                                                <Eye className="h-3.5 w-3.5" /> Detail
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => handleOpenEditForm(pay)}
                                                className="text-amber-600 dark:text-amber-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                              >
                                                <Edit3 className="h-3.5 w-3.5" /> Edit
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => handlePrint(pay)}
                                                className="text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                              >
                                                <Printer className="h-3.5 w-3.5" /> Cetak
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => handleDelete(pay)}
                                                className="text-rose-600 dark:text-rose-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                              >
                                                <Trash2 className="h-3.5 w-3.5" /> Hapus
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