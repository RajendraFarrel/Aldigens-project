import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import * as XLSX from 'xlsx';
import {
  FileText, Plus, PlusCircle, ArrowLeft, Save, Trash2, Printer, CheckCircle2,
  RefreshCw, Calendar, DollarSign, List, History, ChevronRight, BookOpen,
  Landmark, Search, Eye, X, Clock, FileSpreadsheet,
} from 'lucide-react';
import api, { getMasterSettings } from '../services/api';
import logoPerusahaan from '../../LOGO ALDIGENS2.jpeg';
import { swalError, swalConfirm, swalSuccess, swalToast } from '../utils/swal';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';

const INVOICE_STORAGE_KEY = 'aldigens_invoices';
const INVOICE_BANK_CACHE_KEY = 'aldigens_invoice_bank_cache';
const MASTER_SETTINGS_CACHE_KEY = 'aldigens_master_settings';
const DO_STORAGE_KEY = 'aldigens_delivery_orders';
const SO_STORAGE_KEY = 'aldigens_sales_orders';

const INACTIVE_INVOICE_STATUSES = ['cancelled', 'batal', 'void', 'rejected'];
const BILLABLE_DO_STATUSES = [
  'ready', 'ready to ship', 'shipped', 'delivered', 'approved', 'bast signed',
];

const normKey = (val) => String(val ?? '').trim().toLowerCase();

const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

const readCache = (keys) => {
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

const cleanSettingText = (val) => {
  if (val === null || val === undefined) return '';
  const text = String(val).trim();
  return text === '-' ? '' : text;
};

const parseMetaObject = (raw) => {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
};

const pickFirstText = (sources, keys) => {
  for (const src of sources) {
    if (!src || typeof src !== 'object') continue;
    for (const k of keys) {
      const val = cleanSettingText(src[k]);
      if (val) return val;
    }
  }
  return '';
};

const looksLikeAccountNumber = (val) => {
  const s = cleanSettingText(val);
  if (!s) return false;
  return /\d/.test(s) && /^[\d.\-\s/]+$/.test(s);
};

const parseNumericValue = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (v === null || v === undefined) return 0;
  let s = String(v).trim();
  if (!s) return 0;
  s = s.replace(/^rp\.?\s*/i, '').trim();
  if (/^-?\d+(\.\d+)?$/.test(s)) {
    const n = Number(s);
    return Number.isFinite(n) ? n : 0;
  }
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) {
    const n = Number(s.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
  }
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) {
    const n = Number(s.replace(/,/g, ''));
    return Number.isFinite(n) ? n : 0;
  }
  const n = Number(s.replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

const getItemsArray = (obj) => {
  if (!obj || typeof obj !== 'object') return [];
  const candidates = [
    obj.items,
    obj.details,
    obj.sales_order_items,
    obj.salesOrderItems,
    obj.delivery_order_items,
    obj.deliveryOrderItems,
    obj.lines,
  ];
  return (
    candidates.find((arr) => Array.isArray(arr) && arr.length > 0) ||
    candidates.find((arr) => Array.isArray(arr)) ||
    []
  );
};

const pickPositivePrice = (obj) => {
  if (!obj || typeof obj !== 'object') return 0;
  const keys = ['unit_price', 'price', 'harga', 'harga_satuan', 'selling_price', 'rate', 'amount_per_unit'];
  for (const k of keys) {
    const n = parseNumericValue(obj[k]);
    if (n > 0) return n;
  }
  return 0;
};

const isValidDbId = (id) => {
  const num = Number(id);
  return Number.isInteger(num) && num > 0 && num < 2147483647;
};

const extractCleanDate = (item) => {
  const raw = String(item?.date || item?.invoice_date || item?.created_at || '');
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

const PRINT_COMPANY = {
  name: 'PT. ALDIGENS PUTERA PERSADA',
  address: ['Ruko Bekasi Mas Blok C-25', 'Jl. Jend Ahmad Yani, Margajaya', 'Bekasi Selatan - 17141'],
};
const PRINT_DOC_TITLE = 'INVOICE';
const PRINT_PARTY_LABEL = 'Pelanggan';
const PRINT_SHOW_PAYMENT_INFO = true;
const PRINT_PAYMENT_INFO = {
  accountName: 'PT. ALDIGENS PUTERA PERSADA',
  bankName: 'BANK PERMATA',
  accountNo: '070.224.339-4',
};
const PRINT_SIGNER = { name: 'KHAFID YUSUF', title: 'Direktur' };

const DEFAULT_BANK_ACCOUNT_OPTIONS = [
  {
    key: 'BANK PERMATA',
    code: 'PERMATA',
    label: 'BANK PERMATA',
    bankName: 'BANK PERMATA',
    accountNo: '070.224.339-4',
    accountName: 'PT. ALDIGENS PUTERA PERSADA',
  },
  {
    key: 'MAYBANK',
    code: 'MAYBANK',
    label: 'MAYBANK',
    bankName: 'MAYBANK',
    accountNo: '',
    accountName: 'PT. ALDIGENS PUTERA PERSADA',
  },
  {
    key: 'BCA',
    code: 'BCA',
    label: 'BCA',
    bankName: 'BCA',
    accountNo: '',
    accountName: 'PT. ALDIGENS PUTERA PERSADA',
  },
  {
    key: 'MANDIRI',
    code: 'MANDIRI',
    label: 'MANDIRI',
    bankName: 'MANDIRI',
    accountNo: '',
    accountName: 'PT. ALDIGENS PUTERA PERSADA',
  },
  {
    key: 'BNI',
    code: 'BNI',
    label: 'BNI',
    bankName: 'BNI',
    accountNo: '',
    accountName: 'PT. ALDIGENS PUTERA PERSADA',
  },
  {
    key: 'BRI',
    code: 'BRI',
    label: 'BRI',
    bankName: 'BRI',
    accountNo: '',
    accountName: 'PT. ALDIGENS PUTERA PERSADA',
  },
];

const buildBankAccountOptions = (rows, fallbackOptions = []) => {
  const categoryList = [
    'bank_accounts', 'bank_account', 'banks', 'bank', 'rekening_bank', 'rekening', 'bank_rekening',
  ];

  const activeRows = (Array.isArray(rows) ? rows : []).filter((item) => {
    const cat = normKey(item?.category);
    if (!categoryList.includes(cat)) return false;
    if (item?.is_active === undefined || item?.is_active === null) return true;
    return item.is_active === true || item.is_active === 1 || item.is_active === '1';
  });

  const seenKeys = new Set();
  const seenBankNo = new Set();
  const options = [];

  activeRows.forEach((item, idx) => {
    const meta = {
      ...parseMetaObject(item?.config),
      ...parseMetaObject(item?.detail),
      ...parseMetaObject(item?.details),
      ...parseMetaObject(item?.extra),
      ...parseMetaObject(item?.extra_data),
      ...parseMetaObject(item?.metadata),
      ...parseMetaObject(item?.meta),
    };
    const sources = [item, meta];

    const code = pickFirstText(sources, ['code', 'bank_code', 'kode_bank', 'kode']);
    const bankName =
      pickFirstText(sources, ['name', 'bank_name', 'nama_bank', 'label']) ||
      code ||
      cleanSettingText(item?.value);

    if (!bankName) return;

    let accountNo = pickFirstText(sources, [
      'account_no', 'account_number', 'accountNo', 'bank_account_no', 'bank_account_number',
      'no_rekening', 'nomor_rekening', 'rekening', 'no_rek', 'rek_no', 'number',
    ]);

    if (!accountNo) {
      const candidateValue = pickFirstText(sources, ['value', 'secondary_value', 'sub_value']);
      if (
        candidateValue &&
        normKey(candidateValue) !== normKey(bankName) &&
        normKey(candidateValue) !== normKey(code) &&
        /\d/.test(candidateValue)
      ) {
        accountNo = candidateValue;
      }
    }

    if (!accountNo) {
      const candidateDesc = pickFirstText(sources, ['description', 'notes', 'note']);
      if (looksLikeAccountNumber(candidateDesc)) {
        accountNo = candidateDesc;
      }
    }

    let accountName = pickFirstText(sources, [
      'account_name', 'accountName', 'bank_account_name', 'atas_nama',
      'owner_name', 'owner', 'holder_name', 'holder', 'nama_rekening', 'account_holder',
    ]);

    if (!accountName) {
      const candidateDesc = pickFirstText(sources, ['description', 'notes', 'note']);
      if (candidateDesc && candidateDesc !== accountNo && !looksLikeAccountNumber(candidateDesc)) {
        accountName = candidateDesc;
      }
    }

    const dedupeKey = `${normKey(bankName)}|${normKey(accountNo)}`;
    if (seenBankNo.has(dedupeKey)) return;
    seenBankNo.add(dedupeKey);

    let key = bankName;
    if (seenKeys.has(normKey(key))) {
      key = accountNo ? `${bankName} - ${accountNo}` : `${bankName} #${idx + 1}`;
    }
    seenKeys.add(normKey(key));

    options.push({
      key,
      code,
      label: bankName,
      bankName,
      accountNo,
      accountName: accountName || PRINT_PAYMENT_INFO.accountName,
    });
  });

  if (options.length === 0) {
    return fallbackOptions;
  }

  return options;
};

const formatBankPayloadString = ({ bankName = '', accountNo = '', accountName = '' } = {}) => {
  const bName = String(bankName || '').trim();
  const bNo = String(accountNo || '').trim();
  const bOwner = String(accountName || '').trim();
  if (!bName && !bNo) return '';
  let text = bName;
  if (bNo) text = text ? `${text} - ${bNo}` : bNo;
  if (bOwner) text = `${text} a.n. ${bOwner}`;
  return text;
};

const resolveBankInfo = (inv = {}) => {
  const objBank = inv.bank_account && typeof inv.bank_account === 'object' ? inv.bank_account : null;
  let bankName = String(inv.bank_name ?? objBank?.bank_name ?? objBank?.bankName ?? '').trim();
  let accountNo = String(
    inv.bank_account_no ?? inv.bank_account_number ?? objBank?.account_no ?? objBank?.accountNo ?? objBank?.number ?? ''
  ).trim();
  let accountName = String(
    inv.bank_account_name ?? objBank?.account_name ?? objBank?.accountName ?? ''
  ).trim();

  if (!bankName && !accountNo && typeof inv.bank_account === 'string') {
    const rawStr = inv.bank_account.trim();
    if (rawStr) {
      const [beforeAn, afterAn] = rawStr.split(/\s+a\.n\.\s*/i);
      const dashIdx = beforeAn.indexOf(' - ');
      if (dashIdx > -1) {
        bankName = beforeAn.slice(0, dashIdx).trim();
        accountNo = beforeAn.slice(dashIdx + 3).trim();
      } else {
        bankName = beforeAn.trim();
      }
      if (afterAn && !accountName) accountName = afterAn.trim();
    }
  }

  const hasExplicitBank = Boolean(bankName || accountNo || accountName);
  if (!hasExplicitBank) {
    return { ...PRINT_PAYMENT_INFO };
  }

  return {
    bankName: bankName || '-',
    accountNo,
    accountName: accountName || PRINT_PAYMENT_INFO.accountName,
  };
};

const loadBankCache = () => {
  try {
    const parsed = JSON.parse(localStorage.getItem(INVOICE_BANK_CACHE_KEY) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

const saveBankCacheEntry = (invoiceNumber, bankInfo) => {
  const key = normKey(invoiceNumber);
  if (!key || !bankInfo) return;
  try {
    const cache = loadBankCache();
    cache[key] = {
      bankName: String(bankInfo.bankName || '').trim(),
      accountNo: String(bankInfo.accountNo || '').trim(),
      accountName: String(bankInfo.accountName || PRINT_PAYMENT_INFO.accountName).trim(),
    };
    localStorage.setItem(INVOICE_BANK_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Abaikan error penyimpanan lokal
  }
};

const statusBadgeClass = (status) => {
  const s = normKey(status || 'unpaid');
  if (s === 'paid') {
    return 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
  }
  if (s === 'partial') {
    return 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/30';
  }
  if (s === 'unpaid') {
    return 'bg-rose-500/20 text-rose-700 dark:text-rose-300 border-rose-500/30';
  }
  if (s === 'cancelled' || s === 'batal' || s === 'void' || s === 'rejected') {
    return 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-600';
  }
  return 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-600';
};

const P_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const P_ONES = [
  '', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven',
  'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
];
const P_TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const P_SCALES = ['', 'thousand', 'million', 'billion', 'trillion'];

const pEsc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pLines = (v) => pEsc(v).replace(/\r?\n/g, '<br/>');
const pFmt = (n) => Number(n || 0).toLocaleString('id-ID', { maximumFractionDigits: 2 });

const pDate = (value) => {
  if (!value) return '-';
  const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(value);
  return `${Number(m[3])} ${P_MONTHS[Number(m[2]) - 1]} ${m[1]}`;
};

const pDaysBetween = (a, b) => {
  const d1 = Date.parse(String(a || '').slice(0, 10));
  const d2 = Date.parse(String(b || '').slice(0, 10));
  return Number.isNaN(d1) || Number.isNaN(d2) ? null : Math.round((d2 - d1) / 86400000);
};

const pBelow1000 = (num) => {
  const words = [];
  let n = num;
  if (n >= 100) {
    words.push(`${P_ONES[Math.floor(n / 100)]} hundred`);
    n %= 100;
  }
  if (n >= 20) {
    words.push(P_TENS[Math.floor(n / 10)] + (n % 10 ? `-${P_ONES[n % 10]}` : ''));
  } else if (n > 0) {
    words.push(P_ONES[n]);
  }
  return words.join(' ');
};

const pWords = (value) => {
  let n = Math.floor(Math.abs(Number(value) || 0));
  if (n === 0) return 'Zero Rupiah';
  const chunks = [];
  let scale = 0;
  while (n > 0) {
    const chunk = n % 1000;
    if (chunk) chunks.unshift(`${pBelow1000(chunk)}${P_SCALES[scale] ? ` ${P_SCALES[scale]}` : ''}`);
    n = Math.floor(n / 1000);
    scale += 1;
  }
  const text = chunks.join(' ');
  return `${text.charAt(0).toUpperCase()}${text.slice(1)} Rupiah`;
};

const pTerbilang = (value) => pWords(value);

const calcLineTotal = (item) => {
  const qty = Number(item.qty ?? item.quantity ?? 0);
  const price = Number(item.unit_price ?? item.price ?? 0);
  const disc = Number(item.discount ?? item.discount_percent ?? item.disc_percent ?? 0);
  return qty * price * (1 - disc / 100);
};

const calcInvoiceGrandTotal = (inv = {}) => {
  if (inv.grand_total != null) return Number(inv.grand_total || 0);
  if (inv.total_amount != null) return Number(inv.total_amount || 0);
  const rawItems = inv.items || inv.details || inv.lines || [];
  const subTotal = inv.sub_total ?? inv.subtotal ?? rawItems.reduce((acc, it) => acc + calcLineTotal(it), 0);
  const taxPct = Number(inv.tax_percentage ?? 0);
  const tax = inv.tax_amount ?? inv.tax ?? Math.round(Number(subTotal) * (taxPct / 100));
  return Number(subTotal) + Number(tax);
};

const normalizeInvoiceForPrint = (inv = {}) => {
  const rawItems = inv.items || inv.details || inv.lines || [];
  const items = rawItems.map((it) => {
    const qty = Number(it.qty ?? it.quantity ?? 0);
    const price = Number(it.unit_price ?? it.price ?? 0);
    const disc = Number(it.discount ?? it.discount_percent ?? it.disc_percent ?? 0);
    return {
      code: it.part_number || it.code || '',
      name: it.description || it.name || '',
      qty,
      price,
      disc,
      total: Number(qty * price * (1 - disc / 100)),
    };
  });

  const taxPct = Number(inv.tax_percentage ?? 0);
  let subTotal = inv.sub_total ?? inv.subtotal ?? (items.length ? items.reduce((s, i) => s + i.total, 0) : null);
  let tax = inv.tax_amount ?? inv.tax ?? null;
  let grand = inv.grand_total ?? inv.total_amount ?? null;

  if (subTotal == null) {
    subTotal = grand != null
      ? (tax != null ? Number(grand) - Number(tax) : Math.round(Number(grand) / (1 + taxPct / 100)))
      : 0;
  }
  if (tax == null) tax = Math.round(Number(subTotal) * (taxPct / 100));
  if (grand == null) grand = Number(subTotal) + Number(tax);

  const invoiceDate = inv.invoice_date || inv.date;
  const days = pDaysBetween(invoiceDate, inv.due_date);

  return {
    number: inv.invoice_number || '-',
    date: pDate(invoiceDate),
    term: days == null ? 'Net 30' : days > 0 ? `Net ${days}` : 'Tunai',
    refPo: inv.do_reference || inv.do_number || '-',
    partyName: inv.customer_name || '-',
    partyAddress: inv.customer_address || '',
    payment: resolveBankInfo(inv),
    items,
    subTotal: Number(subTotal),
    tax: Number(tax),
    taxPct,
    grand: Number(grand),
  };
};

const PRINT_INVOICE_STYLE = `
  @page { size: A4 portrait; margin: 0; }
- { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 10px; color: #000; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .page { padding: 10mm 14mm; }
  .script { font-family: 'Comic Sans MS', 'Comic Sans', 'Comic Neue', cursive; }

  .head { display: flex; justify-content: space-between; align-items: flex-start; }
  .logo { width: 62mm; height: auto; display: block; margin-bottom: 2mm; filter: brightness(1.06); }
  .co-name { font-weight: 700; }
  .co-addr { line-height: 1.35; }
  .head-right { text-align: right; padding-top: 9mm; }
  .doc-title { font-size: 17px; font-weight: 700; text-decoration: underline; letter-spacing: .4px; }
  .doc-no { font-size: 12px; font-weight: 700; margin-top: 2px; }

  .party { display: flex; justify-content: space-between; margin-top: 10mm; }
  .party-left { flex: 0 0 56%; line-height: 1.4; }
  .party-left .name { font-weight: 700; margin: 3px 0 7px; }
  .meta { text-align: right; line-height: 2; }

  .items { width: 100%; border-collapse: collapse; table-layout: fixed; margin-top: 2mm; }
  .items th { border: 1px solid #000; padding: 4px; font-weight: 700; text-align: center; background: #ececec; }
  .items td { border-left: 1px solid #000; border-right: 1px solid #000; padding: 1px 5px; vertical-align: top; word-wrap: break-word; }
  .items tr.fill td { border-bottom: 1px solid #000; }
  .items .r { text-align: right; }
  .items .c { text-align: center; }

  .totals { width: 100%; border-collapse: collapse; table-layout: fixed; }
  .totals td { border: 1px solid #000; padding: 3px 8px; height: 6.2mm; }
  .totals tr.last td { height: 9mm; }
  .totals .l { width: 20.5%; text-align: right; }
  .totals .v { width: 21%; text-align: right; }
  .totals .words { width: 58.5%; vertical-align: middle; }
  .totals .strong { font-weight: 700; }

  .pay { margin-top: 3mm; line-height: 1.7; page-break-inside: avoid; }
  .pay table { border-collapse: collapse; }
  .pay td { padding: 2px 6px 2px 0; }
  .sign { margin-top: 10mm; page-break-inside: avoid; }
  .sign .space { height: 22mm; }
  .sign .line { border-top: 1px dashed #000; width: 52mm; margin: 2px 0; }
`;

function buildInvoiceHtml(rawInvoice, { autoPrint = false, logoUrl = '' } = {}) {
  const d = normalizeInvoiceForPrint(rawInvoice);

  const rows = d.items
    .map(
      (it, idx) => `
        <tr>
          <td class="c">${idx + 1}</td>
          <td>${pEsc(it.code)}</td>
          <td>${pEsc(it.name)}</td>
          <td class="c">${pFmt(it.qty)}</td>
          <td class="r">${pFmt(it.price)}</td>
          <td class="c">${pFmt(it.disc)}</td>
          <td class="r">${pFmt(it.total)}</td>
        </tr>`
    )
    .join('');

  const fillHeightMm = Math.max(0, 78 - d.items.length * 5);

  const logoTag = logoUrl
    ? `<img class="logo" src="${pEsc(logoUrl)}" alt="PT. Aldigens Putera Persada" onerror="this.style.display='none'" />`
    : '';

  const paymentBlock = PRINT_SHOW_PAYMENT_INFO
    ? `<div class="pay script">
        Mohon Pembayaran dilakukan ke Account kami sbb :
        <table class="script">
          <tr><td>Nama Account</td><td>: ${pEsc(d.payment.accountName)}</td></tr>
          <tr><td>Nama Bank</td><td>: ${pEsc(d.payment.bankName)}</td></tr>
          <tr><td>Account No</td><td>: ${pEsc(d.payment.accountNo || '......................')}</td></tr>
        </table>
      </div>`
    : '';

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${pEsc(PRINT_DOC_TITLE)} ${pEsc(d.number)}</title>
  <style>${PRINT_INVOICE_STYLE}</style>
</head>
<body>
<div class="page">
  <div class="head">
    <div class="head-left">
      ${logoTag}
      <div class="co-name">${pEsc(PRINT_COMPANY.name)}</div>
      <div class="co-addr">${PRINT_COMPANY.address.map(pEsc).join('<br/>')}</div>
    </div>
    <div class="head-right">
      <div class="doc-title">${pEsc(PRINT_DOC_TITLE)}</div>
      <div class="doc-no">No. ${pEsc(d.number)}</div>
    </div>
  </div>

  <div class="party">
    <div class="party-left">
      <div>${pEsc(PRINT_PARTY_LABEL)} :</div>
      <div class="name">${pEsc(d.partyName)}</div>
      <div>${pLines(d.partyAddress)}</div>
    </div>
    <div class="meta">
      <div>Tanggal : ${pEsc(d.date)}</div>
      <div>Term Pembayaran : ${pEsc(d.term)}</div>
      <div>Reff D.O. No : ${pEsc(d.refPo)}</div>
      <div>Mata Uang : Rupiah</div>
    </div>
  </div>

  <table class="items">
    <colgroup>
      <col style="width:5.5%" /><col style="width:29%" /><col style="width:26.5%" />
      <col style="width:6%" /><col style="width:12.5%" /><col style="width:6.5%" /><col style="width:14%" />
    </colgroup>
    <thead>
      <tr><th>No.</th><th>Kode Barang</th><th>Nama Barang</th><th>Qty</th><th>Harga @</th><th>Disc %</th><th>Total</th></tr>
    </thead>
    <tbody>
      ${rows}
      <tr class="fill"><td style="height:${fillHeightMm}mm"></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
    </tbody>
  </table>

  <table class="totals">
    <tr><td class="words"></td><td class="l">Sub Total :</td><td class="v">${pFmt(d.subTotal)}</td></tr>
    <tr><td class="words"></td><td class="l">PPN ${pEsc(d.taxPct)} % :</td><td class="v">${pFmt(d.tax)}</td></tr>
    <tr class="last"><td class="words">${pEsc(pTerbilang(d.grand))}</td><td class="l strong">TOTAL :</td><td class="v">${pFmt(d.grand)}</td></tr>
  </table>

  ${paymentBlock}

  <div class="sign script">
    <div>${pEsc(PRINT_COMPANY.name)}</div>
    <div class="space"></div>
    <div>${pEsc(PRINT_SIGNER.name)}</div>
    <div class="line"></div>
    <div>${pEsc(PRINT_SIGNER.title)}</div>
  </div>
</div>
${autoPrint ? '<script>window.onload = function () { window.focus(); setTimeout(function () { window.print(); }, 500); };</script>' : ''}
</body>
</html>`;
}

function exportInvoiceExcelFile({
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
    { wch: 12 },
    { wch: 12 },
    { wch: 20 },
  ];
  XLSX.utils.book_append_sheet(wb, wsRecap, recapSheetName);

  const detailRows = monthRecords
    .flatMap((rec) =>
      (rec.items || []).map((invItem) => {
        const bankInfo = resolveBankInfo(invItem);
        return {
          'Periode Bulan': rec.label,
          Tanggal: extractCleanDate(invItem) || '-',
          'Jatuh Tempo': invItem.due_date ? String(invItem.due_date).slice(0, 10) : '-',
          'No. Invoice': invItem.invoice_number || '-',
          Customer: invItem.customer_name || '-',
          'Ref D.O': invItem.do_reference || invItem.do_number || '-',
          Bank: bankInfo.bankName || '-',
          'No. Rekening': bankInfo.accountNo || '-',
          Status: invItem.status || 'Unpaid',
          'Total Tagihan': calcInvoiceGrandTotal(invItem),
          Jurnal: invItem.journal_voucher_id ? 'Terposting' : 'Belum Post',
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
      { wch: 14 },
      { wch: 18 },
      { wch: 28 },
      { wch: 16 },
      { wch: 18 },
      { wch: 18 },
      { wch: 12 },
      { wch: 18 },
      { wch: 14 },
    ]
    : [{ wch: 48 }];
  XLSX.utils.book_append_sheet(wb, wsDetail, detailSheetName);

  const customerMap = new Map();
  monthRecords.forEach((rec) => {
    (rec.items || []).forEach((invItem) => {
      const name = String(invItem.customer_name || 'Tanpa Nama Customer').trim();
      const key = name.toLowerCase();
      const prev = customerMap.get(key) || {
        customerName: name,
        totalInvoices: 0,
        paidCount: 0,
        unpaidCount: 0,
        totalAmount: 0,
        lastDate: '',
      };
      const st = normKey(invItem.status || 'Unpaid');
      const invDate = extractCleanDate(invItem);
      prev.totalInvoices += 1;
      if (st === 'paid') prev.paidCount += 1;
      else prev.unpaidCount += 1;
      prev.totalAmount += calcInvoiceGrandTotal(invItem);
      if (invDate >= prev.lastDate) prev.lastDate = invDate;
      customerMap.set(key, prev);
    });
  });

  const customerRows = Array.from(customerMap.values())
    .sort((a, b) => b.totalAmount - a.totalAmount)
    .map((c, idx) => ({
      No: idx + 1,
      Customer: c.customerName,
      'Jumlah Invoice': c.totalInvoices,
      Paid: c.paidCount,
      Unpaid: c.unpaidCount,
      'Total Tagihan': c.totalAmount,
      'Tanggal Terakhir': c.lastDate || '-',
    }));

  const wsCustomer = XLSX.utils.json_to_sheet(
    customerRows.length > 0 ? customerRows : [{ Info: emptyText }]
  );
  wsCustomer['!cols'] = customerRows.length > 0
    ? [
      { wch: 6 },
      { wch: 30 },
      { wch: 14 },
      { wch: 10 },
      { wch: 10 },
      { wch: 20 },
      { wch: 16 },
    ]
    : [{ wch: 48 }];
  XLSX.utils.book_append_sheet(wb, wsCustomer, customerSheetName);

  XLSX.writeFile(wb, fileName);
}

export default function Invoice() {
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  const didInitialFetchRef = useRef(false);
  const isFetchingInvoicesRef = useRef(false);
  const isFetchingRefDataRef = useRef(false);
  const isFetchingSettingsRef = useRef(false);
  const doSelectSeqRef = useRef(0);

  const [invoices, setInvoices] = useState([]);
  const [deliveryOrders, setDeliveryOrders] = useState([]);
  const [salesOrders, setSalesOrders] = useState([]);
  const [masterSettings, setMasterSettings] = useState(() => readCache([MASTER_SETTINGS_CACHE_KEY]));
  const [loading, setLoading] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState(null);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [postingId, setPostingId] = useState(null);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [bankPreset, setBankPreset] = useState(PRINT_PAYMENT_INFO.bankName);
  const [bankManuallyEdited, setBankManuallyEdited] = useState(false);

  const [searchTerm, setSearchTerm] = useState('');
  const [activeTab, setActiveTab] = useState('list');
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [selectedHistoryYear, setSelectedHistoryYear] = useState(currentYear);
  const [expandedHistoryMonthKey, setExpandedHistoryMonthKey] = useState(null);

  const bankAccountOptions = useMemo(
    () => buildBankAccountOptions(masterSettings, DEFAULT_BANK_ACCOUNT_OPTIONS),
    [masterSettings]
  );

  // Filter DO yang layak ditagih & belum punya Invoice aktif (aturan 1 DO = 1 Invoice aktif)
  const availableDOs = useMemo(() => {
    const usedDoNumbers = new Set();
    const usedDoIds = new Set();

    invoices.forEach((inv) => {
      const invStatus = normKey(inv.status);
      if (INACTIVE_INVOICE_STATUSES.includes(invStatus)) return;

      const doNum = normKey(inv.do_reference || inv.do_number);
      if (doNum && doNum !== '-') usedDoNumbers.add(doNum);

      const doId = Number(inv.delivery_order_id || 0);
      if (doId > 0) usedDoIds.add(doId);
    });

    const filtered = deliveryOrders.filter((doItem) => {
      const doStatus = normKey(doItem.status);
      if (!BILLABLE_DO_STATUSES.includes(doStatus)) return false;

      const doNum = normKey(doItem.do_number);
      const doId = Number(doItem.id || 0);

      if (doId > 0 && usedDoIds.has(doId)) return false;
      if (doNum && usedDoNumbers.has(doNum)) return false;

      return true;
    });

    return filtered.sort((a, b) => {
      const dateA = new Date(a.do_date || a.date || a.created_at || 0).getTime();
      const dateB = new Date(b.do_date || b.date || b.created_at || 0).getTime();
      if (dateB !== dateA) return dateB - dateA;
      return Number(b.id || 0) - Number(a.id || 0);
    });
  }, [deliveryOrders, invoices]);

  const availableMonthOptions = useMemo(() => {
    const set = new Set();
    invoices.forEach((inv) => {
      const ym = extractYearMonth(extractCleanDate(inv));
      if (ym) set.add(ym.key);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [invoices]);

  const filteredInvoices = useMemo(() => {
    const keyword = searchTerm.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (monthFilter !== 'ALL') {
        const ym = extractYearMonth(extractCleanDate(inv));
        if (ym?.key !== monthFilter) return false;
      }
      if (!keyword) return true;
      const bankInfo = resolveBankInfo(inv);
      return (
        String(inv.invoice_number || '').toLowerCase().includes(keyword) ||
        String(inv.customer_name || '').toLowerCase().includes(keyword) ||
        String(inv.do_reference || inv.do_number || '').toLowerCase().includes(keyword) ||
        String(bankInfo.bankName || '').toLowerCase().includes(keyword) ||
        String(bankInfo.accountNo || '').toLowerCase().includes(keyword) ||
        String(inv.status || 'Unpaid').toLowerCase().includes(keyword)
      );
    });
  }, [invoices, monthFilter, searchTerm]);

  const pagination = usePagination(filteredInvoices, 10);

  // KPI Summary
  const activeInvoices = invoices.filter(
    (inv) => !INACTIVE_INVOICE_STATUSES.includes(normKey(inv.status))
  );
  const totalAmountAll = activeInvoices.reduce((sum, inv) => sum + calcInvoiceGrandTotal(inv), 0);
  const paidCount = activeInvoices.filter((inv) => normKey(inv.status || 'Unpaid') === 'paid').length;
  const unpaidList = activeInvoices.filter((inv) => normKey(inv.status || 'Unpaid') !== 'paid');
  const unpaidCount = unpaidList.length;
  const unpaidAmount = unpaidList.reduce((sum, inv) => sum + calcInvoiceGrandTotal(inv), 0);
  const unpostedCount = activeInvoices.filter((inv) => !inv.journal_voucher_id).length;

  // Rekap History Per Bulan (Januari s/d Bulan Berjalan)
  const availableYears = useMemo(() => {
    const years = new Set([currentYear]);
    invoices.forEach((inv) => {
      const ym = extractYearMonth(extractCleanDate(inv));
      if (ym) years.add(ym.year);
    });
    return Array.from(years).sort((a, b) => b - a);
  }, [invoices, currentYear]);

  const monthlyHistoryRecords = useMemo(() => {
    const maxMonth = selectedHistoryYear === currentYear ? currentMonth : 12;
    const grouped = new Map();

    invoices.forEach((inv) => {
      const ym = extractYearMonth(extractCleanDate(inv));
      if (!ym || ym.year !== selectedHistoryYear) return;
      if (!grouped.has(ym.key)) grouped.set(ym.key, []);
      grouped.get(ym.key).push(inv);
    });

    const records = [];
    for (let m = maxMonth; m >= 1; m -= 1) {
      const key = `${selectedHistoryYear}-${String(m).padStart(2, '0')}`;
      const list = grouped.get(key) || [];
      const paidCnt = list.filter((x) => (x.status || 'Unpaid') === 'Paid').length;
      const unpaidCnt = list.filter((x) => (x.status || 'Unpaid') !== 'Paid').length;
      const totalAmount = list.reduce((sum, x) => sum + calcInvoiceGrandTotal(x), 0);

      records.push({
        key,
        month: m,
        year: selectedHistoryYear,
        label: `${MONTHS_ID[m - 1]} ${selectedHistoryYear}`,
        isPastMonth: selectedHistoryYear < currentYear || m < currentMonth,
        items: list,
        totalInvoices: list.length,
        paidCount: paidCnt,
        unpaidCount: unpaidCnt,
        totalAmount,
      });
    }
    return records;
  }, [invoices, selectedHistoryYear, currentYear, currentMonth]);

  const handleExportYearlyExcel = () => {
    if (exporting) return;
    setExporting(true);
    try {
      const recapRows = monthlyHistoryRecords.map((rec) => ({
        'Periode Bulan': rec.label,
        'Status Periode': rec.isPastMonth ? 'Arsip Bulan Lalu' : 'Bulan Berjalan',
        'Jumlah Invoice': rec.totalInvoices,
        Paid: rec.paidCount,
        Unpaid: rec.unpaidCount,
        'Total Tagihan': rec.totalAmount,
      }));

      recapRows.push({
        'Periode Bulan': `TOTAL ${selectedHistoryYear}`,
        'Status Periode': '-',
        'Jumlah Invoice': monthlyHistoryRecords.reduce((s, r) => s + r.totalInvoices, 0),
        Paid: monthlyHistoryRecords.reduce((s, r) => s + r.paidCount, 0),
        Unpaid: monthlyHistoryRecords.reduce((s, r) => s + r.unpaidCount, 0),
        'Total Tagihan': monthlyHistoryRecords.reduce((s, r) => s + r.totalAmount, 0),
      });

      exportInvoiceExcelFile({
        fileName: `Rekap_Invoice_${selectedHistoryYear}.xlsx`,
        recapSheetName: `Rekap ${selectedHistoryYear}`,
        detailSheetName: `Rincian Invoice ${selectedHistoryYear}`,
        customerSheetName: `Per Customer ${selectedHistoryYear}`,
        recapRows,
        monthRecords: monthlyHistoryRecords,
        emptyText: `Belum ada data Invoice di tahun ${selectedHistoryYear}.`,
      });

      swalSuccess('Berhasil', `Rekap Excel tahun ${selectedHistoryYear} berhasil diunduh!`);
    } catch (err) {
      console.error('Gagal export Excel Invoice:', err);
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
        'Jumlah Invoice': rec.totalInvoices,
        Paid: rec.paidCount,
        Unpaid: rec.unpaidCount,
        'Total Tagihan': rec.totalAmount,
      }];

      const safeLabel = String(rec.label).replace(/\s+/g, '_');
      exportInvoiceExcelFile({
        fileName: `Invoice_${safeLabel}.xlsx`,
        recapSheetName: 'Rekap',
        detailSheetName: 'Rincian Invoice',
        customerSheetName: 'Per Customer',
        recapRows,
        monthRecords: [rec],
        emptyText: `Belum ada data Invoice pada bulan ${rec.label}.`,
      });

      swalSuccess('Berhasil', `Excel ${rec.label} berhasil diunduh!`);
    } catch (err) {
      console.error('Gagal export Excel bulanan Invoice:', err);
      swalError('Gagal Export Excel', err.message || 'Terjadi kesalahan saat membuat file Excel.');
    } finally {
      setExporting(false);
    }
  };

  const [formData, setFormData] = useState({
    invoice_number: `INV-${Math.floor(1000 + Math.random() * 9000)}`,
    date: new Date().toISOString().split('T')[0],
    due_date: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
    do_reference: '',
    customer_name: '',
    customer_address: '',
    bank_name: PRINT_PAYMENT_INFO.bankName,
    bank_account_no: PRINT_PAYMENT_INFO.accountNo,
    bank_account_name: PRINT_PAYMENT_INFO.accountName,
    tax_percentage: 0,
    notes: 'Pembayaran ditransfer ke rekening PT. Aldigens Putera Persada',
    items: [],
  });

  const taxPct = Number(formData.tax_percentage ?? 0);
  const formSubTotal = formData.items.reduce((acc, curr) => acc + calcLineTotal(curr), 0);
  const formTaxAmount = Math.round(formSubTotal * (taxPct / 100));
  const formGrandTotal = formSubTotal + formTaxAmount;

  const fetchMasterSettings = useCallback(async () => {
    if (isFetchingSettingsRef.current) return;
    isFetchingSettingsRef.current = true;
    try {
      const res = await getMasterSettings({ active_only: true });
      const rows = res.data?.data?.data ?? res.data?.data ?? res.data ?? [];
      if (Array.isArray(rows)) {
        setMasterSettings(rows);
        try {
          localStorage.setItem(MASTER_SETTINGS_CACHE_KEY, JSON.stringify(rows));
        } catch {
          // abaikan kuota penuh
        }
      }
    } catch {
      // gunakan cache atau nilai default jika gagal memuat pengaturan
    } finally {
      isFetchingSettingsRef.current = false;
    }
  }, []);

  const fetchInvoices = useCallback(async (silent = false) => {
    if (isFetchingInvoicesRef.current) return;
    isFetchingInvoicesRef.current = true;
    if (!silent) setLoading(true);
    setError('');
    try {
      const res = await api.get('/invoices', { timeout: 15000 });
      const raw = res.data?.data?.data ?? res.data?.data ?? res.data;
      if (!Array.isArray(raw)) {
        throw new Error('Format respons /invoices tidak berupa array.');
      }

      const bankCache = loadBankCache();
      const merged = raw.map((inv) => {
        const hasServerBank = Boolean(
          inv.bank_name || inv.bank_account_no || inv.bank_account_number || inv.bank_account
        );
        if (hasServerBank) return inv;
        const cached = bankCache[normKey(inv.invoice_number)];
        if (!cached) return inv;
        return {
          ...inv,
          bank_name: cached.bankName,
          bank_account_no: cached.accountNo,
          bank_account_name: cached.accountName,
          bank_account: formatBankPayloadString(cached),
        };
      });

      setInvoices(merged);
      localStorage.setItem(INVOICE_STORAGE_KEY, JSON.stringify(merged));

      setSelectedInvoice((prev) => {
        if (!prev) return null;
        return merged.find((x) => x.id === prev.id || x.invoice_number === prev.invoice_number) || null;
      });
    } catch (err) {
      const status = err.response?.status;
      const msg = err.response?.data?.message || err.message;
      const isRateLimit = status === 429;
      const fullMsg = isRateLimit
        ? 'Server sedang membatasi permintaan [HTTP 429]. Tunggu sekitar 1 menit lalu tekan tombol Refresh.'
        : `Gagal memuat Invoice${status ? ` [HTTP ${status}]` : ''}: ${msg}`;
      console.error(fullMsg, err.response?.data || err);
      setError(fullMsg);
      if (!silent && !isRateLimit) {
        swalError('Gagal Memuat Invoice', `${status ? `[HTTP ${status}] ` : ''}${msg}`);
      }
      if (!isRateLimit) {
        setInvoices([]);
      }
    } finally {
      setLoading(false);
      isFetchingInvoicesRef.current = false;
    }
  }, []);

  const fetchDOsAndSOs = useCallback(async () => {
    if (isFetchingRefDataRef.current) return;
    isFetchingRefDataRef.current = true;
    try {
      const [doRes, soRes] = await Promise.allSettled([
        api.get('/delivery-orders', { timeout: 15000 }),
        api.get('/sales-orders', { timeout: 15000 }),
      ]);

      if (doRes.status === 'fulfilled') {
        const rawDO = doRes.value.data?.data?.data ?? doRes.value.data?.data ?? doRes.value.data;
        if (Array.isArray(rawDO)) {
          const syncedDOs = rawDO.map((apiDo) => ({
            ...apiDo,
            customer_address: apiDo.customer_address || apiDo.sales_order?.customer_address || '',
            warehouse: apiDo.warehouse || 'GUDANG ELECTRICAL',
            tax_percentage: apiDo.tax_percentage ?? 0,
            items: getItemsArray(apiDo),
          }));
          setDeliveryOrders(syncedDOs);
          localStorage.setItem(DO_STORAGE_KEY, JSON.stringify(syncedDOs));
        } else {
          console.error('Format respons /delivery-orders tidak berupa array.');
          setDeliveryOrders([]);
        }
      } else {
        const status = doRes.reason?.response?.status;
        const msg = doRes.reason?.response?.data?.message || doRes.reason?.message;
        const isRateLimit = status === 429;
        console.error(`Gagal memuat Delivery Order${status ? ` [HTTP ${status}]` : ''}:`, msg);
        if (!isRateLimit) {
          setDeliveryOrders([]);
        }
        setError((prev) =>
          prev ||
          (isRateLimit
            ? 'Server sedang membatasi permintaan [HTTP 429]. Tunggu sekitar 1 menit lalu tekan tombol Refresh.'
            : `Gagal memuat Delivery Order${status ? ` [HTTP ${status}]` : ''}: ${msg}`)
        );
      }

      if (soRes.status === 'fulfilled') {
        const rawSO = soRes.value.data?.data?.data ?? soRes.value.data?.data ?? soRes.value.data;
        if (Array.isArray(rawSO)) {
          setSalesOrders(rawSO);
          localStorage.setItem(SO_STORAGE_KEY, JSON.stringify(rawSO));
        } else {
          console.error('Format respons /sales-orders tidak berupa array.');
          setSalesOrders([]);
        }
      } else {
        const status = soRes.reason?.response?.status;
        const msg = soRes.reason?.response?.data?.message || soRes.reason?.message;
        const isRateLimit = status === 429;
        console.error(`Gagal memuat Sales Order${status ? ` [HTTP ${status}]` : ''}:`, msg);
        if (!isRateLimit) {
          setSalesOrders([]);
        }
      }
    } finally {
      isFetchingRefDataRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (didInitialFetchRef.current) return;
    didInitialFetchRef.current = true;
    fetchInvoices(false);
    fetchDOsAndSOs();
    fetchMasterSettings();
  }, [fetchInvoices, fetchDOsAndSOs, fetchMasterSettings]);

  useEffect(() => {
    if (!isCreating || bankPreset === 'CUSTOM' || bankManuallyEdited) return;
    if (bankAccountOptions.length === 0) return;

    const matched =
      bankAccountOptions.find((b) => normKey(b.key) === normKey(bankPreset)) ||
      bankAccountOptions.find((b) => normKey(b.bankName) === normKey(bankPreset)) ||
      bankAccountOptions.find((b) => b.code && normKey(b.code) === normKey(bankPreset)) ||
      bankAccountOptions[0];

    if (!matched) return;

    setBankPreset((prev) => (prev === matched.key ? prev : matched.key));
    setFormData((prev) => {
      const nextName = matched.bankName;
      const nextNo = matched.accountNo || '';
      const nextOwner = matched.accountName || PRINT_PAYMENT_INFO.accountName;
      if (
        prev.bank_name === nextName &&
        prev.bank_account_no === nextNo &&
        prev.bank_account_name === nextOwner
      ) {
        return prev;
      }
      return {
        ...prev,
        bank_name: nextName,
        bank_account_no: nextNo,
        bank_account_name: nextOwner,
      };
    });
  }, [isCreating, bankAccountOptions, bankPreset, bankManuallyEdited]);

  useEffect(() => {
    const activeRef = localStorage.getItem('active_invoice_ref');
    if (activeRef) {
      try {
        const parsedRef = JSON.parse(activeRef);
        setIsCreating(true);

        setFormData((prev) => ({
          ...prev,
          do_reference: parsedRef.do_number || parsedRef.commissioning_code || '',
          customer_name: parsedRef.customer_name || '',
          notes: `Referensi BAST: ${parsedRef.commissioning_code} | PO: ${parsedRef.ref_po || '-'} | SO: ${parsedRef.so_number || '-'}`,
          items: [
            {
              part_number: parsedRef.part_number || '',
              description: `Pekerjaan Proyek / Komisioning: ${parsedRef.project_name || parsedRef.commissioning_code} (PO: ${parsedRef.ref_po || '-'})`,
              qty: 1,
              unit_price: Number(parsedRef.unit_price || parsedRef.total_amount || 0),
              discount: 0,
            },
          ],
        }));

        localStorage.removeItem('active_invoice_ref');
      } catch (err) {
        console.error('Gagal memparsing referensi BAST:', err);
      }
    }
  }, []);

  const handleBankPresetChange = (key) => {
    setBankPreset(key);
    if (key === 'CUSTOM') {
      setBankManuallyEdited(true);
      setFormData((prev) => ({
        ...prev,
        bank_name: '',
        bank_account_no: '',
        bank_account_name: prev.bank_account_name || PRINT_PAYMENT_INFO.accountName,
      }));
      return;
    }

    setBankManuallyEdited(false);
    const found = bankAccountOptions.find((b) => b.key === key);
    if (found) {
      setFormData((prev) => ({
        ...prev,
        bank_name: found.bankName,
        bank_account_no: found.accountNo || '',
        bank_account_name: found.accountName || PRINT_PAYMENT_INFO.accountName,
      }));
    }
  };

  const handleSelectDO = async (doNumber) => {
    const seq = ++doSelectSeqRef.current;
    setFormData((prev) => ({ ...prev, do_reference: doNumber, items: [] }));
    if (!doNumber) return;

    const selDO = availableDOs.find((d) => normKey(d.do_number) === normKey(doNumber));
    if (!selDO) return;

    const doSoNum = normKey(
      selDO.so_number ||
      selDO.soNo ||
      selDO.so_reference ||
      selDO.ref_so ||
      selDO.no_so ||
      selDO.so_no ||
      selDO.sales_order?.so_number ||
      selDO.sales_order?.soNo ||
      selDO.sales_order?.no_so
    );
    const doSoId = selDO.sales_order_id || selDO.sales_order?.id || '';

    const embeddedSO = selDO.sales_order && typeof selDO.sales_order === 'object' ? selDO.sales_order : null;
    const matchedSOFromList = salesOrders.find(
      (so) =>
        (doSoNum &&
          [so.so_number, so.soNo, so.no_so, so.so_no, so.so_reference, so.ref_so].some(
            (c) => normKey(c) === doSoNum
          )) ||
        (doSoId && String(so.id) === String(doSoId))
    );

    let relatedSO =
      getItemsArray(embeddedSO).length > 0
        ? embeddedSO
        : getItemsArray(matchedSOFromList).length > 0
          ? matchedSOFromList
          : matchedSOFromList || embeddedSO || null;

    const targetSoId = relatedSO?.id || doSoId;
    if (getItemsArray(relatedSO).length === 0 && isValidDbId(targetSoId)) {
      try {
        const res = await api.get(`/sales-orders/${targetSoId}`, { timeout: 15000 });
        const detailSO = res.data?.data ?? res.data;
        if (detailSO && typeof detailSO === 'object' && !Array.isArray(detailSO)) {
          relatedSO = detailSO;
          setSalesOrders((prev) => {
            const next = prev.some((x) => String(x.id) === String(detailSO.id))
              ? prev.map((x) => (String(x.id) === String(detailSO.id) ? { ...x, ...detailSO } : x))
              : [detailSO, ...prev];
            try {
              localStorage.setItem(SO_STORAGE_KEY, JSON.stringify(next));
            } catch {
              // abaikan kuota penuh
            }
            return next;
          });
        }
      } catch (err) {
        console.error('Gagal tarik detail SO:', err);
      }
    }

    if (seq !== doSelectSeqRef.current) return;

    const soItems = getItemsArray(relatedSO);
    const doItems = getItemsArray(selDO);

    const mappedItems = doItems.map((it, idx) => {
      const doCode = normKey(
        it.part_number || it.code || it.sku || it.item_code || it.kode_barang || it.product?.part_number || it.product?.code
      );
      const doDesc = normKey(
        it.description || it.name || it.product_name || it.product?.name
      );

      const matchedSoItem =
        soItems.find(
          (soItem) =>
            (doCode &&
              [
                soItem.part_number,
                soItem.code,
                soItem.sku,
                soItem.item_code,
                soItem.kode_barang,
                soItem.product?.part_number,
                soItem.product?.code,
                soItem.product?.sku,
              ].some((c) => normKey(c) === doCode)) ||
            (doDesc &&
              [soItem.description, soItem.name, soItem.product_name, soItem.product?.name].some(
                (d) => normKey(d) === doDesc
              ))
        ) || soItems[idx];

      const soPrice = pickPositivePrice(matchedSoItem) || pickPositivePrice(matchedSoItem?.product);
      const doPrice = pickPositivePrice(it) || pickPositivePrice(it?.product);
      const finalPrice = soPrice > 0 ? soPrice : doPrice;

      const finalDisc = parseNumericValue(
        matchedSoItem?.discount ?? matchedSoItem?.discount_percent ?? matchedSoItem?.disc_percent ?? it.discount ?? 0
      );

      const itemTaxCode = String(
        matchedSoItem?.tax_code ?? matchedSoItem?.tax ?? matchedSoItem?.pajak ?? it.tax_code ?? it.tax ?? it.pajak ?? ''
      )
        .trim()
        .toUpperCase();

      return {
        part_number: it.part_number || it.code || it.item_code || matchedSoItem?.part_number || matchedSoItem?.code || '',
        description: it.description || it.name || matchedSoItem?.description || matchedSoItem?.name || it.part_number || '-',
        qty: parseNumericValue(it.qty_sent ?? it.qty ?? it.quantity ?? 1) || 1,
        unit_price: finalPrice,
        discount: finalDisc,
        tax_code: itemTaxCode,
      };
    });

    const hasTaxableItem = mappedItems.some((m) => m.tax_code === 'T' || m.tax_code === 'PPN');
    let resolvedTax = 0;

    if (relatedSO) {
      const soHasTaxAmount = parseNumericValue(relatedSO.tax_amount ?? relatedSO.ppn_amount) > 0;
      if (soHasTaxAmount || hasTaxableItem) {
        resolvedTax = parseNumericValue(relatedSO.tax_percentage ?? relatedSO.ppn_percentage) || 11;
      }
    } else if (selDO.tax_percentage !== undefined && selDO.tax_percentage !== null) {
      resolvedTax = parseNumericValue(selDO.tax_percentage);
    } else {
      resolvedTax = hasTaxableItem ? 11 : 0;
    }

    setFormData((prev) => ({
      ...prev,
      customer_name: selDO.customer_name || relatedSO?.customer_name || '',
      customer_address:
        selDO.delivery_address ||
        selDO.customer_address ||
        relatedSO?.billing_address ||
        relatedSO?.customer_address ||
        relatedSO?.shipping_address ||
        '',
      tax_percentage: Number.isNaN(resolvedTax) ? 0 : resolvedTax,
      items: mappedItems,
    }));
  };

  const handleItemChange = (index, field, value) => {
    setFormData((prev) => {
      const items = [...prev.items];
      items[index] = {
        ...items[index],
        [field]: ['qty', 'unit_price', 'discount'].includes(field) ? Number(value) : value,
      };
      return { ...prev, items };
    });
  };

  const handleAddItem = () => {
    setFormData((prev) => ({
      ...prev,
      items: [...prev.items, { part_number: '', description: '', qty: 1, unit_price: 0, discount: 0 }],
    }));
  };

  const handleRemoveItem = (index) => {
    setFormData((prev) => ({
      ...prev,
      items: prev.items.filter((_, i) => i !== index),
    }));
  };

  const resetForm = () => {
    doSelectSeqRef.current += 1;
    const defaultBank =
      bankAccountOptions.find((b) => normKey(b.bankName) === normKey(PRINT_PAYMENT_INFO.bankName)) ||
      bankAccountOptions[0] ||
      PRINT_PAYMENT_INFO;

    setBankManuallyEdited(false);
    setBankPreset(defaultBank.key || defaultBank.bankName);
    setFormData({
      invoice_number: `INV-${Math.floor(1000 + Math.random() * 9000)}`,
      date: new Date().toISOString().split('T')[0],
      due_date: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
      do_reference: '',
      customer_name: '',
      customer_address: '',
      bank_name: defaultBank.bankName,
      bank_account_no: defaultBank.accountNo || '',
      bank_account_name: defaultBank.accountName || PRINT_PAYMENT_INFO.accountName,
      tax_percentage: 0,
      notes: 'Pembayaran ditransfer ke rekening PT. Aldigens Putera Persada',
      items: [],
    });
    setError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (formData.items.length === 0) {
      setError('Minimal ada 1 barang untuk ditagih.');
      return;
    }

    const cleanBankName = String(formData.bank_name || '').trim();
    if (!cleanBankName) {
      setError('Pilih atau isi nama Bank Account terlebih dahulu.');
      return;
    }

    const bankInfo = {
      bankName: cleanBankName,
      accountNo: String(formData.bank_account_no || '').trim(),
      accountName: String(formData.bank_account_name || '').trim() || PRINT_PAYMENT_INFO.accountName,
    };

    setSaving(true);
    setError('');

    const matchedDO = formData.do_reference
      ? deliveryOrders.find((d) => normKey(d.do_number) === normKey(formData.do_reference))
      : null;

    try {
      const payload = {
        ...formData,
        bank_name: bankInfo.bankName,
        bank_account_no: bankInfo.accountNo || null,
        bank_account_name: bankInfo.accountName,
        bank_account: formatBankPayloadString(bankInfo),
        delivery_order_id: matchedDO && isValidDbId(matchedDO.id) ? Number(matchedDO.id) : null,
        do_number: formData.do_reference || null,
        status: 'Unpaid',
        sub_total: formSubTotal,
        tax_amount: formTaxAmount,
        grand_total: formGrandTotal,
      };
      const res = await api.post('/invoices', payload, { timeout: 15000 });
      const rawCreated = res.data?.data ?? res.data;
      const apiCreated = rawCreated && typeof rawCreated === 'object' && !Array.isArray(rawCreated) ? rawCreated : {};

      const savedRecord = {
        ...payload,
        ...apiCreated,
        bank_name: apiCreated.bank_name || payload.bank_name,
        bank_account_no: apiCreated.bank_account_no ?? apiCreated.bank_account_number ?? payload.bank_account_no,
        bank_account_name: apiCreated.bank_account_name || payload.bank_account_name,
        bank_account: apiCreated.bank_account || payload.bank_account,
        items: (Array.isArray(apiCreated.items) && apiCreated.items.length ? apiCreated.items : formData.items).map((it, idx) => ({
          ...(formData.items[idx] || {}),
          ...it,
          part_number: it.part_number || formData.items[idx]?.part_number || '',
          discount: it.discount ?? formData.items[idx]?.discount ?? 0,
        })),
      };

      saveBankCacheEntry(savedRecord.invoice_number, bankInfo);

      const updatedList = [savedRecord, ...invoices.filter((x) => x.invoice_number !== savedRecord.invoice_number)];
      setInvoices(updatedList);
      localStorage.setItem(INVOICE_STORAGE_KEY, JSON.stringify(updatedList));

      if (matchedDO || formData.do_reference) {
        const targetDoNum = normKey(matchedDO?.do_number || formData.do_reference);
        const updatedDOs = deliveryOrders.map((d) =>
          (matchedDO?.id && d.id === matchedDO.id) || (targetDoNum && normKey(d.do_number) === targetDoNum)
            ? { ...d, status: 'Invoiced' }
            : d
        );
        setDeliveryOrders(updatedDOs);
        localStorage.setItem(DO_STORAGE_KEY, JSON.stringify(updatedDOs));
      }

      swalToast('Invoice berhasil diterbitkan!', 'success');
      setSuccessMsg('Invoice berhasil dibuat!');
      setIsCreating(false);
      setActiveTab('list');
      resetForm();
      await Promise.all([fetchInvoices(true), fetchDOsAndSOs()]);
      setTimeout(() => setSuccessMsg(''), 3000);
    } catch (err) {
      const errorMsg = err.response?.data?.message || err.message;
      swalError('Gagal Menerbitkan Invoice', errorMsg);
      setError('Gagal: ' + errorMsg);

      if (err.response?.status === 422) {
        fetchInvoices(true);
        fetchDOsAndSOs();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateStatus = async (newStatus) => {
    if (!selectedInvoice) return;

    if (!isValidDbId(selectedInvoice.id)) {
      swalError('Data Belum Tersinkron', 'ID Invoice tidak valid di database. Silakan refresh halaman terlebih dahulu.');
      return;
    }

    try {
      const res = await api.patch(`/invoices/${selectedInvoice.id}/status`, { status: newStatus }, { timeout: 15000 });
      const rawUpdated = res.data?.data ?? res.data;
      const updatedInvoice =
        rawUpdated && typeof rawUpdated === 'object' && !Array.isArray(rawUpdated) && rawUpdated.status
          ? {
              ...selectedInvoice,
              ...rawUpdated,
              bank_name: rawUpdated.bank_name || selectedInvoice.bank_name,
              bank_account_no: rawUpdated.bank_account_no ?? rawUpdated.bank_account_number ?? selectedInvoice.bank_account_no,
              bank_account_name: rawUpdated.bank_account_name || selectedInvoice.bank_account_name,
              bank_account: rawUpdated.bank_account || selectedInvoice.bank_account,
            }
          : { ...selectedInvoice, status: newStatus };

      setSelectedInvoice(updatedInvoice);

      const updatedList = invoices.map((inv) =>
        inv.id === selectedInvoice.id || inv.invoice_number === selectedInvoice.invoice_number
          ? updatedInvoice
          : inv
      );
      setInvoices(updatedList);
      localStorage.setItem(INVOICE_STORAGE_KEY, JSON.stringify(updatedList));

      swalToast(`Status invoice diubah menjadi ${newStatus}`, 'success');
      setSuccessMsg(`Status invoice berhasil diubah menjadi ${newStatus}!`);
      await Promise.all([fetchInvoices(true), fetchDOsAndSOs()]);
      setTimeout(() => setSuccessMsg(''), 3000);
    } catch (err) {
      swalError('Gagal Mengubah Status', err.response?.data?.message || err.message);
      setError('Gagal mengubah status invoice di Database.');
    }
  };

  const handlePostJurnal = async (inv) => {
    if (!inv || !isValidDbId(inv.id)) {
      swalError('Tidak Dapat Posting', 'ID Invoice belum valid di database.');
      return;
    }

    const ok = await swalConfirm(
      'Posting Invoice ke Jurnal?',
      `Invoice ${inv.invoice_number} senilai ${formatRupiah(calcInvoiceGrandTotal(inv))} akan diakui sebagai Piutang Usaha & Pendapatan Penjualan.`
    );
    if (!ok) return;

    setPostingId(inv.id);
    try {
      const res = await api.post(`/invoices/${inv.id}/post-jurnal`, {}, { timeout: 15000 });
      swalToast(res.data?.message || 'Invoice berhasil diposting ke jurnal!', 'success');
      await fetchInvoices(true);
    } catch (err) {
      swalError('Gagal Posting Jurnal', err.response?.data?.message || err.message);
    } finally {
      setPostingId(null);
    }
  };

  const formatRupiah = (n) =>
    new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n || 0);

  const printInvoice = (invData) => {
    if (!invData) return;

    const logoUrl = new URL(logoPerusahaan, window.location.href).href;
    const htmlContent = buildInvoiceHtml(invData, { autoPrint: false, logoUrl });

    const oldFrame = document.getElementById('print-invoice-frame');
    if (oldFrame) oldFrame.remove();

    const iframe = document.createElement('iframe');
    iframe.id = 'print-invoice-frame';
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

  const selectedBankInfo = selectedInvoice ? resolveBankInfo(selectedInvoice) : null;
  const selectedSubTotal = (selectedInvoice?.items || []).reduce((acc, curr) => acc + calcLineTotal(curr), 0);
  const selectedTaxPct = Number(selectedInvoice?.tax_percentage ?? 0);
  const selectedTaxAmount = Math.round(selectedSubTotal * (selectedTaxPct / 100));
  const selectedGrandTotal = selectedSubTotal + selectedTaxAmount;

  return (
    <div className="p-6 bg-white dark:bg-slate-800 rounded-lg shadow space-y-5">
      {!isCreating && !selectedInvoice && (
        <>
          {/* KPI Summary Cards & Search Bar */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Total Tagihan Invoice
                </span>
                <DollarSign className="h-5 w-5 text-blue-500 dark:text-blue-400" />
              </div>
              <div className="mt-2">
                <p className="text-2xl font-bold text-blue-600 dark:text-blue-400">
                  {formatRupiah(totalAmountAll)}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {activeInvoices.length} Invoice Aktif • {paidCount} Paid
                </p>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Belum Lunas (Unpaid / Partial)
                </span>
                <Clock className="h-5 w-5 text-amber-400" />
              </div>
              <div className="mt-2">
                <p className="text-2xl font-bold text-amber-500 dark:text-amber-400">
                  {formatRupiah(unpaidAmount)}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {unpaidCount} Belum Lunas • {unpostedCount} Belum Post Jurnal
                </p>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-center">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                Cari No. Invoice / Customer / D.O / Bank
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
                  placeholder="Ketik No. INV, Customer, D.O, Bank..."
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
                <span>Daftar Invoice</span>
                <span className="ml-1 px-2 py-0.5 text-xs rounded-full bg-black/20">
                  {filteredInvoices.length}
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
                disabled={loading}
                onClick={() => {
                  if (loading) return;
                  fetchInvoices(false);
                  fetchDOsAndSOs();
                  fetchMasterSettings();
                }}
                className="p-2 rounded-lg bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
                title="Muat ulang data dari server"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>

              <button
                type="button"
                onClick={() => {
                  resetForm();
                  setIsCreating(true);
                }}
                className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-medium flex items-center space-x-2 transition cursor-pointer"
              >
                <PlusCircle className="h-4 w-4" />
                <span>Buat Invoice</span>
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

      {/* ---------- FORM INPUT INVOICE ---------- */}
      {isCreating ? (
        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-gray-200 dark:border-slate-700 pb-4">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  doSelectSeqRef.current += 1;
                  setIsCreating(false);
                }}
                className="p-2 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg transition cursor-pointer"
              >
                <ArrowLeft className="h-5 w-5 text-slate-500 dark:text-slate-300" />
              </button>
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  Formulir Invoice Baru
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Kuantitas ditarik dari D.O dan harga otomatis mengikuti Sales Order terkait.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="px-3 py-1 bg-blue-500/15 border border-blue-500/30 text-blue-600 dark:text-blue-400 rounded-full text-xs font-mono font-bold">
                {formData.invoice_number}
              </span>
              <button
                type="submit"
                disabled={saving}
                className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white px-5 py-2 rounded-lg text-sm font-medium transition cursor-pointer"
              >
                {saving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                <span>{saving ? 'Menyimpan...' : 'Simpan Invoice'}</span>
              </button>
            </div>
          </div>

          <div className="space-y-5 bg-slate-50 dark:bg-slate-900/70 p-5 rounded-xl border border-slate-200 dark:border-slate-700">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Referensi D.O / BAST
                </label>
                <select
                  value={formData.do_reference}
                  onChange={(e) => handleSelectDO(e.target.value)}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
                >
                  <option value="">
                    {availableDOs.length === 0
                      ? '-- Semua D.O sudah dibuatkan Invoice --'
                      : '-- Pilih D.O --'}
                  </option>
                  {availableDOs.map((d) => (
                    <option key={d.id || d.do_number} value={d.do_number}>
                      {d.do_number} - {d.customer_name}{d.status ? ` (${d.status})` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  No. Invoice <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm font-mono font-semibold text-blue-600 dark:text-blue-400 outline-none focus:border-blue-500"
                  value={formData.invoice_number}
                  onChange={(e) => setFormData({ ...formData, invoice_number: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Tanggal Faktur <span className="text-rose-500">*</span>
                </label>
                <input
                  type="date"
                  required
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                  value={formData.date}
                  onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Jatuh Tempo (Due Date) <span className="text-rose-500">*</span>
                </label>
                <input
                  type="date"
                  required
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                  value={formData.due_date}
                  onChange={(e) => setFormData({ ...formData, due_date: e.target.value })}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Nama Customer <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                  value={formData.customer_name}
                  onChange={(e) => setFormData({ ...formData, customer_name: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Alamat Penagihan <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                  value={formData.customer_address}
                  onChange={(e) => setFormData({ ...formData, customer_address: e.target.value })}
                />
              </div>
            </div>
          </div>

          {/* Bank Account / Tujuan Pembayaran */}
          <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Landmark className="w-4 h-4 text-blue-500 dark:text-blue-400" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                Bank Account (Tujuan Pembayaran)
              </h3>
            </div>

            <div className={`grid grid-cols-1 gap-4 ${bankPreset === 'CUSTOM' ? 'md:grid-cols-4' : 'md:grid-cols-3'}`}>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Pilih Bank <span className="text-rose-500">*</span>
                </label>
                <select
                  value={bankPreset}
                  onChange={(e) => handleBankPresetChange(e.target.value)}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
                >
                  {bankAccountOptions.map((bank) => (
                    <option key={bank.key} value={bank.key}>
                      {bank.label}{bank.accountNo ? ` (${bank.accountNo})` : ''}
                    </option>
                  ))}
                  <option value="CUSTOM">Bank Lainnya (Input Manual)</option>
                </select>
              </div>

              {bankPreset === 'CUSTOM' && (
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                    Nama Bank <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Contoh: BANK DANAMON"
                    value={formData.bank_name}
                    onChange={(e) => {
                      setBankManuallyEdited(true);
                      setFormData({ ...formData, bank_name: e.target.value });
                    }}
                    className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  No. Rekening
                </label>
                <input
                  type="text"
                  placeholder="Isi nomor rekening..."
                  value={formData.bank_account_no}
                  onChange={(e) => {
                    setBankManuallyEdited(true);
                    setFormData({ ...formData, bank_account_no: e.target.value });
                  }}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm font-mono text-slate-900 dark:text-white outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Atas Nama Account <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="PT. ALDIGENS PUTERA PERSADA"
                  value={formData.bank_account_name}
                  onChange={(e) => {
                    setBankManuallyEdited(true);
                    setFormData({ ...formData, bank_account_name: e.target.value });
                  }}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                />
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <div className="flex justify-between items-center">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-2">
                <DollarSign className="w-4 h-4 text-blue-500 dark:text-blue-400" />
                Rincian Tagihan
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
                Belum ada rincian tagihan. Tarik dari D.O / BAST atau tambah manual.
              </p>
            ) : (
              <div className="border border-gray-200 dark:border-slate-700 rounded-xl overflow-x-auto">
                <table className="w-full text-left text-sm whitespace-nowrap">
                  <thead className="bg-gray-50 dark:bg-slate-900 text-gray-500 dark:text-slate-400 text-xs uppercase font-medium">
                    <tr>
                      <th className="px-4 py-3 w-12 text-center">#</th>
                      <th className="px-4 py-3 min-w-[150px]">Part Number</th>
                      <th className="px-4 py-3 min-w-[260px]">Deskripsi Barang / Proyek</th>
                      <th className="px-4 py-3 w-24 text-center">Qty</th>
                      <th className="px-4 py-3 min-w-[160px] text-right">Harga Satuan (Rp)</th>
                      <th className="px-4 py-3 min-w-[140px] text-right">Subtotal</th>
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
                            placeholder="Kode"
                            className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg text-sm font-mono text-slate-900 dark:text-white outline-none focus:border-blue-500"
                            value={item.part_number || ''}
                            onChange={(e) => handleItemChange(index, 'part_number', e.target.value)}
                          />
                        </td>
                        <td className="px-4 py-3">
                          <input
                            type="text"
                            required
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
                            value={item.qty}
                            onChange={(e) => handleItemChange(index, 'qty', e.target.value)}
                          />
                        </td>
                        <td className="px-4 py-3">
                          <input
                            type="number"
                            min="0"
                            required
                            className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-right text-slate-900 dark:text-white outline-none focus:border-blue-500"
                            value={item.unit_price}
                            onChange={(e) => handleItemChange(index, 'unit_price', e.target.value)}
                          />
                        </td>
                        <td className="px-4 py-3 text-right font-semibold text-slate-800 dark:text-slate-100">
                          {formatRupiah(calcLineTotal(item))}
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

            {formData.items.length > 0 && (
              <div className="rounded-xl p-5 border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/80 space-y-2.5 text-sm">
                <div className="flex justify-between items-center text-slate-600 dark:text-slate-400">
                  <span className="font-medium">Sub Total:</span>
                  <span className="text-slate-900 dark:text-slate-100 font-semibold">
                    {formatRupiah(formSubTotal)}
                  </span>
                </div>
                <div className="flex justify-between items-center text-slate-600 dark:text-slate-400">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">PPN:</span>
                    <select
                      value={taxPct}
                      onChange={(e) => setFormData({ ...formData, tax_percentage: Number(e.target.value) })}
                      className="bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-800 dark:text-slate-200 rounded-lg px-2.5 py-1 text-xs outline-none cursor-pointer focus:border-blue-500"
                    >
                      <option value={0}>0% (Tanpa PPN)</option>
                      <option value={11}>11%</option>
                    </select>
                  </div>
                  <span className="text-slate-900 dark:text-slate-100 font-semibold">
                    {formatRupiah(formTaxAmount)}
                  </span>
                </div>
                <div className="border-t border-slate-200 dark:border-slate-700 pt-3 flex justify-between items-center text-base font-bold">
                  <span className="text-slate-900 dark:text-white">Grand Total:</span>
                  <span className="text-blue-600 dark:text-blue-400 text-lg">
                    {formatRupiah(formGrandTotal)}
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-gray-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => {
                doSelectSeqRef.current += 1;
                setIsCreating(false);
              }}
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
              <span>{saving ? 'Menyimpan...' : 'Simpan Invoice'}</span>
            </button>
          </div>
        </form>
      ) : selectedInvoice ? (
        /* ---------- DETAIL INVOICE ---------- */
        <div className="space-y-5">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center border-b border-gray-200 dark:border-slate-700 pb-4 gap-4">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setSelectedInvoice(null)}
                className="p-2 rounded-lg bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  Detail Invoice —{' '}
                  <span className="font-mono text-blue-600 dark:text-blue-400">
                    {selectedInvoice.invoice_number}
                  </span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                  <Calendar className="w-3.5 h-3.5" /> Tanggal: {extractCleanDate(selectedInvoice)} | Ref D.O: {selectedInvoice.do_reference || selectedInvoice.do_number || '-'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${statusBadgeClass(selectedInvoice.status || 'Unpaid')}`}>
                {selectedInvoice.status || 'Unpaid'}
              </span>

              {selectedInvoice.journal_voucher_id ? (
                <span className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30">
                  Jurnal Terposting
                </span>
              ) : (
                <button
                  type="button"
                  disabled={postingId === selectedInvoice.id}
                  onClick={() => handlePostJurnal(selectedInvoice)}
                  className="flex items-center gap-1.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>{postingId === selectedInvoice.id ? 'Memposting...' : 'Post Jurnal'}</span>
                </button>
              )}

              {selectedInvoice.status !== 'Paid' ? (
                <button
                  type="button"
                  onClick={() => handleUpdateStatus('Paid')}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer"
                >
                  Tandai Lunas (Paid)
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleUpdateStatus('Unpaid')}
                  className="bg-rose-600 hover:bg-rose-700 text-white px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer"
                >
                  Ubah ke Unpaid
                </button>
              )}

              <button
                type="button"
                onClick={() => printInvoice(selectedInvoice)}
                className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-600 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" /> Cetak Invoice
              </button>
            </div>
          </div>

          <div className="bg-slate-50 dark:bg-slate-900/70 p-5 rounded-xl border border-slate-200 dark:border-slate-700 space-y-4 text-sm">
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-5">
              <div className="sm:col-span-2">
                <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase mb-1">
                  Bill To
                </p>
                <p className="font-bold text-slate-900 dark:text-white text-base">
                  {selectedInvoice.customer_name}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                  {selectedInvoice.customer_address || '-'}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase mb-1">
                  Jatuh Tempo
                </p>
                <p className="font-semibold text-slate-800 dark:text-slate-200">
                  {selectedInvoice.due_date ? String(selectedInvoice.due_date).slice(0, 10) : '-'}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase mb-1">
                  Ref D.O / BAST
                </p>
                <p className="font-mono font-semibold text-blue-600 dark:text-blue-400">
                  {selectedInvoice.do_reference || selectedInvoice.do_number || '-'}
                </p>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="flex items-center gap-2 text-blue-500 dark:text-blue-400">
                <Landmark className="w-4 h-4" />
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Bank Account :
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
                <span className="font-bold text-slate-900 dark:text-white">
                  {selectedBankInfo.bankName}
                </span>
                <span className="font-mono text-slate-600 dark:text-slate-300">
                  No. Rek: <strong className="text-slate-900 dark:text-white">{selectedBankInfo.accountNo || '-'}</strong>
                </span>
                <span className="text-slate-600 dark:text-slate-300">
                  a.n. <strong className="text-slate-900 dark:text-white">{selectedBankInfo.accountName}</strong>
                </span>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto border border-gray-200 dark:border-slate-700 rounded-xl">
            <table className="min-w-full divide-y divide-gray-200 dark:divide-slate-700">
              <thead className="bg-gray-50 dark:bg-slate-900">
                <tr>
                  <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider w-12">No</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Deskripsi Barang</th>
                  <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider w-24">Qty</th>
                  <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider w-40">Harga Satuan</th>
                  <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider w-40">Total</th>
                </tr>
              </thead>
              <tbody className="bg-white dark:bg-slate-800 divide-y divide-gray-200 dark:divide-slate-700 text-sm">
                {(selectedInvoice.items || []).length === 0 ? (
                  <tr>
                    <td colSpan="5" className="px-6 py-10 text-center text-slate-500 dark:text-slate-400">
                      Tidak ada rincian.
                    </td>
                  </tr>
                ) : (
                  selectedInvoice.items.map((it, idx) => {
                    const safeQty = Number(it.qty ?? it.quantity) || 1;
                    const safePrice = Number(it.unit_price ?? it.price ?? 0);
                    const lineTotal = calcLineTotal(it);

                    return (
                      <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition">
                        <td className="px-4 py-3 text-center font-semibold text-slate-500 dark:text-slate-400">{idx + 1}</td>
                        <td className="px-4 py-3 font-medium text-slate-800 dark:text-slate-100">
                          {it.part_number && (
                            <span className="font-mono text-xs text-blue-600 dark:text-blue-400 mr-2">
                              [{it.part_number}]
                            </span>
                          )}
                          {it.description}
                        </td>
                        <td className="px-4 py-3 text-center font-bold text-slate-900 dark:text-white">{safeQty}</td>
                        <td className="px-4 py-3 text-right text-slate-600 dark:text-slate-300">{formatRupiah(safePrice)}</td>
                        <td className="px-4 py-3 text-right font-bold text-slate-900 dark:text-white">{formatRupiah(lineTotal)}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>

            {selectedInvoice.items && selectedInvoice.items.length > 0 && (
              <div className="bg-slate-50 dark:bg-slate-900/80 border-t border-gray-200 dark:border-slate-700 p-5 space-y-2 text-sm">
                <div className="flex justify-end items-center gap-6">
                  <span className="font-semibold text-slate-500 dark:text-slate-400">Sub Total:</span>
                  <span className="font-bold text-slate-800 dark:text-slate-200 w-36 text-right">
                    {formatRupiah(selectedSubTotal)}
                  </span>
                </div>
                <div className="flex justify-end items-center gap-6">
                  <span className="font-semibold text-slate-500 dark:text-slate-400">PPN {selectedTaxPct}%:</span>
                  <span className="font-bold text-slate-800 dark:text-slate-200 w-36 text-right">
                    {formatRupiah(selectedTaxAmount)}
                  </span>
                </div>
                <div className="flex justify-end items-center gap-6 pt-3 mt-2 border-t border-gray-200 dark:border-slate-700">
                  <span className="font-bold text-slate-900 dark:text-white text-base">Grand Total:</span>
                  <span className="font-extrabold text-blue-600 dark:text-blue-400 text-base w-36 text-right">
                    {formatRupiah(selectedGrandTotal)}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : activeTab === 'list' ? (
        /* ---------- TAB 1: TABEL DAFTAR UTAMA ---------- */
        <div>
          <div className="flex justify-between items-center mb-3">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              {monthFilter === 'ALL'
                ? 'Semua Invoice'
                : `Invoice Bulan ${formatMonthLabel(monthFilter)}`}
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
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">No. Invoice / Customer</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Tanggal</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Jatuh Tempo</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Bank Account</th>
                  <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Total</th>
                  <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Status</th>
                  <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Aksi</th>
                </tr>
              </thead>
              <tbody className="bg-white dark:bg-slate-800 divide-y divide-gray-200 dark:divide-slate-700">
                {loading && invoices.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="px-6 py-8 text-center text-sm text-slate-400">
                      <RefreshCw className="h-4 w-4 animate-spin inline mr-2" /> Memuat data Invoice...
                    </td>
                  </tr>
                ) : filteredInvoices.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                      <div className="flex flex-col items-center justify-center space-y-2">
                        <FileText className="w-10 h-10 text-slate-400 dark:text-slate-500" />
                        <p className="font-medium">
                          {error
                            ? 'Gagal mengambil data dari server.'
                            : searchTerm
                              ? `Tidak ada Invoice yang cocok dengan "${searchTerm}".`
                              : 'Belum ada Invoice yang diterbitkan.'}
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  pagination.paginatedItems.map((inv) => {
                    const bankInfo = resolveBankInfo(inv);
                    return (
                      <tr
                        key={inv.id || inv.invoice_number}
                        className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition"
                      >
                        <td className="px-6 py-4 whitespace-nowrap text-sm">
                          <div className="font-mono font-bold text-blue-600 dark:text-blue-400">
                            {inv.invoice_number}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {inv.customer_name}
                          </div>
                          {inv.journal_voucher_id && (
                            <span className="inline-block mt-0.5 text-[10px] font-semibold text-indigo-600 dark:text-indigo-400">
                              Jurnal Terposting
                            </span>
                          )}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500 dark:text-slate-300">
                          {extractCleanDate(inv)}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500 dark:text-slate-300">
                          {inv.due_date ? String(inv.due_date).slice(0, 10) : '-'}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap">
                          <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                            {bankInfo.bankName}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            {bankInfo.accountNo || '-'}
                          </div>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-bold text-slate-900 dark:text-white">
                          {formatRupiah(calcInvoiceGrandTotal(inv))}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-center text-sm">
                          <span className={`px-2.5 py-1 rounded-full text-xs font-semibold border inline-flex items-center gap-1 w-max ${statusBadgeClass(inv.status || 'Unpaid')}`}>
                            {inv.status || 'Unpaid'}
                          </span>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-center text-xs font-medium">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSelectedInvoice(inv)}
                              className="text-indigo-700 dark:text-indigo-200 bg-indigo-100 dark:bg-indigo-600/30 hover:bg-indigo-200 dark:hover:bg-indigo-600/50 border border-indigo-200 dark:border-indigo-500/40 px-2.5 py-1.5 rounded-md transition cursor-pointer inline-flex items-center gap-1"
                              title="Lihat Detail Invoice"
                            >
                              <Eye className="h-3.5 w-3.5" /> Detail
                            </button>
                            <button
                              type="button"
                              onClick={() => printInvoice(inv)}
                              className="text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 px-2.5 py-1.5 rounded-md transition cursor-pointer inline-flex items-center gap-1"
                              title="Cetak Invoice"
                            >
                              <Printer className="h-3.5 w-3.5" /> Cetak
                            </button>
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
                Catatan History Invoice Per Bulan
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Rekap tagihan otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk langsung membuka rinciannya.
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
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Jumlah Invoice</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Paid / Unpaid</th>
                  <th className="px-6 py-3 text-right text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Total Tagihan</th>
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
                          {rec.totalInvoices} Invoice
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-semibold">
                          <span className="text-emerald-600 dark:text-emerald-400">{rec.paidCount} Paid</span>
                          <span className="text-slate-400 dark:text-slate-500 mx-1.5">|</span>
                          <span className="text-rose-600 dark:text-rose-400">{rec.unpaidCount} Unpaid</span>
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-right text-sm font-bold text-blue-600 dark:text-blue-400">
                          {formatRupiah(rec.totalAmount)}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              disabled={rec.totalInvoices === 0 || exporting}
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
                                    Rincian Invoice — {rec.label}
                                  </h3>
                                  <p className="text-xs text-slate-500 dark:text-slate-400">
                                    Total {rec.totalInvoices} tagihan • Total Nilai: {formatRupiah(rec.totalAmount)}
                                  </p>
                                </div>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={rec.totalInvoices === 0 || exporting}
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
                                  Tidak ada catatan Invoice pada bulan {rec.label}.
                                </p>
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                                    <thead>
                                      <tr className="text-left text-xs uppercase text-slate-500 dark:text-slate-400">
                                        <th className="py-2 px-3">Tanggal</th>
                                        <th className="py-2 px-3">No. Invoice</th>
                                        <th className="py-2 px-3">Customer</th>
                                        <th className="py-2 px-3">Ref D.O</th>
                                        <th className="py-2 px-3">Bank Account</th>
                                        <th className="py-2 px-3 text-right">Total</th>
                                        <th className="py-2 px-3 text-center">Status</th>
                                        <th className="py-2 px-3 text-center">Aksi</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                      {rec.items.map((invItem, i) => {
                                        const itemBank = resolveBankInfo(invItem);
                                        return (
                                          <tr
                                            key={invItem.id || invItem.invoice_number || i}
                                            className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                                          >
                                            <td className="py-2 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                              {extractCleanDate(invItem)}
                                            </td>
                                            <td className="py-2 px-3 font-mono font-bold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                                              {invItem.invoice_number}
                                            </td>
                                            <td className="py-2 px-3 text-slate-800 dark:text-white font-medium">
                                              {invItem.customer_name}
                                            </td>
                                            <td className="py-2 px-3 font-mono text-slate-500 dark:text-slate-400 text-xs">
                                              {invItem.do_reference || invItem.do_number || '-'}
                                            </td>
                                            <td className="py-2 px-3 text-xs whitespace-nowrap">
                                              <div className="text-slate-800 dark:text-slate-200 font-semibold">
                                                {itemBank.bankName}
                                              </div>
                                              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                                {itemBank.accountNo || '-'}
                                              </div>
                                            </td>
                                            <td className="py-2 px-3 text-right font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                                              {formatRupiah(calcInvoiceGrandTotal(invItem))}
                                            </td>
                                            <td className="py-2 px-3 text-center whitespace-nowrap">
                                              <span className={`px-2 py-0.5 rounded-full text-xs font-semibold border ${statusBadgeClass(invItem.status || 'Unpaid')}`}>
                                                {invItem.status || 'Unpaid'}
                                              </span>
                                            </td>
                                            <td className="py-2 px-3 text-center whitespace-nowrap space-x-2">
                                              <button
                                                type="button"
                                                onClick={() => setSelectedInvoice(invItem)}
                                                className="text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                              >
                                                <Eye className="h-3.5 w-3.5" /> Detail
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => printInvoice(invItem)}
                                                className="text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                              >
                                                <Printer className="h-3.5 w-3.5" /> Cetak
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
  );
}