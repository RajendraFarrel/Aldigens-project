import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  FileText, Plus, ArrowLeft, Save, Trash2, Printer, CheckCircle2,
  RefreshCw, Calendar, DollarSign, List, History, ChevronRight, BookOpen, Landmark
} from 'lucide-react';
import api, { getMasterSettings } from '../services/api';
import logoPerusahaan from '../../LOGO ALDIGENS2.jpeg';
import { swalError, swalConfirm, swalToast } from '../utils/swal';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';

const INVOICE_STORAGE_KEY = 'aldigens_invoices';
const INVOICE_BANK_CACHE_KEY = 'aldigens_invoice_bank_cache';
const MASTER_SETTINGS_CACHE_KEY = 'aldigens_master_settings';
const DO_STORAGE_KEY = 'aldigens_delivery_orders';
const SO_STORAGE_KEY = 'aldigens_sales_orders';

const INACTIVE_INVOICE_STATUSES = ['cancelled', 'batal', 'void', 'rejected'];
const BILLABLE_DO_STATUSES = [
  'ready', 'ready to ship', 'shipped', 'delivered', 'approved', 'bast signed'
];

const normKey = (val) => String(val ?? '').trim().toLowerCase();

const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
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

// Fallback jika data bank_accounts di Master Settings belum dimuat / kosong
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
    'bank_accounts', 'bank_account', 'banks', 'bank', 'rekening_bank', 'rekening', 'bank_rekening'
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
      'no_rekening', 'nomor_rekening', 'rekening', 'no_rek', 'rek_no', 'number'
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
      'owner_name', 'owner', 'holder_name', 'holder', 'nama_rekening', 'account_holder'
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

  if (subTotal == null) subTotal = grand != null ? (tax != null ? Number(grand) - Number(tax) : Math.round(Number(grand) / (1 + taxPct / 100))) : 0;
  if (tax == null) tax = Math.round(Number(subTotal) * taxPct / 100);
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
  * { box-sizing: border-box; }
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

export default function Invoice() {
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  // Guard agar StrictMode dev, klik refresh beruntun, & ganti dropdown DO tidak memicu HTTP 429 / race condition
  const didInitialFetchRef = useRef(false);
  const isFetchingInvoicesRef = useRef(false);
  const isFetchingRefDataRef = useRef(false);
  const isFetchingSettingsRef = useRef(false);
  const doSelectSeqRef = useRef(0);

  // Data transaksi wajib bersumber dari API server agar sinkron di semua perangkat LAN
  const [invoices, setInvoices] = useState([]);
  const [deliveryOrders, setDeliveryOrders] = useState([]);
  const [salesOrders, setSalesOrders] = useState([]);
  const [masterSettings, setMasterSettings] = useState(() => readCache([MASTER_SETTINGS_CACHE_KEY]));
  const [loading, setLoading] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState(null);
  const [saving, setSaving] = useState(false);
  const [postingId, setPostingId] = useState(null);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [bankPreset, setBankPreset] = useState(PRINT_PAYMENT_INFO.bankName);
  const [bankManuallyEdited, setBankManuallyEdited] = useState(false);

  // Tab & Filter Bulan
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
    if (monthFilter === 'ALL') return invoices;
    return invoices.filter((inv) => {
      const ym = extractYearMonth(extractCleanDate(inv));
      return ym?.key === monthFilter;
    });
  }, [invoices, monthFilter]);

  const pagination = usePagination(filteredInvoices, 10);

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
      const paidCount = list.filter((x) => (x.status || 'Unpaid') === 'Paid').length;
      const unpaidCount = list.filter((x) => (x.status || 'Unpaid') !== 'Paid').length;
      const totalAmount = list.reduce((sum, x) => sum + calcInvoiceGrandTotal(x), 0);

      records.push({
        key,
        month: m,
        year: selectedHistoryYear,
        label: `${MONTHS_ID[m - 1]} ${selectedHistoryYear}`,
        isPastMonth: selectedHistoryYear < currentYear || m < currentMonth,
        items: list,
        totalInvoices: list.length,
        paidCount,
        unpaidCount,
        totalAmount,
      });
    }
    return records;
  }, [invoices, selectedHistoryYear, currentYear, currentMonth]);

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

  // Sinkronkan field bank terpilih saat Master Settings selesai dimuat (kecuali user mengedit manual / pilih CUSTOM)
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
    const items = [...formData.items];
    items[index][field] = ['qty', 'unit_price', 'discount'].includes(field) ? Number(value) : value;
    setFormData({ ...formData, items });
  };

  const handleAddItem = () => {
    setFormData({
      ...formData,
      items: [...formData.items, { part_number: '', description: '', qty: 1, unit_price: 0, discount: 0 }],
    });
  };

  const handleRemoveItem = (index) => {
    setFormData({ ...formData, items: formData.items.filter((_, i) => i !== index) });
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

  const statusBadge = (status) => {
    const map = {
      Unpaid: 'bg-rose-500/15 text-rose-600 border-rose-500/30',
      Partial: 'bg-amber-500/15 text-amber-600 border-amber-500/30',
      Paid: 'bg-emerald-500/15 text-emerald-600 border-emerald-500/30',
      Cancelled: 'bg-slate-800 text-slate-300 border-slate-700',
    };
    return map[status] || 'bg-slate-800 text-slate-300 border-slate-700';
  };

  const printInvoice = (invData) => {
    if (!invData) return;

    const logoUrl = new URL(logoPerusahaan, window.location.origin).href;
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
    <div className="p-4 md:p-8 w-full max-w-full space-y-6">
      {!isCreating && !selectedInvoice && (
        <>
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-white p-6 rounded-2xl shadow-sm border border-slate-800">
            <div className="flex items-center gap-4">
              <div className="bg-indigo-500 p-3 rounded-xl shadow">
                <FileText className="h-6 w-6 text-white" />
              </div>
              <div>
                <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">Invoice</h1>
                <p className="text-sm text-slate-500 mt-1">Terbitkan tagihan resmi ke pelanggan berdasarkan Surat Jalan (DO) atau BAST.</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  if (loading) return;
                  fetchInvoices(false);
                  fetchDOsAndSOs();
                  fetchMasterSettings();
                }}
                title="Refresh data dari server"
                className="p-2.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-60 text-slate-700 rounded-xl transition cursor-pointer"
              >
                <RefreshCw className={`w-5 h-5 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => {
                  resetForm();
                  setIsCreating(true);
                }}
                className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2.5 rounded-xl font-medium shadow-lg shadow-indigo-500/25 transition-all cursor-pointer"
              >
                <Plus className="w-5 h-5" />
                <span>Buat Invoice</span>
              </button>
            </div>
          </div>

          {/* Switcher Tab Daftar & History Per Bulan */}
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 bg-white p-4 rounded-2xl shadow-sm border border-slate-800">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveTab('list')}
                className={`px-4 py-2 rounded-xl text-sm font-semibold flex items-center gap-2 transition cursor-pointer ${
                  activeTab === 'list'
                    ? 'bg-indigo-600 text-white shadow'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                <List className="h-4 w-4" />
                <span>Daftar Invoice</span>
                <span className={`px-2 py-0.5 text-xs rounded-full ${activeTab === 'list' ? 'bg-black/20' : 'bg-slate-200'}`}>
                  {invoices.length}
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
                    ? 'bg-indigo-600 text-white shadow'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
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
                  className="px-3 py-2 bg-slate-50 border border-slate-700 text-slate-700 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-500"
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

      {successMsg && (
        <div className="bg-emerald-50 border border-emerald-500/30 text-emerald-700 text-sm px-4 py-3 rounded-xl flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4" /> {successMsg}
        </div>
      )}

      {error && (
        <div className="bg-red-50 border border-red-500/30 text-red-600 text-sm px-4 py-3 rounded-xl">
          {error}
        </div>
      )}

      {isCreating ? (
        <form onSubmit={handleSubmit} className="bg-white rounded-2xl shadow-sm border border-slate-800 p-8 space-y-8 w-full">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center border-b border-slate-800 pb-5 gap-4">
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => {
                  doSelectSeqRef.current += 1;
                  setIsCreating(false);
                }}
                className="p-2.5 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-600 transition cursor-pointer"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div>
                <h2 className="text-xl font-bold text-slate-800">Formulir Invoice Baru</h2>
                <p className="text-sm text-slate-500">Kuantitas ditarik dari D.O dan harga otomatis mengikuti Sales Order terkait.</p>
              </div>
            </div>
            <button type="submit" disabled={saving} className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white px-6 py-2.5 rounded-xl font-medium shadow-lg shadow-emerald-500/20 transition cursor-pointer">
              {saving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>{saving ? 'Menyimpan...' : 'Simpan Invoice'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
            <div className="space-y-1.5 lg:col-span-1">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Referensi D.O / BAST</label>
              <select
                value={formData.do_reference}
                onChange={(e) => handleSelectDO(e.target.value)}
                className="w-full bg-slate-50 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500 transition cursor-pointer"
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
            <div className="space-y-1.5 lg:col-span-1">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">No. Invoice</label>
              <input type="text" required className="w-full bg-slate-50 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500 transition" value={formData.invoice_number} onChange={(e) => setFormData({ ...formData, invoice_number: e.target.value })} />
            </div>
            <div className="space-y-1.5 lg:col-span-1">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Tanggal Faktur</label>
              <input type="date" required className="w-full bg-slate-50 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500 transition" value={formData.date} onChange={(e) => setFormData({ ...formData, date: e.target.value })} />
            </div>
            <div className="space-y-1.5 lg:col-span-1">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Jatuh Tempo (Due Date)</label>
              <input type="date" required className="w-full bg-slate-50 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500 transition" value={formData.due_date} onChange={(e) => setFormData({ ...formData, due_date: e.target.value })} />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Nama Customer <span className="text-red-500">*</span></label>
              <input type="text" required className="w-full bg-slate-50 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500 transition" value={formData.customer_name} onChange={(e) => setFormData({ ...formData, customer_name: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Alamat Penagihan <span className="text-red-500">*</span></label>
              <input type="text" required className="w-full bg-slate-50 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500 transition" value={formData.customer_address} onChange={(e) => setFormData({ ...formData, customer_address: e.target.value })} />
            </div>
          </div>

          {/* Bank Account / Tujuan Pembayaran */}
          <div className="bg-slate-50 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Landmark className="w-4 h-4 text-indigo-500" />
              <h3 className="text-sm font-bold uppercase tracking-wider text-slate-700">
                Bank Account (Tujuan Pembayaran)
              </h3>
            </div>

            <div className={`grid grid-cols-1 gap-4 ${bankPreset === 'CUSTOM' ? 'md:grid-cols-4' : 'md:grid-cols-3'}`}>
              <div className="space-y-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Pilih Bank <span className="text-red-500">*</span>
                </label>
                <select
                  value={bankPreset}
                  onChange={(e) => handleBankPresetChange(e.target.value)}
                  className="w-full bg-white border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-indigo-500 transition cursor-pointer"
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
                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Nama Bank <span className="text-red-500">*</span>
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
                    className="w-full bg-white border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-indigo-500 transition"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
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
                  className="w-full bg-white border border-slate-700 rounded-xl px-4 py-3 text-sm font-mono outline-none focus:ring-2 focus:ring-indigo-500 transition"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Atas Nama Account <span className="text-red-500">*</span>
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
                  className="w-full bg-white border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-indigo-500 transition"
                />
              </div>
            </div>
          </div>

          <div className="space-y-4 pt-6 border-t border-slate-800">
            <div className="flex justify-between items-center">
              <h3 className="text-sm font-bold uppercase tracking-wider text-slate-700 flex items-center gap-2">
                <DollarSign className="w-4 h-4 text-indigo-500" /> Rincian Tagihan
              </h3>
              <button type="button" onClick={handleAddItem} className="flex items-center gap-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs px-4 py-2 rounded-xl transition cursor-pointer">
                <Plus className="w-4 h-4" /> Tambah Baris
              </button>
            </div>

            {formData.items.length === 0 ? (
              <p className="text-sm text-slate-400 bg-slate-50 border border-dashed border-slate-700 rounded-xl p-6 text-center">
                Belum ada rincian tagihan. Tarik dari D.O / BAST atau tambah manual.
              </p>
            ) : (
              <div className="space-y-3">
                {formData.items.map((item, index) => (
                  <div key={index} className="grid grid-cols-1 md:grid-cols-12 gap-4 bg-slate-50 p-5 rounded-2xl border border-slate-800 items-center">
                    <div className="md:col-span-2">
                      <label className="block text-[11px] font-bold text-slate-400 mb-1.5">PART NUMBER</label>
                      <input
                        type="text"
                        placeholder="Kode"
                        className="w-full bg-white border border-slate-700 rounded-xl px-3 py-2 text-sm font-mono outline-none focus:ring-2 focus:ring-indigo-500"
                        value={item.part_number || ''}
                        onChange={(e) => handleItemChange(index, 'part_number', e.target.value)}
                      />
                    </div>
                    <div className="md:col-span-4">
                      <label className="block text-[11px] font-bold text-slate-400 mb-1.5">DESKRIPSI BARANG / PROYEK</label>
                      <input
                        type="text"
                        required
                        className="w-full bg-white border border-slate-700 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-500"
                        value={item.description}
                        onChange={(e) => handleItemChange(index, 'description', e.target.value)}
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block text-[11px] font-bold text-slate-400 mb-1.5">QTY</label>
                      <input
                        type="number"
                        min="1"
                        required
                        className="w-full bg-white border border-slate-700 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-500 text-center"
                        value={item.qty}
                        onChange={(e) => handleItemChange(index, 'qty', e.target.value)}
                      />
                    </div>
                    <div className="md:col-span-3">
                      <label className="block text-[11px] font-bold text-slate-400 mb-1.5">HARGA SATUAN (Rp)</label>
                      <input
                        type="number"
                        min="0"
                        required
                        className="w-full bg-white border border-slate-700 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-500 text-right"
                        value={item.unit_price}
                        onChange={(e) => handleItemChange(index, 'unit_price', e.target.value)}
                      />
                    </div>
                    <div className="md:col-span-1 text-right">
                      {formData.items.length > 1 && (
                        <button type="button" onClick={() => handleRemoveItem(index)} className="p-2.5 text-rose-500 hover:bg-rose-500/10 rounded-xl transition cursor-pointer mt-5 md:mt-0">
                          <Trash2 className="w-5 h-5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {formData.items.length > 0 && (
              <div className="rounded-2xl p-6 border border-slate-700/80 bg-slate-900/90 space-y-3 mt-6 shadow-inner">
                <div className="flex justify-between items-center text-sm font-medium text-slate-400">
                  <span>Sub Total:</span>
                  <span className="text-slate-200 font-semibold">{formatRupiah(formSubTotal)}</span>
                </div>
                <div className="flex justify-between items-center text-sm font-medium text-slate-400">
                  <div className="flex items-center gap-2">
                    <span>PPN:</span>
                    <select
                      value={taxPct}
                      onChange={(e) => setFormData({ ...formData, tax_percentage: Number(e.target.value) })}
                      className="bg-slate-800 border border-slate-600 text-slate-200 rounded-lg px-2 py-1 text-xs outline-none cursor-pointer"
                    >
                      <option value={0}>0% (Tanpa PPN)</option>
                      <option value={11}>11%</option>
                    </select>
                  </div>
                  <span className="text-slate-200 font-semibold">{formatRupiah(formTaxAmount)}</span>
                </div>
                <div className="border-t border-slate-700/80 pt-3 flex justify-between items-center text-lg font-bold">
                  <span className="text-slate-100">Grand Total:</span>
                  <span className="text-indigo-400">{formatRupiah(formGrandTotal)}</span>
                </div>
              </div>
            )}
          </div>
        </form>
      ) : selectedInvoice ? (
        <div className="bg-white rounded-2xl shadow-sm border border-slate-800 p-8 space-y-8 w-full">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center border-b border-slate-800 pb-5 gap-4">
            <div className="flex items-center gap-4">
              <button type="button" onClick={() => setSelectedInvoice(null)} className="p-2.5 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-600 transition cursor-pointer">
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div>
                <h2 className="text-2xl font-black text-slate-800 tracking-tight">Invoice: {selectedInvoice.invoice_number}</h2>
                <p className="text-sm text-slate-500 flex items-center gap-1.5 mt-1">
                  <Calendar className="w-4 h-4" /> {extractCleanDate(selectedInvoice)}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <span className={`px-4 py-2 rounded-xl text-sm font-bold border ${statusBadge(selectedInvoice.status || 'Unpaid')}`}>
                {selectedInvoice.status || 'Unpaid'}
              </span>

              {selectedInvoice.journal_voucher_id ? (
                <span className="px-3.5 py-2 rounded-xl text-xs font-bold bg-indigo-50 text-indigo-700 border border-indigo-500/30">
                  Jurnal Terposting
                </span>
              ) : (
                <button
                  type="button"
                  disabled={postingId === selectedInvoice.id}
                  onClick={() => handlePostJurnal(selectedInvoice)}
                  className="flex items-center gap-1.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-xs px-4 py-2.5 rounded-xl font-medium transition cursor-pointer shadow-sm"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>{postingId === selectedInvoice.id ? 'Memposting...' : 'Post Jurnal'}</span>
                </button>
              )}

              {selectedInvoice.status !== 'Paid' ? (
                <button
                  type="button"
                  onClick={() => handleUpdateStatus('Paid')}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs px-4 py-2.5 rounded-xl font-medium transition cursor-pointer shadow-sm"
                >
                  Tandai Lunas (Paid)
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleUpdateStatus('Unpaid')}
                  className="bg-rose-600 hover:bg-rose-700 text-white text-xs px-4 py-2.5 rounded-xl font-medium transition cursor-pointer shadow-sm"
                >
                  Ubah ke Unpaid
                </button>
              )}

              <button
                type="button"
                onClick={() => printInvoice(selectedInvoice)}
                className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2.5 rounded-xl font-medium transition cursor-pointer shadow-sm"
              >
                <Printer className="w-4 h-4" /> Cetak Invoice
              </button>
            </div>
          </div>

          <div className="bg-slate-50 p-6 rounded-2xl border border-slate-800 space-y-5">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
              <div className="col-span-2">
                <p className="text-[11px] font-bold text-slate-400 mb-1.5 uppercase tracking-wider">Bill To</p>
                <p className="font-bold text-slate-800 text-base">{selectedInvoice.customer_name}</p>
                <p className="font-medium text-slate-600 text-sm mt-1">{selectedInvoice.customer_address || '-'}</p>
              </div>
              <div>
                <p className="text-[11px] font-bold text-slate-400 mb-1.5 uppercase tracking-wider">Jatuh Tempo</p>
                <p className="font-semibold text-slate-800">
                  {selectedInvoice.due_date ? String(selectedInvoice.due_date).slice(0, 10) : '-'}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-bold text-slate-400 mb-1.5 uppercase tracking-wider">Ref D.O / BAST</p>
                <p className="font-semibold text-slate-800">{selectedInvoice.do_reference || selectedInvoice.do_number || '-'}</p>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-800 flex flex-col sm:flex-row sm:items-center gap-4">
              <div className="flex items-center gap-2 text-indigo-500">
                <Landmark className="w-4 h-4" />
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Bank Account :</span>
              </div>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
                <span className="font-bold text-slate-800">{selectedBankInfo.bankName}</span>
                <span className="font-mono text-slate-600">
                  No. Rek: <strong className="text-slate-800">{selectedBankInfo.accountNo || '-'}</strong>
                </span>
                <span className="text-slate-600">
                  a.n. <strong className="text-slate-800">{selectedBankInfo.accountName}</strong>
                </span>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-800 rounded-2xl">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-800 text-slate-500 text-[11px] uppercase tracking-wider">
                  <th className="p-4 font-bold w-12 text-center">No</th>
                  <th className="p-4 font-bold">Deskripsi Barang</th>
                  <th className="p-4 font-bold text-center w-24">Qty</th>
                  <th className="p-4 font-bold text-right w-40">Harga Satuan</th>
                  <th className="p-4 font-bold text-right w-40">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {(selectedInvoice.items || []).length === 0 ? (
                  <tr><td colSpan="5" className="p-12 text-center text-sm text-slate-400">Tidak ada rincian.</td></tr>
                ) : selectedInvoice.items.map((it, idx) => {
                  const safeQty = Number(it.qty ?? it.quantity) || 1;
                  const safePrice = Number(it.unit_price ?? it.price ?? 0);
                  const lineTotal = calcLineTotal(it);

                  return (
                    <tr key={idx} className="hover:bg-slate-50/50 transition">
                      <td className="p-4 text-sm font-semibold text-slate-500 text-center">{idx + 1}</td>
                      <td className="p-4 text-sm font-medium text-slate-700">
                        {it.part_number && <span className="font-mono text-xs text-indigo-400 mr-2">[{it.part_number}]</span>}
                        {it.description}
                      </td>
                      <td className="p-4 text-sm text-center font-bold text-slate-800">{safeQty}</td>
                      <td className="p-4 text-sm text-right text-slate-600">{formatRupiah(safePrice)}</td>
                      <td className="p-4 text-sm text-right font-bold text-slate-800">{formatRupiah(lineTotal)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {selectedInvoice.items && selectedInvoice.items.length > 0 && (
              <div className="bg-slate-900/90 border-t border-slate-800 p-5 space-y-2 text-sm">
                <div className="flex justify-end items-center gap-6">
                  <span className="font-semibold text-slate-400">Sub Total:</span>
                  <span className="font-bold text-slate-200 w-36 text-right">
                    {formatRupiah(selectedSubTotal)}
                  </span>
                </div>
                <div className="flex justify-end items-center gap-6">
                  <span className="font-semibold text-slate-400">PPN {selectedTaxPct}%:</span>
                  <span className="font-bold text-slate-200 w-36 text-right">
                    {formatRupiah(selectedTaxAmount)}
                  </span>
                </div>
                <div className="flex justify-end items-center gap-6 pt-3 mt-3 border-t border-slate-800">
                  <span className="font-bold text-slate-100 text-base">Grand Total:</span>
                  <span className="font-black text-indigo-400 text-base w-36 text-right">
                    {formatRupiah(selectedGrandTotal)}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : activeTab === 'list' ? (
        <div className="bg-white rounded-2xl shadow-sm border border-slate-800 overflow-hidden w-full">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 text-slate-500 text-[11px] uppercase tracking-wider border-b border-slate-800">
                  <th className="p-5 font-bold">No. Invoice</th>
                  <th className="p-5 font-bold">Customer</th>
                  <th className="p-5 font-bold">Tanggal</th>
                  <th className="p-5 font-bold">Jatuh Tempo</th>
                  <th className="p-5 font-bold">Bank Account</th>
                  <th className="p-5 font-bold text-right">Total</th>
                  <th className="p-5 font-bold text-center">Status</th>
                  <th className="p-5 font-bold text-center">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {loading && invoices.length === 0 ? (
                  <tr><td colSpan="8" className="text-center p-12 text-slate-400 text-sm">
                    <RefreshCw className="h-5 w-5 animate-spin inline mr-2" /> Memuat data...
                  </td></tr>
                ) : filteredInvoices.length === 0 ? (
                  <tr><td colSpan="8" className="text-center p-16 text-slate-400 text-sm">
                    <div className="flex flex-col items-center justify-center space-y-3">
                      <FileText className="w-12 h-12 text-slate-500" />
                      <p className="font-medium">
                        {error ? 'Gagal mengambil data dari server.' : 'Belum ada Invoice yang diterbitkan.'}
                      </p>
                    </div>
                  </td></tr>
                ) : pagination.paginatedItems.map((inv) => {
                  const bankInfo = resolveBankInfo(inv);
                  return (
                    <tr key={inv.id || inv.invoice_number} className="hover:bg-slate-50/80 transition text-sm">
                      <td className="p-5 font-bold text-slate-800">
                        <div>{inv.invoice_number}</div>
                        {inv.journal_voucher_id && (
                          <span className="text-[10px] font-semibold text-indigo-600">Jurnal Terposting</span>
                        )}
                      </td>
                      <td className="p-5 text-slate-700 font-medium">{inv.customer_name}</td>
                      <td className="p-5 text-slate-500 whitespace-nowrap">{extractCleanDate(inv)}</td>
                      <td className="p-5 text-slate-500 whitespace-nowrap">{inv.due_date ? String(inv.due_date).slice(0, 10) : '-'}</td>
                      <td className="p-5 whitespace-nowrap">
                        <div className="text-slate-700 font-semibold text-xs">{bankInfo.bankName}</div>
                        <div className="text-[11px] font-mono text-slate-400">{bankInfo.accountNo || '-'}</div>
                      </td>
                      <td className="p-5 text-right font-semibold text-slate-800 whitespace-nowrap">{formatRupiah(calcInvoiceGrandTotal(inv))}</td>
                      <td className="p-5 text-center">
                        <span className={`px-3 py-1 rounded-full text-xs font-bold border ${statusBadge(inv.status || 'Unpaid')}`}>{inv.status || 'Unpaid'}</span>
                      </td>
                      <td className="p-5 text-center">
                        <button type="button" onClick={() => setSelectedInvoice(inv)} className="text-indigo-600 hover:text-white font-semibold text-xs bg-indigo-50 hover:bg-indigo-600 px-4 py-2 rounded-xl transition-all cursor-pointer">
                          Lihat Detail
                        </button>
                      </td>
                    </tr>
                  );
                })}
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
        <div className="bg-white rounded-2xl shadow-sm border border-slate-800 p-6 space-y-4">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Catatan History Invoice Per Bulan
              </h2>
              <p className="text-xs text-slate-500">
                Rekap tagihan otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk langsung membuka rinciannya.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-500 uppercase">Tahun:</span>
              <select
                value={selectedHistoryYear}
                onChange={(e) => {
                  setSelectedHistoryYear(Number(e.target.value));
                  setExpandedHistoryMonthKey(null);
                }}
                className="px-3 py-1.5 bg-slate-50 border border-slate-700 text-slate-800 rounded-xl text-sm font-semibold"
              >
                {availableYears.map((yr) => (
                  <option key={yr} value={yr}>{yr}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-800 rounded-xl">
            <table className="min-w-full divide-y divide-slate-800">
              <thead className="bg-slate-50 border-b border-slate-800">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-slate-500 uppercase">Periode Bulan</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-500 uppercase">Jumlah Invoice</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-500 uppercase">Paid / Unpaid</th>
                  <th className="px-6 py-3 text-right text-xs font-semibold text-slate-500 uppercase">Total Tagihan</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-500 uppercase">Catatan / Detail</th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-slate-800">
                {monthlyHistoryRecords.map((rec) => {
                  const isSelected = expandedHistoryMonthKey === rec.key;
                  return (
                    <React.Fragment key={rec.key}>
                      <tr
                        onClick={() => setExpandedHistoryMonthKey(isSelected ? null : rec.key)}
                        className={`transition cursor-pointer ${
                          isSelected
                            ? 'bg-indigo-50/70'
                            : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="px-6 py-3.5 whitespace-nowrap text-sm font-semibold text-slate-900">
                          <div className="flex items-center gap-2">
                            <Calendar className="h-4 w-4 text-indigo-600" />
                            <span>{rec.label}</span>
                            {rec.isPastMonth ? (
                              <span className="px-2 py-0.5 text-[10px] rounded bg-slate-100 text-slate-600 border border-slate-700">
                                Arsip Bulan Lalu
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 text-[10px] rounded bg-indigo-50 text-indigo-700 border border-indigo-500/30">
                                Bulan Berjalan
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-slate-700 font-semibold">
                          {rec.totalInvoices} Invoice
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-semibold">
                          <span className="text-emerald-600">{rec.paidCount} Paid</span>
                          <span className="text-slate-500 mx-1.5">|</span>
                          <span className="text-rose-600">{rec.unpaidCount} Unpaid</span>
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-right text-sm font-bold text-indigo-600">
                          {formatRupiah(rec.totalAmount)}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedHistoryMonthKey(isSelected ? null : rec.key);
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-500/30 transition cursor-pointer"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            <span>{isSelected ? 'Tutup Rincian' : 'Lihat Rincian'}</span>
                            <ChevronRight className={`h-3.5 w-3.5 transition-transform ${isSelected ? 'rotate-90' : ''}`} />
                          </button>
                        </td>
                      </tr>

                      {isSelected && (
                        <tr>
                          <td colSpan={5} className="p-4 bg-slate-50 border-t border-slate-800">
                            <div className="p-4 rounded-xl bg-white border border-slate-800 space-y-3 shadow-xs">
                              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-800 pb-2.5">
                                <div>
                                  <h3 className="text-sm font-bold text-slate-900">
                                    Rincian Invoice — {rec.label}
                                  </h3>
                                  <p className="text-xs text-slate-500">
                                    Total {rec.totalInvoices} tagihan • Total Nilai: {formatRupiah(rec.totalAmount)}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setExpandedHistoryMonthKey(null)}
                                  className="text-xs text-slate-600 hover:text-slate-900 px-2.5 py-1 rounded bg-slate-100 cursor-pointer"
                                >
                                  Tutup
                                </button>
                              </div>

                              {rec.items.length === 0 ? (
                                <p className="text-sm text-slate-400 py-4 text-center">
                                  Tidak ada catatan Invoice pada bulan {rec.label}.
                                </p>
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="min-w-full divide-y divide-slate-800 text-sm">
                                    <thead>
                                      <tr className="text-left text-xs uppercase text-slate-400 border-b border-slate-800">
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
                                    <tbody className="divide-y divide-slate-800">
                                      {rec.items.map((invItem, i) => {
                                        const itemBank = resolveBankInfo(invItem);
                                        return (
                                          <tr key={invItem.id || invItem.invoice_number || i} className="hover:bg-slate-50">
                                            <td className="py-2 px-3 text-slate-500 whitespace-nowrap">{extractCleanDate(invItem)}</td>
                                            <td className="py-2 px-3 font-bold text-slate-800 whitespace-nowrap">
                                              {invItem.invoice_number}
                                            </td>
                                            <td className="py-2 px-3 text-slate-700 font-medium">{invItem.customer_name}</td>
                                            <td className="py-2 px-3 text-slate-500 text-xs">{invItem.do_reference || invItem.do_number || '-'}</td>
                                            <td className="py-2 px-3 text-xs whitespace-nowrap">
                                              <div className="text-slate-700 font-semibold">{itemBank.bankName}</div>
                                              <div className="text-[11px] font-mono text-slate-400">{itemBank.accountNo || '-'}</div>
                                            </td>
                                            <td className="py-2 px-3 text-right font-semibold text-slate-800 whitespace-nowrap">
                                              {formatRupiah(calcInvoiceGrandTotal(invItem))}
                                            </td>
                                            <td className="py-2 px-3 text-center whitespace-nowrap">
                                              <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${statusBadge(invItem.status || 'Unpaid')}`}>
                                                {invItem.status || 'Unpaid'}
                                              </span>
                                            </td>
                                            <td className="py-2 px-3 text-center whitespace-nowrap space-x-2">
                                              <button
                                                type="button"
                                                onClick={() => setSelectedInvoice(invItem)}
                                                className="text-indigo-600 hover:text-indigo-800 inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                              >
                                                Detail
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => printInvoice(invItem)}
                                                className="text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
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