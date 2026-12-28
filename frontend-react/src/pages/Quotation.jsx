import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import * as XLSX from 'xlsx';
import {
  FileSignature, PlusCircle, Plus, ArrowLeft, Save, Trash2, Printer,
  CheckCircle2, RefreshCw, Calendar, Package, ArrowRightCircle, XCircle,
  List, History, ChevronRight, FileText, FileSpreadsheet, Search, Eye, X, Clock,
} from 'lucide-react';
import api, { getProducts, getCustomers, getCustomerPartNumbers, getMasterSettings } from '../services/api';
import { swalError, swalSuccess, swalToast } from '../utils/swal';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';
import logoAldigens from '../../LOGO ALDIGENS2.jpeg';

const QUOTATION_STORAGE_KEY = 'aldigens_quotations';
const MASTER_SETTINGS_CACHE_KEY = 'aldigens_master_settings';

const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

const MONTHS_SHORT_ID = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
];

const DEFAULT_CURRENCY = 'IDR (Rupiah)';
const DEFAULT_PLACE_OF_DELIVERY = 'Franco Jakarta';
const DEFAULT_TERMS_OF_PAYMENT = 'Full payment 30 days after invoice received';
const DEFAULT_TERMS_OF_DELIVERY = 'Indent 3-5 days';
const DEFAULT_TERMS_OF_WARRANTY = '1 Year';

const getTodayStr = () => {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

const addDaysStr = (days) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

const isValidDbId = (id) => {
  const num = Number(id);
  return Number.isInteger(num) && num > 0 && num < 2147483647;
};

const escapeHtml = (str) =>
  String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');

const extractCleanDate = (item) => {
  const raw = String(item?.date || item?.quotation_date || item?.created_at || '');
  return raw.includes('T') ? raw.split('T')[0] : raw.slice(0, 10);
};

const sortQuotationsLatest = (list = []) =>
  [...list].sort((a, b) => {
    const dateA = extractCleanDate(a);
    const dateB = extractCleanDate(b);
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    return Number(b?.id || 0) - Number(a?.id || 0);
  });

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

const formatQuoteDate = (dateStr) => {
  const clean = String(dateStr || '').split('T')[0];
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return dateStr || '-';
  const yy = m[1].slice(-2);
  const monthName = MONTHS_SHORT_ID[Number(m[2]) - 1] || m[2];
  return `${m[3]}-${monthName}-${yy}`;
};

const formatCurrencyLabel = (val) => {
  const s = String(val || '').trim();
  if (!s || /^IDR$/i.test(s)) return DEFAULT_CURRENCY;
  return s;
};

const buildSettingOptions = (rows, category, fallbackDefault, currentValue = '', formatter = (v) => v) => {
  const seen = new Set();
  const options = [];

  const pushUnique = (rawVal) => {
    if (rawVal === null || rawVal === undefined || String(rawVal).trim() === '') return;
    const val = String(formatter(rawVal) ?? '').trim();
    if (!val) return;
    const key = val.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      options.push(val);
    }
  };

  (Array.isArray(rows) ? rows : [])
    .filter((item) => {
      if (item?.category !== category) return false;
      if (item?.is_active === undefined || item?.is_active === null) return true;
      return item.is_active === true || item.is_active === 1 || item.is_active === '1';
    })
    .forEach((item) => pushUnique(item?.name));

  pushUnique(fallbackDefault);
  pushUnique(currentValue);

  return options;
};

const generateNextQuotationNo = (existingQuotes = [], dateValue = '') => {
  const dateMatch = String(dateValue || '').match(/^(\d{4})-(\d{2})/);
  const now = new Date();
  const yy = dateMatch ? dateMatch[1].slice(-2) : String(now.getFullYear()).slice(-2);
  const mm = dateMatch ? dateMatch[2] : String(now.getMonth() + 1).padStart(2, '0');
  const prefix = `AQ-${yy}${mm}`;
  const pattern = new RegExp(`^${prefix}(\\d{4})$`, 'i');

  let maxSeq = 0;
  (existingQuotes || []).forEach((q) => {
    const rawNo = String(
      q?.quotation_number || q?.quote_number || q?.reff_no || q?.reference_no || ''
    ).trim();
    const match = rawNo.match(pattern);
    if (match) {
      const seq = parseInt(match[1], 10);
      if (!Number.isNaN(seq) && seq > maxSeq) maxSeq = seq;
    }
  });

  return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
};

const createEmptyFormData = (existingQuotes = [], targetDate = getTodayStr()) => ({
  quotation_number: generateNextQuotationNo(existingQuotes, targetDate),
  date: targetDate,
  valid_until: addDaysStr(14),
  revision: '0',
  customer_name: '',
  customer_address: '',
  customer_phone: '',
  customer_email: '',
  attention_person: '',
  subject: 'FABRICATION',
  model_unit: 'SY215H',
  admin_sales: 'Diah Ayu Komala',
  currency: DEFAULT_CURRENCY,
  place_of_delivery: DEFAULT_PLACE_OF_DELIVERY,
  terms_of_payment: DEFAULT_TERMS_OF_PAYMENT,
  terms_of_delivery: DEFAULT_TERMS_OF_DELIVERY,
  terms_of_warranty: DEFAULT_TERMS_OF_WARRANTY,
  items: [],
});

const getQuotationTotals = (q = {}) => {
  const items = Array.isArray(q.items) ? q.items : [];
  const itemsSub = items.reduce(
    (acc, curr) => acc + Number(curr.qty || 0) * Number(curr.unit_price || 0),
    0
  );
  const subTotal = Number(q.sub_total || 0) > 0 ? Number(q.sub_total) : itemsSub;
  const taxPercentage =
    q.tax_percentage !== undefined && q.tax_percentage !== null && q.tax_percentage !== ''
      ? Number(q.tax_percentage)
      : 11;
  const taxAmount =
    q.tax_amount !== undefined &&
    q.tax_amount !== null &&
    (Number(q.tax_amount) > 0 || taxPercentage === 0)
      ? Number(q.tax_amount)
      : subTotal * (taxPercentage / 100);
  const grandTotal =
    Number(q.grand_total || 0) > 0 ? Number(q.grand_total) : subTotal + taxAmount;

  return { subTotal, taxPercentage, taxAmount, grandTotal };
};

const calcQuotationGrandTotal = (q) => getQuotationTotals(q).grandTotal;

const normalizeQuotationRecord = (q = {}) => {
  const cleanDate = extractCleanDate(q) || getTodayStr();
  const rawItems = Array.isArray(q.items) ? q.items : [];
  const items = rawItems.map((it, idx) => {
    const qty = Number(it.qty ?? 1);
    const unitPrice = Number(it.unit_price ?? it.price ?? 0);
    return {
      ...it,
      id: it.id ?? `${idx}`,
      part_number: it.part_number ?? it.code ?? '-',
      description: it.description ?? it.name ?? '-',
      qty,
      unit: it.unit ?? 'SET',
      unit_price: unitPrice,
      amount: Number(it.amount ?? qty * unitPrice),
    };
  });

  const totals = getQuotationTotals({ ...q, items });

  return {
    ...q,
    id: q.id ?? null,
    quotation_number: q.quotation_number ?? '-',
    date: cleanDate,
    valid_until: q.valid_until ? extractCleanDate({ date: q.valid_until }) : '',
    revision: String(q.revision ?? '0'),
    customer_name: q.customer_name ?? '-',
    customer_address: q.customer_address ?? '-',
    customer_phone: q.customer_phone ?? q.phone ?? '',
    customer_email: q.customer_email ?? q.email ?? '',
    attention_person: q.attention_person ?? '-',
    subject: q.subject ?? 'FABRICATION',
    model_unit: q.model_unit ?? 'SY215H',
    admin_sales: q.admin_sales ?? 'Diah Ayu Komala',
    currency: formatCurrencyLabel(q.currency),
    place_of_delivery: q.place_of_delivery || DEFAULT_PLACE_OF_DELIVERY,
    terms_of_payment: q.terms_of_payment || DEFAULT_TERMS_OF_PAYMENT,
    terms_of_delivery: q.terms_of_delivery || DEFAULT_TERMS_OF_DELIVERY,
    terms_of_warranty: q.terms_of_warranty || DEFAULT_TERMS_OF_WARRANTY,
    status: q.status ?? 'Pending',
    tax_percentage: totals.taxPercentage,
    sub_total: totals.subTotal,
    tax_amount: totals.taxAmount,
    grand_total: totals.grandTotal,
    items,
  };
};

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

const QUOTATION_PRINT_STYLE = `
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; }
  body {
    font-family: Calibri, Arial, Helvetica, sans-serif;
    font-size: 11px;
    line-height: 1.3;
    color: #000;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .page { padding: 10mm 12mm; }
  .kop { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 8px; }
  .kop-left { flex: 1; }
  .brand-row { display: flex; align-items: center; margin-bottom: 3px; }
  .brand-logo { height: 48px; width: auto; object-fit: contain; display: block; }
  .brand-meta { font-size: 10.5px; line-height: 1.35; }
  .kop-right { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
  .cert-row { display: flex; align-items: center; gap: 8px; }
  .cert-logo { height: 34px; width: auto; object-fit: contain; }

  .title-bar {
    border-top: 2px solid #000;
    border-bottom: 2px solid #000;
    text-align: center;
    font-family: Georgia, 'Times New Roman', serif;
    font-size: 20px;
    font-weight: 700;
    letter-spacing: 5px;
    padding: 3px 0;
    margin-bottom: 10px;
  }

  .meta-grid { display: flex; justify-content: space-between; gap: 20px; margin-bottom: 12px; }
  .cust-box { width: 58%; border: 1.5px solid #000; border-collapse: collapse; font-size: 11px; }
  .cust-box td { padding: 2px 6px; vertical-align: top; }
  .cust-label { width: 62px; font-weight: 700; border-right: 1px solid #000; white-space: nowrap; }
  .cust-up td { border-top: 1px solid #000; }

  .right-meta { width: 39%; display: flex; flex-direction: column; gap: 10px; }
  .ref-box, .model-box { width: 100%; border: 1.5px solid #000; border-collapse: collapse; font-size: 11px; }
  .ref-box td, .model-box td { padding: 2px 6px; vertical-align: middle; }
  .ref-label { width: 45%; font-weight: 700; text-align: right; border-right: 1px solid #000; white-space: nowrap; }
  .ref-admin td { border-top: 1px solid #000; }

  .terms-table { width: 83%; border: 1.5px solid #000; border-collapse: collapse; font-size: 10.5px; margin-bottom: 10px; }
  .terms-table th {
    background: #d9e1f2;
    border-bottom: 1px solid #000;
    padding: 3px 6px;
    text-align: center;
    font-weight: 700;
    letter-spacing: 0.3px;
  }
  .terms-table td { padding: 2px 6px; vertical-align: top; }
  .terms-label { width: 28%; font-weight: 700; border-right: 1px solid #000; white-space: nowrap; }

  .intro { font-style: italic; font-size: 11px; margin-bottom: 8px; }
  .intro div { margin-bottom: 2px; }
  .subject { font-weight: 700; font-style: italic; margin-left: 34px; margin-top: 5px; }

  .items-table { width: 100%; border: 1.5px solid #000; border-collapse: collapse; font-size: 10.5px; }
  .items-table th {
    background: #d9e1f2;
    border: 1px solid #000;
    padding: 4px 6px;
    text-align: center;
    font-weight: 700;
  }
  .items-table td { border: 1px solid #000; padding: 4px 6px; vertical-align: top; }
  .items-table .grand-row td { background: #d9e1f2; font-weight: 700; font-size: 11px; }

  .center { text-align: center; }
  .right { text-align: right; white-space: nowrap; }
  .bold { font-weight: 700; }
  .nowrap { white-space: nowrap; }

  .notes { margin-top: 8px; font-size: 9.5px; line-height: 1.45; }
  .sign-wrap { display: flex; justify-content: space-between; margin-top: 34px; font-size: 11px; page-break-inside: avoid; }
  .sign-box { width: 38%; text-align: center; }
  .sign-space { height: 58px; }
  .sign-name { font-weight: 700; text-decoration: underline; }
`;

function buildQuotationHtml(qData = {}, logoUrl = '') {
  const quoteNo = qData.quotation_number || '-';
  const itemsList = Array.isArray(qData.items) ? qData.items : [];
  const { subTotal: printSubTotal, taxPercentage: printTaxLabel, taxAmount: printTaxAmount, grandTotal: printGrandTotal } =
    getQuotationTotals(qData);

  const rows = itemsList.length
    ? itemsList.map((it, i) => {
        const qty = Number(it.qty || 0);
        const unitPrice = Number(it.unit_price || 0);
        const amount = qty * unitPrice;
        const qtyText = `${qty}${it.unit ? ` ${escapeHtml(it.unit)}` : ''}`;
        return `
          <tr>
            <td class="center">${i + 1}</td>
            <td class="center">${escapeHtml(it.part_number || '-')}</td>
            <td>${escapeHtml(it.description || '-')}</td>
            <td class="center nowrap">${qtyText}</td>
            <td class="right">${unitPrice.toLocaleString('id-ID')}</td>
            <td class="right">${amount.toLocaleString('id-ID')}</td>
          </tr>
        `;
      }).join('')
    : `<tr><td colspan="6" class="center">&nbsp;</td></tr>`;

  const customerName = qData.customer_name || '-';
  const customerPhone = qData.customer_phone || qData.phone || '';
  const customerEmail = qData.customer_email || qData.email || '';
  const adminSales = qData.admin_sales || 'Diah Ayu Komala';
  const taxFootnote = printTaxLabel > 0
    ? `* Harga di atas sudah termasuk PPN ${printTaxLabel}%.`
    : `* Harga di atas belum termasuk PPN (Non-PPN).`;

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Quotation - ${escapeHtml(quoteNo)}</title>
  <style>${QUOTATION_PRINT_STYLE}</style>
</head>
<body>
<div class="page">
  <div class="kop">
    <div class="kop-left">
      <div class="brand-row">
        <img class="brand-logo logo" src="${escapeHtml(logoUrl)}" alt="PT. ALDIGENS PUTERA PERSADA" onerror="this.style.display='none'" />
      </div>
      <div class="brand-meta">
        <div>Ruko Bekasi Mas Blok C No. 25 , Jl. Jend. A. Yani, Margajaya, Bekasi Selatan</div>
        <div>Phone : (021) 89459445</div>
        <div>E-mail : aldigensppersada@gmail.com / sales@pickthall-indonesia.com</div>
      </div>
    </div>
    <div class="kop-right">
      <div class="cert-row">
        <img class="cert-logo" src="/images/logo-iso9001.png" alt="ISO 9001" onerror="this.style.display='none'" />
        <img class="cert-logo" src="/images/logo-bnsp.png" alt="BNSP" onerror="this.style.display='none'" />
      </div>
      <img class="cert-logo" src="/images/logo-k3.png" alt="K3" onerror="this.style.display='none'" />
    </div>
  </div>

  <div class="title-bar">QUOTATION</div>

  <div class="meta-grid">
    <table class="cust-box">
      <tbody>
        <tr>
          <td class="cust-label">To</td>
          <td class="bold">${escapeHtml(customerName)}</td>
        </tr>
        <tr>
          <td class="cust-label" style="height:38px;">Add</td>
          <td>${escapeHtml(qData.customer_address || '')}</td>
        </tr>
        <tr>
          <td class="cust-label">Tlp</td>
          <td>${escapeHtml(customerPhone)}</td>
        </tr>
        <tr>
          <td class="cust-label">E-mail</td>
          <td>${escapeHtml(customerEmail)}</td>
        </tr>
        <tr class="cust-up">
          <td class="cust-label">Up</td>
          <td class="bold">${escapeHtml(qData.attention_person || '')}</td>
        </tr>
      </tbody>
    </table>

    <div class="right-meta">
      <table class="ref-box">
        <tbody>
          <tr>
            <td class="ref-label">Date</td>
            <td>${escapeHtml(formatQuoteDate(qData.date))}</td>
          </tr>
          <tr>
            <td class="ref-label">Reff</td>
            <td>${escapeHtml(quoteNo)}</td>
          </tr>
          <tr>
            <td class="ref-label">Revision</td>
            <td>${escapeHtml(qData.revision ?? '0')}</td>
          </tr>
          <tr class="ref-admin">
            <td class="ref-label">Admin Sales</td>
            <td>${escapeHtml(adminSales)}</td>
          </tr>
        </tbody>
      </table>

      <table class="model-box">
        <tbody>
          <tr>
            <td class="ref-label">Model Unit</td>
            <td>${escapeHtml(qData.model_unit || '')}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>

  <table class="terms-table">
    <thead>
      <tr>
        <th colspan="2">GENERAL SALES TERMS &amp; CONDITION</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td class="terms-label">CURRENCY</td>
        <td>${escapeHtml(formatCurrencyLabel(qData.currency))}</td>
      </tr>
      <tr>
        <td class="terms-label">PLACE OF DELIVERY</td>
        <td class="bold">${escapeHtml(qData.place_of_delivery || DEFAULT_PLACE_OF_DELIVERY)}</td>
      </tr>
      <tr>
        <td class="terms-label">TERMS OF PAYMENT</td>
        <td>${escapeHtml(qData.terms_of_payment || DEFAULT_TERMS_OF_PAYMENT)}</td>
      </tr>
      <tr>
        <td class="terms-label">TERMS OF DELIVERY</td>
        <td>${escapeHtml(qData.terms_of_delivery || DEFAULT_TERMS_OF_DELIVERY)}</td>
      </tr>
    </tbody>
  </table>

  <div class="intro">
    <div>Thank you for your enquiry</div>
    <div>We are pleased submit our quotation as under mentioned</div>
    <div class="subject">Subject : ${escapeHtml(qData.subject || '')}</div>
  </div>

  <table class="items-table">
    <thead>
      <tr>
        <th style="width:6%;">NO.</th>
        <th style="width:16%;">PART<br/>NUMBER</th>
        <th style="width:37%;">DESCRIPTION</th>
        <th style="width:9%;">QTY</th>
        <th style="width:16%;">UNIT PRICE</th>
        <th style="width:16%;">AMOUNT</th>
      </tr>
    </thead>
    <tbody>
      ${rows}
      <tr>
        <td colspan="5" class="right bold">SUB TOTAL</td>
        <td class="right bold">${printSubTotal.toLocaleString('id-ID')}</td>
      </tr>
      ${printTaxLabel > 0 || printTaxAmount > 0 ? `
      <tr>
        <td colspan="5" class="right bold">PPN ${printTaxLabel}%</td>
        <td class="right bold">${printTaxAmount.toLocaleString('id-ID')}</td>
      </tr>` : ''}
      <tr class="grand-row">
        <td colspan="5" class="right">GRAND TOTAL</td>
        <td class="right">IDR ${printGrandTotal.toLocaleString('id-ID')}</td>
      </tr>
    </tbody>
  </table>

  <div class="notes">
    <div><em>${taxFootnote}</em></div>
    <div><em>* Terms of Warranty : ${escapeHtml(qData.terms_of_warranty || DEFAULT_TERMS_OF_WARRANTY)}${qData.valid_until ? ` | Valid Until : ${escapeHtml(formatQuoteDate(qData.valid_until))}` : ''}</em></div>
    <div><em>* Pembayaran ditransfer ke rekening PT. Aldigens Putera Persada.</em></div>
  </div>

  <div class="sign-wrap">
    <div class="sign-box">
      <div>Customer Approval,</div>
      <div class="sign-space"></div>
      <div class="sign-name">${escapeHtml(customerName)}</div>
      ${qData.attention_person && qData.attention_person !== '-' ? `<div>Up: ${escapeHtml(qData.attention_person)}</div>` : ''}
    </div>
    <div class="sign-box">
      <div>Best Regards,</div>
      <div class="sign-space"></div>
      <div class="sign-name">${escapeHtml(adminSales)}</div>
      <div>PT. ALDIGENS PUTERA PERSADA</div>
    </div>
  </div>
</div>
</body>
</html>`;
}

function exportQuotationExcelFile({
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
    { wch: 18 },
    { wch: 12 },
    { wch: 12 },
    { wch: 12 },
    { wch: 24 },
  ];
  XLSX.utils.book_append_sheet(wb, wsRecap, recapSheetName);

  const detailRows = monthRecords
    .flatMap((rec) =>
      (rec.items || []).map((q) => {
        const totals = getQuotationTotals(q);
        return {
          'Periode Bulan': rec.label,
          Tanggal: extractCleanDate(q) || '-',
          'No. Reff': q.quotation_number || '-',
          Revision: q.revision ?? '0',
          Customer: q.customer_name || '-',
          'Up (PIC)': q.attention_person || '-',
          Subject: q.subject || '-',
          'Model Unit': q.model_unit || '-',
          'Admin Sales': q.admin_sales || '-',
          Status: q.status || 'Pending',
          'Sub Total (Rp)': Math.round(totals.subTotal),
          'PPN (%)': totals.taxPercentage,
          'PPN (Rp)': Math.round(totals.taxAmount),
          'Grand Total (Rp)': Math.round(totals.grandTotal),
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
      { wch: 16 },
      { wch: 10 },
      { wch: 28 },
      { wch: 18 },
      { wch: 22 },
      { wch: 14 },
      { wch: 20 },
      { wch: 12 },
      { wch: 20 },
      { wch: 10 },
      { wch: 18 },
      { wch: 22 },
    ]
    : [{ wch: 48 }];
  XLSX.utils.book_append_sheet(wb, wsDetail, detailSheetName);

  const customerMap = new Map();
  monthRecords.forEach((rec) => {
    (rec.items || []).forEach((q) => {
      const name = String(q.customer_name || 'Tanpa Nama Customer').trim();
      const key = name.toLowerCase();
      const prev = customerMap.get(key) || {
        customerName: name,
        totalQuote: 0,
        dealCount: 0,
        pendingCount: 0,
        notDealCount: 0,
        lastDate: '',
        totalAmount: 0,
      };
      const qDate = extractCleanDate(q);
      prev.totalQuote += 1;
      if (q.status === 'Deal') prev.dealCount += 1;
      else if (q.status === 'Not Deal') prev.notDealCount += 1;
      else prev.pendingCount += 1;
      prev.totalAmount += calcQuotationGrandTotal(q);
      if (qDate >= prev.lastDate) prev.lastDate = qDate;
      customerMap.set(key, prev);
    });
  });

  const customerRows = Array.from(customerMap.values())
    .sort((a, b) => b.totalAmount - a.totalAmount)
    .map((c, idx) => ({
      No: idx + 1,
      'Nama Customer': c.customerName,
      'Total Penawaran': c.totalQuote,
      Deal: c.dealCount,
      Pending: c.pendingCount,
      'Not Deal': c.notDealCount,
      'Tanggal Terakhir': c.lastDate || '-',
      'Total Nilai (Rp)': Math.round(c.totalAmount),
    }));

  const wsCustomer = XLSX.utils.json_to_sheet(
    customerRows.length > 0 ? customerRows : [{ Info: emptyText }]
  );
  wsCustomer['!cols'] = customerRows.length > 0
    ? [
      { wch: 6 },
      { wch: 30 },
      { wch: 16 },
      { wch: 10 },
      { wch: 10 },
      { wch: 10 },
      { wch: 16 },
      { wch: 22 },
    ]
    : [{ wch: 48 }];
  XLSX.utils.book_append_sheet(wb, wsCustomer, customerSheetName);

  XLSX.writeFile(wb, fileName);
}

export default function Quotation() {
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  // Data transaksi wajib bersumber dari API server agar sinkron di semua perangkat LAN
  const [quotations, setQuotations] = useState([]);
  const [loadError, setLoadError] = useState('');
  const [masterProducts, setMasterProducts] = useState(() => readCache(['aldigens_products_cache']));
  const [masterCustomers, setMasterCustomers] = useState(() => readCache(['aldigens_master_customers', 'customers']));
  const [customerParts, setCustomerParts] = useState(() => readCache(['aldigens_customer_parts', 'customer_part_numbers']));
  const [masterSettings, setMasterSettings] = useState(() => readCache([MASTER_SETTINGS_CACHE_KEY]));

  const [isCreating, setIsCreating] = useState(false);
  const [selectedQuotation, setSelectedQuotation] = useState(null);
  const [saving, setSaving] = useState(false);
  const [loadingQuotations, setLoadingQuotations] = useState(false);
  const [processingId, setProcessingId] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [loadingProducts, setLoadingProducts] = useState(false);

  // Search, Tab & Filter Bulan
  const [searchTerm, setSearchTerm] = useState('');
  const [activeTab, setActiveTab] = useState('list');
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [selectedHistoryYear, setSelectedHistoryYear] = useState(currentYear);
  const [expandedHistoryMonthKey, setExpandedHistoryMonthKey] = useState(null);

  // State PPN
  const [taxPercentage, setTaxPercentage] = useState(11);

  const isQuoteNoEditedRef = useRef(false);
  const [formData, setFormData] = useState(() => createEmptyFormData([]));

  const settingOptions = useMemo(() => ({
    currencies: buildSettingOptions(masterSettings, 'currencies', DEFAULT_CURRENCY, formData.currency, formatCurrencyLabel),
    places_of_delivery: buildSettingOptions(masterSettings, 'places_of_delivery', DEFAULT_PLACE_OF_DELIVERY, formData.place_of_delivery),
    warranty_terms: buildSettingOptions(masterSettings, 'warranty_terms', DEFAULT_TERMS_OF_WARRANTY, formData.terms_of_warranty),
    terms: buildSettingOptions(masterSettings, 'terms', DEFAULT_TERMS_OF_PAYMENT, formData.terms_of_payment),
    delivery_terms: buildSettingOptions(masterSettings, 'delivery_terms', DEFAULT_TERMS_OF_DELIVERY, formData.terms_of_delivery),
  }), [
    masterSettings,
    formData.currency,
    formData.place_of_delivery,
    formData.terms_of_warranty,
    formData.terms_of_payment,
    formData.terms_of_delivery,
  ]);

  const fetchMasterSettings = useCallback(async () => {
    try {
      const res = await getMasterSettings({ active_only: true });
      const rows = res.data?.data ?? res.data ?? [];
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
    }
  }, []);

  // Sinkronisasi nomor otomatis jika data server selesai dimuat saat form terbuka & nomor belum diubah manual
  useEffect(() => {
    if (!isCreating || isQuoteNoEditedRef.current) return;
    setFormData((prev) => {
      const nextNo = generateNextQuotationNo(quotations, prev.date);
      if (prev.quotation_number === nextNo) return prev;
      return { ...prev, quotation_number: nextNo };
    });
  }, [quotations, isCreating]);

  const fetchQuotations = useCallback(async (silent = false) => {
    if (!silent) setLoadingQuotations(true);
    setLoadError('');
    try {
      const res = await api.get('/quotations', { timeout: 15000 });
      const rawData = res.data?.data?.data ?? res.data?.data ?? res.data;
      if (!Array.isArray(rawData)) {
        throw new Error('Format respons /quotations tidak berupa array.');
      }

      const normalized = sortQuotationsLatest(rawData.map(normalizeQuotationRecord));
      setQuotations(normalized);
      localStorage.setItem(QUOTATION_STORAGE_KEY, JSON.stringify(normalized));

      setSelectedQuotation((prev) => {
        if (!prev) return null;
        return normalized.find((q) => (q.id && prev.id && q.id === prev.id) || q.quotation_number === prev.quotation_number) || null;
      });
    } catch (err) {
      const status = err.response?.status;
      const msg = err.response?.data?.message || err.message;
      const fullMsg = `Gagal memuat Quotation${status ? ` [HTTP ${status}]` : ''}: ${msg}`;
      console.error(fullMsg, err.response?.data || err);
      setLoadError(fullMsg);
      if (!silent) {
        swalError('Gagal Memuat Quotation', `${status ? `[HTTP ${status}] ` : ''}${msg}`);
      }
      setQuotations([]);
    } finally {
      setLoadingQuotations(false);
    }
  }, []);

  const availableMonthOptions = useMemo(() => {
    const set = new Set();
    quotations.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) set.add(ym.key);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [quotations]);

  const filteredQuotations = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return quotations.filter((item) => {
      if (monthFilter !== 'ALL') {
        const ym = extractYearMonth(extractCleanDate(item));
        if (ym?.key !== monthFilter) return false;
      }
      if (!q) return true;
      return (
        String(item.quotation_number || '').toLowerCase().includes(q) ||
        String(item.customer_name || '').toLowerCase().includes(q) ||
        String(item.subject || '').toLowerCase().includes(q) ||
        String(item.model_unit || '').toLowerCase().includes(q) ||
        String(item.attention_person || '').toLowerCase().includes(q)
      );
    });
  }, [quotations, searchTerm, monthFilter]);

  const pagination = usePagination(filteredQuotations, 10);

  // Rekap History Per Bulan (Januari s/d Bulan Berjalan)
  const availableYears = useMemo(() => {
    const years = new Set([currentYear]);
    quotations.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) years.add(ym.year);
    });
    return Array.from(years).sort((a, b) => b - a);
  }, [quotations, currentYear]);

  const monthlyHistoryRecords = useMemo(() => {
    const maxMonth = selectedHistoryYear === currentYear ? currentMonth : 12;
    const grouped = new Map();

    quotations.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (!ym || ym.year !== selectedHistoryYear) return;
      if (!grouped.has(ym.key)) grouped.set(ym.key, []);
      grouped.get(ym.key).push(item);
    });

    const records = [];
    for (let m = maxMonth; m >= 1; m -= 1) {
      const key = `${selectedHistoryYear}-${String(m).padStart(2, '0')}`;
      const list = grouped.get(key) || [];
      const dealCount = list.filter((q) => q.status === 'Deal').length;
      const notDealCount = list.filter((q) => q.status === 'Not Deal').length;
      const pendingCount = list.length - dealCount - notDealCount;
      const totalAmount = list.reduce((sum, q) => sum + calcQuotationGrandTotal(q), 0);

      records.push({
        key,
        month: m,
        year: selectedHistoryYear,
        label: `${MONTHS_ID[m - 1]} ${selectedHistoryYear}`,
        isPastMonth: selectedHistoryYear < currentYear || m < currentMonth,
        items: list,
        totalQuote: list.length,
        dealCount,
        pendingCount,
        notDealCount,
        totalAmount,
      });
    }
    return records;
  }, [quotations, selectedHistoryYear, currentYear, currentMonth]);

  // KPI Metrics
  const totalQuoteValue = quotations.reduce((sum, q) => sum + calcQuotationGrandTotal(q), 0);
  const totalDealCount = quotations.filter((q) => q.status === 'Deal').length;
  const pendingQuotes = quotations.filter((q) => q.status !== 'Deal' && q.status !== 'Not Deal');
  const totalPendingValue = pendingQuotes.reduce((sum, q) => sum + calcQuotationGrandTotal(q), 0);

  // Kalkulasi Real-time Form
  const subTotal = formData.items.reduce((acc, curr) => acc + (Number(curr.qty || 1) * Number(curr.unit_price || 0)), 0);
  const taxAmount = subTotal * (taxPercentage / 100);
  const grandTotal = subTotal + taxAmount;

  useEffect(() => {
    let active = true;
    fetchQuotations(false);
    fetchMasterSettings();

    const syncMasterData = async () => {
      try {
        const res = await getCustomers();
        let dataCust = res.data?.data ?? res.data ?? [];
        if (!Array.isArray(dataCust)) dataCust = Object.values(dataCust);
        if (active && dataCust.length > 0) {
          setMasterCustomers(dataCust);
          localStorage.setItem('aldigens_master_customers', JSON.stringify(dataCust));
        }
      } catch {
        // gunakan cache yang sudah dimuat di state
      }

      try {
        const res = await getCustomerPartNumbers({ limit: 5000, per_page: 5000, all: true });
        let parts = res.data?.data ?? res.data ?? [];
        if (!Array.isArray(parts)) parts = Object.values(parts);
        if (active && parts.length > 0) {
          setCustomerParts(parts);
          localStorage.setItem('aldigens_customer_parts', JSON.stringify(parts));
        }
      } catch {
        // gunakan cache yang sudah dimuat di state
      }

      if (readCache(['aldigens_products_cache']).length === 0 && active) setLoadingProducts(true);
      try {
        const res = await getProducts('');
        const dataProducts = res.data?.data ?? res.data ?? [];
        if (active && Array.isArray(dataProducts) && dataProducts.length > 0) {
          setMasterProducts(dataProducts);
          try {
            localStorage.setItem('aldigens_products_cache', JSON.stringify(dataProducts));
          } catch {
            // abaikan kuota penuh
          }
        }
      } catch {
        // gunakan cache yang sudah dimuat di state
      } finally {
        if (active) setLoadingProducts(false);
      }
    };

    syncMasterData();
    return () => {
      active = false;
    };
  }, [fetchQuotations, fetchMasterSettings]);

  const handleDateChange = (newDate) => {
    setFormData((prev) => ({
      ...prev,
      date: newDate,
      quotation_number: isQuoteNoEditedRef.current
        ? prev.quotation_number
        : generateNextQuotationNo(quotations, newDate),
    }));
  };

  const handleCustomerChange = (customerName) => {
    const selectedCust = masterCustomers.find((c) => (c.customer_name || c.name) === customerName);

    setFormData((prev) => ({
      ...prev,
      customer_name: customerName,
      customer_address: selectedCust?.customer_address || selectedCust?.address || '',
      customer_phone: selectedCust?.customer_phone || selectedCust?.phone || selectedCust?.telp || selectedCust?.telephone || '',
      customer_email: selectedCust?.customer_email || selectedCust?.email || '',
      attention_person: selectedCust?.attention_person || selectedCust?.pic || selectedCust?.contact_person || '',
      items: [],
    }));
  };

  const getFilteredProductsForCustomer = () => {
    if (!formData.customer_name) return [];

    let filteredParts = customerParts.filter((cp) => {
      const cpName = cp.customer_name || (cp.customer && cp.customer.customer_name) || cp.customer || '';
      return String(cpName).toLowerCase() === String(formData.customer_name).toLowerCase();
    });

    if (filteredParts.length === 0) {
      const selectedCust = masterCustomers.find((c) => (c.customer_name || c.name) === formData.customer_name);
      if (selectedCust) {
        filteredParts = selectedCust.part_numbers || selectedCust.customer_part_numbers || selectedCust.items || [];
      }
    }

    const sourceList = filteredParts.length > 0 ? filteredParts : masterProducts;

    return sourceList.map((p) => ({
      ...p,
      _part_number: p.part_number || p.part_no || p.product_code || p.code || p.item_code || '',
      _description: p.item_description || p.description || p.part_name || p.name || '',
      _price: p.harga_jual || p.price || p.unit_price || p.selling_price || 0,
      _unit: p.unit || 'SET',
    }));
  };

  const handleItemChange = (index, field, value) => {
    const items = [...formData.items];
    items[index] = { ...items[index], [field]: value };

    if (field === 'part_number') {
      const availableList = getFilteredProductsForCustomer();
      const matched = availableList.find(
        (p) => String(p._part_number).toLowerCase() === String(value).toLowerCase()
      );

      if (matched) {
        items[index].part_number = matched._part_number || value;
        items[index].description = matched._description;
        items[index].unit = matched._unit;
        items[index].unit_price = matched._price;
      }
    }

    setFormData((prev) => ({ ...prev, items }));
  };

  const handleAddItem = () => {
    if (!formData.customer_name) {
      swalError('Peringatan', 'Silakan pilih Customer terlebih dahulu sebelum menambah barang.');
      return;
    }
    setFormData((prev) => ({
      ...prev,
      items: [...prev.items, { part_number: '', description: '', qty: 1, unit: 'SET', unit_price: 0 }],
    }));
  };

  const handleRemoveItem = (index) => {
    setFormData((prev) => ({ ...prev, items: prev.items.filter((_, i) => i !== index) }));
  };

  const resetForm = (quoteList = quotations) => {
    isQuoteNoEditedRef.current = false;
    setFormData(createEmptyFormData(quoteList));
    setTaxPercentage(11);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (formData.items.length === 0) {
      swalError('Error', 'Minimal ada 1 barang/jasa yang ditawarkan.');
      return;
    }
    setSaving(true);

    const itemsPayload = formData.items.map((it) => {
      const qty = Number(it.qty || 1);
      const unitPrice = Number(it.unit_price || 0);
      return {
        part_number: it.part_number || '-',
        description: it.description || '-',
        qty,
        unit: it.unit || 'SET',
        unit_price: unitPrice,
        amount: qty * unitPrice,
      };
    });

    const apiPayload = {
      ...formData,
      revision: String(formData.revision ?? '0'),
      currency: /^IDR\b/i.test(String(formData.currency || '').trim()) ? 'IDR' : (formData.currency || 'IDR'),
      place_of_delivery: formData.place_of_delivery || DEFAULT_PLACE_OF_DELIVERY,
      terms_of_payment: formData.terms_of_payment || DEFAULT_TERMS_OF_PAYMENT,
      terms_of_delivery: formData.terms_of_delivery || DEFAULT_TERMS_OF_DELIVERY,
      terms_of_warranty: formData.terms_of_warranty || DEFAULT_TERMS_OF_WARRANTY,
      status: 'Pending',
      tax_percentage: taxPercentage,
      sub_total: subTotal,
      tax_amount: taxAmount,
      grand_total: grandTotal,
      items: itemsPayload,
    };

    try {
      const res = await api.post('/quotations', apiPayload, { timeout: 15000 });
      const rawCreated = res.data?.data ?? res.data;
      const savedObj = rawCreated && typeof rawCreated === 'object' && !Array.isArray(rawCreated) ? rawCreated : {};

      const normSaved = normalizeQuotationRecord({
        ...apiPayload,
        ...savedObj,
        currency: formatCurrencyLabel(savedObj.currency || formData.currency),
        items: Array.isArray(savedObj.items) && savedObj.items.length > 0 ? savedObj.items : itemsPayload,
      });

      const updatedList = sortQuotationsLatest([
        normSaved,
        ...quotations.filter((q) => q.quotation_number !== normSaved.quotation_number),
      ]);
      setQuotations(updatedList);
      localStorage.setItem(QUOTATION_STORAGE_KEY, JSON.stringify(updatedList));

      setSuccessMsg('Quotation berhasil disimpan ke database!');
      swalToast('Quotation berhasil disimpan', 'success');
      setIsCreating(false);
      resetForm(updatedList);
      await fetchQuotations(true);
      setTimeout(() => setSuccessMsg(''), 3000);
    } catch (error) {
      console.error('GAGAL SIMPAN QUOTATION:', error.response?.data || error.message);
      const serverMsg =
        error.response?.data?.message ||
        (error.response?.data?.errors ? Object.values(error.response.data.errors).flat().join(', ') : null) ||
        error.message;
      swalError('Gagal Menyimpan ke Server', `Server menolak data Quotation: ${serverMsg}`);
    } finally {
      setSaving(false);
    }
  };

  const generateNextSoNumber = (existingSOs) => {
    const d = new Date();
    const yy = String(d.getFullYear()).slice(-2);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const prefix = `${yy}${mm}`;

    const maxSeq = (existingSOs || []).reduce((max, so) => {
      const raw = String(so.soNo || so.so_number || '').replace(/^SO-/i, '').replace(/-/g, '');
      if (!raw.startsWith(prefix)) return max;
      const seq = parseInt(raw.slice(4), 10);
      return !Number.isNaN(seq) && seq > max ? seq : max;
    }, 0);

    return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
  };

  const handleActionStatus = async (q, newStatus, e) => {
    e?.stopPropagation?.();
    if (!isValidDbId(q.id)) {
      swalError('Data Belum Tersinkron', 'ID Quotation tidak valid di database. Silakan refresh halaman terlebih dahulu.');
      return;
    }

    const uniqueKey = q.id || q.quotation_number;
    setProcessingId(uniqueKey);

    try {
      await api.put(`/quotations/${q.id}`, { status: newStatus }, { timeout: 15000 });

      if (newStatus === 'Deal') {
        const soRes = await api.get('/sales-orders', { timeout: 15000 });
        const rawSO = soRes.data?.data?.data ?? soRes.data?.data ?? soRes.data;
        const existingSOs = Array.isArray(rawSO) ? rawSO : [];

        const newSoNumber = generateNextSoNumber(existingSOs);
        const todayStr = getTodayStr();
        const totals = getQuotationTotals(q);
        const hasTax = totals.taxAmount > 0;
        const taxCodeDefault = hasTax ? 'T' : '';

        const soPayload = {
          quotation_id: Number(q.id),
          so_number: newSoNumber,
          client_po_number: '-',
          so_date: todayStr,
          est_delivery_date: todayStr,
          customer_name: q.customer_name || 'Pelanggan',
          customer_address: q.customer_address || '-',
          terms: 'CASH',
          delivery_by: 'Kurir Perusahaan',
          salesman: q.admin_sales || 'Diah Ayu Komala',
          subject: q.subject || `Dari Quotation ${q.quotation_number}`,
          model_unit: q.model_unit || 'SY215H',
          status: 'Disetujui',
          sub_total: totals.subTotal,
          tax_percentage: hasTax ? totals.taxPercentage : 0,
          tax_amount: totals.taxAmount,
          grand_total: totals.grandTotal,
          items: (q.items || []).map((it) => ({
            part_number: it.part_number || '-',
            description: it.description || '-',
            qty: Number(it.qty || 1),
            unit: it.unit || 'SET',
            unit_price: Number(it.unit_price || 0),
            disc: 0,
            tax_code: taxCodeDefault,
            amount: Number(it.qty || 1) * Number(it.unit_price || 0),
          })),
        };

        const createdSoRes = await api.post('/sales-orders', soPayload, { timeout: 15000 });
        const createdSO = createdSoRes.data?.data ?? createdSoRes.data;
        if (createdSO && typeof createdSO === 'object' && !Array.isArray(createdSO)) {
          try {
            const localSOs = JSON.parse(localStorage.getItem('aldigens_sales_orders') || '[]');
            const safeSOs = Array.isArray(localSOs) ? localSOs : [];
            localStorage.setItem('aldigens_sales_orders', JSON.stringify([createdSO, ...safeSOs]));
          } catch {
            // abaikan cache
          }
        }

        setSuccessMsg(`Penawaran ${q.quotation_number} berstatus Deal dan berhasil masuk ke Sales Order (${newSoNumber})!`);
        swalToast(`Berhasil dibuatkan Sales Order ${newSoNumber}`, 'success');
      } else {
        setSuccessMsg(`Penawaran ${q.quotation_number} ditandai Not Deal.`);
        swalToast(`Quotation ${q.quotation_number} ditandai Not Deal`, 'info');
      }

      await fetchQuotations(true);
      setTimeout(() => setSuccessMsg(''), 4000);
    } catch (error) {
      console.error('GAGAL PROSES STATUS QUOTATION:', error.response?.data || error.message);
      const serverMsg = error.response?.data?.message || error.message;
      swalError('Gagal Memproses Status', `Pesan dari Server: ${serverMsg}`);
    } finally {
      setProcessingId(null);
    }
  };

  const handleExportYearlyExcel = () => {
    if (exporting) return;
    setExporting(true);
    try {
      const recapRows = monthlyHistoryRecords.map((rec) => ({
        'Periode Bulan': rec.label,
        'Status Periode': rec.isPastMonth ? 'Arsip Bulan Lalu' : 'Bulan Berjalan',
        'Total Penawaran': rec.totalQuote,
        Deal: rec.dealCount,
        Pending: rec.pendingCount,
        'Not Deal': rec.notDealCount,
        'Total Nilai (Rp)': Math.round(rec.totalAmount),
      }));

      recapRows.push({
        'Periode Bulan': `TOTAL ${selectedHistoryYear}`,
        'Status Periode': '-',
        'Total Penawaran': monthlyHistoryRecords.reduce((s, r) => s + r.totalQuote, 0),
        Deal: monthlyHistoryRecords.reduce((s, r) => s + r.dealCount, 0),
        Pending: monthlyHistoryRecords.reduce((s, r) => s + r.pendingCount, 0),
        'Not Deal': monthlyHistoryRecords.reduce((s, r) => s + r.notDealCount, 0),
        'Total Nilai (Rp)': Math.round(monthlyHistoryRecords.reduce((s, r) => s + r.totalAmount, 0)),
      });

      exportQuotationExcelFile({
        fileName: `Rekap_Quotation_${selectedHistoryYear}.xlsx`,
        recapSheetName: `Rekap ${selectedHistoryYear}`,
        detailSheetName: `Rincian Quotation ${selectedHistoryYear}`,
        customerSheetName: `Per Customer ${selectedHistoryYear}`,
        recapRows,
        monthRecords: monthlyHistoryRecords,
        emptyText: `Belum ada data Quotation di tahun ${selectedHistoryYear}.`,
      });

      swalSuccess('Berhasil', `Rekap Excel tahun ${selectedHistoryYear} berhasil diunduh!`);
    } catch (err) {
      console.error('Gagal export Excel Quotation:', err);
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
        'Total Penawaran': rec.totalQuote,
        Deal: rec.dealCount,
        Pending: rec.pendingCount,
        'Not Deal': rec.notDealCount,
        'Total Nilai (Rp)': Math.round(rec.totalAmount),
      }];

      const safeLabel = String(rec.label).replace(/\s+/g, '_');
      exportQuotationExcelFile({
        fileName: `Quotation_${safeLabel}.xlsx`,
        recapSheetName: 'Rekap',
        detailSheetName: 'Rincian Quotation',
        customerSheetName: 'Per Customer',
        recapRows,
        monthRecords: [rec],
        emptyText: `Belum ada data Quotation pada bulan ${rec.label}.`,
      });

      swalSuccess('Berhasil', `Excel ${rec.label} berhasil diunduh!`);
    } catch (err) {
      console.error('Gagal export Excel bulanan Quotation:', err);
      swalError('Gagal Export Excel', err.message || 'Terjadi kesalahan saat membuat file Excel.');
    } finally {
      setExporting(false);
    }
  };

  const formatRupiah = (n) =>
    new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n || 0);

  const statusBadge = (status) => {
    const map = {
      Pending: 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/30',
      Deal: 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
      'Not Deal': 'bg-rose-500/20 text-rose-700 dark:text-rose-300 border-rose-500/30',
    };
    return map[status] || 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-600';
  };

  const printQuotation = (qData) => {
    if (!qData) return;

    const logoUrl = new URL(logoAldigens, window.location.href).href;
    const htmlContent = buildQuotationHtml(qData, logoUrl);

    const oldFrame = document.getElementById('print-quotation-frame');
    if (oldFrame) oldFrame.remove();

    const iframe = document.createElement('iframe');
    iframe.id = 'print-quotation-frame';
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

  const detailTotals = selectedQuotation
    ? getQuotationTotals(selectedQuotation)
    : { subTotal: 0, taxPercentage: 11, taxAmount: 0, grandTotal: 0 };

  return (
    <div className="p-6 bg-white dark:bg-slate-800 rounded-lg shadow space-y-5">
      {!isCreating && !selectedQuotation && (
        <>
          {/* KPI Summary Cards & Search Bar (seragam dengan Purchase Invoice / Purchase Payment) */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Total Nilai Penawaran
                </span>
                <FileSignature className="h-5 w-5 text-teal-500 dark:text-teal-400" />
              </div>
              <div className="mt-2">
                <p className="text-2xl font-bold text-teal-600 dark:text-teal-400">
                  {formatRupiah(totalQuoteValue)}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {quotations.length} surat penawaran ({totalDealCount} Deal)
                </p>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Penawaran Menunggu Keputusan
                </span>
                <Clock className="h-5 w-5 text-amber-400" />
              </div>
              <div className="mt-2">
                <p className="text-2xl font-bold text-amber-500 dark:text-amber-400">
                  {formatRupiah(totalPendingValue)}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {pendingQuotes.length} penawaran berstatus Pending
                </p>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-center">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                Cari No. Reff / Customer / Subject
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
                  placeholder="Ketik No. Reff, Customer, Unit..."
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
                <span>Daftar Quotation</span>
                <span className="ml-1 px-2 py-0.5 text-xs rounded-full bg-black/20">
                  {filteredQuotations.length}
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
                  fetchQuotations(false);
                  fetchMasterSettings();
                }}
                className="p-2 rounded-lg bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
                title="Muat ulang data dari server"
              >
                <RefreshCw className={`w-4 h-4 ${loadingQuotations ? 'animate-spin' : ''}`} />
              </button>

              <button
                type="button"
                onClick={() => {
                  resetForm(quotations);
                  fetchMasterSettings();
                  setIsCreating(true);
                }}
                className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-medium flex items-center space-x-2 transition cursor-pointer"
              >
                <PlusCircle className="h-4 w-4" />
                <span>Buat Penawaran</span>
              </button>
            </div>
          </div>
        </>
      )}

      {successMsg && (
        <div className="bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-sm px-4 py-3 rounded-xl flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {loadError && (
        <div className="bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-sm px-4 py-3 rounded-xl flex items-center gap-2">
          <XCircle className="h-4 w-4 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {/* ---------- FORM BUAT QUOTATION ---------- */}
      {isCreating ? (
        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="flex items-center justify-between pb-4 border-b border-gray-200 dark:border-slate-700">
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
                  Formulir Penawaran Harga (Quotation)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Sesuaikan dengan standar format surat penawaran resmi PT. Aldigens Putera Persada
                </p>
              </div>
            </div>
            <span className="px-3 py-1 bg-teal-500/15 border border-teal-500/30 text-teal-600 dark:text-teal-400 rounded-full text-xs font-mono font-bold">
              {formData.quotation_number}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-5 gap-4 bg-slate-50 dark:bg-slate-900/70 p-5 rounded-xl border border-slate-200 dark:border-slate-700">
            <div>
              <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                No. Penawaran (Reff) *
              </label>
              <input
                type="text"
                required
                className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm font-mono font-bold text-teal-600 dark:text-teal-400 outline-none focus:border-blue-500"
                value={formData.quotation_number}
                onChange={(e) => {
                  isQuoteNoEditedRef.current = true;
                  setFormData((prev) => ({ ...prev, quotation_number: e.target.value }));
                }}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                Tanggal *
              </label>
              <input
                type="date"
                required
                className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                value={formData.date}
                onChange={(e) => handleDateChange(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                Berlaku Sampai *
              </label>
              <input
                type="date"
                required
                className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                value={formData.valid_until}
                onChange={(e) => setFormData((prev) => ({ ...prev, valid_until: e.target.value }))}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                Revision
              </label>
              <input
                type="number"
                min="0"
                className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                value={formData.revision}
                onChange={(e) => setFormData((prev) => ({ ...prev, revision: e.target.value }))}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                Model Unit *
              </label>
              <input
                type="text"
                required
                placeholder="SY215H"
                className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                value={formData.model_unit}
                onChange={(e) => setFormData((prev) => ({ ...prev, model_unit: e.target.value }))}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-slate-50 dark:bg-slate-900/70 p-5 rounded-xl border border-slate-200 dark:border-slate-700">
            <div>
              <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                Nama Customer / Perusahaan <span className="text-rose-500">*</span>
              </label>
              <select
                required
                className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
                value={formData.customer_name}
                onChange={(e) => handleCustomerChange(e.target.value)}
              >
                <option value="">-- Pilih Customer dari Master --</option>
                {masterCustomers.map((cust, idx) => {
                  const cName = cust.customer_name || cust.name || '-';
                  const cCode = cust.customer_code ? `(${cust.customer_code})` : '';
                  return (
                    <option key={idx} value={cName}>
                      {cName} {cCode}
                    </option>
                  );
                })}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                Nama Kontak (Up) <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                placeholder="Bapak Yanuar"
                className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                value={formData.attention_person}
                onChange={(e) => setFormData((prev) => ({ ...prev, attention_person: e.target.value }))}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                Admin Sales *
              </label>
              <input
                type="text"
                required
                className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                value={formData.admin_sales}
                onChange={(e) => setFormData((prev) => ({ ...prev, admin_sales: e.target.value }))}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                Telepon Customer (Tlp)
              </label>
              <input
                type="text"
                placeholder="Contoh: (021) 6501234"
                className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                value={formData.customer_phone}
                onChange={(e) => setFormData((prev) => ({ ...prev, customer_phone: e.target.value }))}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                E-mail Customer
              </label>
              <input
                type="email"
                placeholder="Contoh: purchasing@customer.co.id"
                className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                value={formData.customer_email}
                onChange={(e) => setFormData((prev) => ({ ...prev, customer_email: e.target.value }))}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                Perihal / Subject *
              </label>
              <input
                type="text"
                required
                placeholder="Safety Device / FABRICATION"
                className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                value={formData.subject}
                onChange={(e) => setFormData((prev) => ({ ...prev, subject: e.target.value }))}
              />
            </div>

            <div className="md:col-span-3">
              <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                Alamat Customer <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                placeholder="Jl. Angkasa 1-3 Gunung Sahari Utara..."
                className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                value={formData.customer_address}
                onChange={(e) => setFormData((prev) => ({ ...prev, customer_address: e.target.value }))}
              />
            </div>
          </div>

          {/* General Sales Terms & Condition */}
          <div className="bg-slate-50 dark:bg-slate-900/70 p-5 rounded-xl border border-slate-200 dark:border-slate-700 space-y-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              General Sales Terms &amp; Condition
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Currency
                </label>
                <select
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
                  value={formData.currency}
                  onChange={(e) => setFormData((prev) => ({ ...prev, currency: e.target.value }))}
                >
                  <option value="">-- Pilih Currency --</option>
                  {settingOptions.currencies.map((opt) => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Place of Delivery
                </label>
                <select
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
                  value={formData.place_of_delivery}
                  onChange={(e) => setFormData((prev) => ({ ...prev, place_of_delivery: e.target.value }))}
                >
                  <option value="">-- Pilih Place of Delivery --</option>
                  {settingOptions.places_of_delivery.map((opt) => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Terms of Warranty
                </label>
                <select
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
                  value={formData.terms_of_warranty}
                  onChange={(e) => setFormData((prev) => ({ ...prev, terms_of_warranty: e.target.value }))}
                >
                  <option value="">-- Pilih Terms of Warranty --</option>
                  {settingOptions.warranty_terms.map((opt) => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Terms of Payment
                </label>
                <select
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
                  value={formData.terms_of_payment}
                  onChange={(e) => setFormData((prev) => ({ ...prev, terms_of_payment: e.target.value }))}
                >
                  <option value="">-- Pilih Terms of Payment --</option>
                  {settingOptions.terms.map((opt) => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Terms of Delivery
                </label>
                <select
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
                  value={formData.terms_of_delivery}
                  onChange={(e) => setFormData((prev) => ({ ...prev, terms_of_delivery: e.target.value }))}
                >
                  <option value="">-- Pilih Terms of Delivery --</option>
                  {settingOptions.delivery_terms.map((opt) => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Rincian Barang / Jasa */}
          <div className="space-y-4">
            <div className="flex justify-between items-center">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-2">
                <Package className="w-4 h-4 text-teal-500 dark:text-teal-400" />
                Rincian Barang / Jasa (Part Number &amp; Deskripsi)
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
                Belum ada item yang ditambahkan. Silakan pilih Customer lalu klik tombol &quot;Tambah Baris&quot;.
              </p>
            ) : (
              <div className="space-y-3">
                {formData.items.map((item, index) => (
                  <div
                    key={index}
                    className="grid grid-cols-1 md:grid-cols-12 gap-3 bg-slate-50 dark:bg-slate-900/70 p-4 rounded-xl border border-slate-200 dark:border-slate-700 items-center"
                  >
                    <div className="md:col-span-3">
                      <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                        Part Number (Ketik / Pilih)
                      </label>
                      <input
                        type="text"
                        list={`master-parts-${index}`}
                        placeholder={loadingProducts ? 'Memuat produk...' : 'Ketik atau pilih Part No...'}
                        value={item.part_number}
                        onChange={(e) => handleItemChange(index, 'part_number', e.target.value)}
                        className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg px-3 py-2 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 disabled:opacity-60"
                        required
                        disabled={!formData.customer_name}
                      />
                      <datalist id={`master-parts-${index}`}>
                        {getFilteredProductsForCustomer().map((prod, idx) => (
                          <option key={idx} value={prod._part_number}>
                            {prod._description}
                          </option>
                        ))}
                      </datalist>
                    </div>
                    <div className="md:col-span-4">
                      <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                        Description (Auto-filled)
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="REINFORCE MODIFICATION..."
                        className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg px-3 py-2 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                        value={item.description}
                        onChange={(e) => handleItemChange(index, 'description', e.target.value)}
                      />
                    </div>
                    <div className="md:col-span-1">
                      <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                        Qty
                      </label>
                      <input
                        type="number"
                        min="1"
                        required
                        className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg px-3 py-2 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 text-center"
                        value={item.qty}
                        onChange={(e) => handleItemChange(index, 'qty', e.target.value)}
                      />
                    </div>
                    <div className="md:col-span-1">
                      <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                        Unit
                      </label>
                      <input
                        type="text"
                        required
                        className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg px-3 py-2 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 text-center"
                        value={item.unit}
                        onChange={(e) => handleItemChange(index, 'unit', e.target.value)}
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                        Harga Satuan (Rp)
                      </label>
                      <input
                        type="number"
                        min="0"
                        required
                        className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg px-3 py-2 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 text-right"
                        value={item.unit_price}
                        onChange={(e) => handleItemChange(index, 'unit_price', e.target.value)}
                      />
                    </div>
                    <div className="md:col-span-1 text-right">
                      <button
                        type="button"
                        onClick={() => handleRemoveItem(index)}
                        className="p-2 text-rose-500 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/20 rounded-lg transition cursor-pointer mt-4"
                        title="Hapus baris"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Kalkulasi Sub Total, PPN, dan Grand Total */}
            {formData.items.length > 0 && (
              <div className="bg-slate-50 dark:bg-slate-900/70 rounded-xl p-5 border border-slate-200 dark:border-slate-700 space-y-3">
                <div className="flex justify-between items-center text-sm font-semibold text-slate-500 dark:text-slate-400">
                  <span>Sub Total:</span>
                  <span className="text-slate-800 dark:text-slate-200">
                    {formatRupiah(subTotal)}
                  </span>
                </div>

                <div className="flex flex-wrap justify-between items-center gap-3 text-sm">
                  <div className="flex items-center gap-3">
                    <span className="font-semibold text-slate-700 dark:text-slate-300">PPN (%):</span>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => setTaxPercentage(11)}
                        className={`px-3 py-1 rounded-md text-xs font-semibold border transition cursor-pointer ${
                          taxPercentage === 11
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700'
                        }`}
                      >
                        11%
                      </button>
                      <button
                        type="button"
                        onClick={() => setTaxPercentage(0)}
                        className={`px-3 py-1 rounded-md text-xs font-semibold border transition cursor-pointer ${
                          taxPercentage === 0
                            ? 'bg-slate-700 text-white border-slate-600'
                            : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700'
                        }`}
                      >
                        0%
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={taxPercentage}
                      onChange={(e) => setTaxPercentage(Math.min(100, Math.max(0, Number(e.target.value) || 0)))}
                      className="w-16 px-2 py-1 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-md text-center text-sm font-medium text-slate-900 dark:text-white outline-none focus:border-blue-500"
                    />
                    <span className="text-slate-500 dark:text-slate-400 font-medium">
                      (+ {formatRupiah(taxAmount)})
                    </span>
                  </div>
                </div>

                <div className="border-t border-slate-200 dark:border-slate-700 pt-3 flex justify-between items-center text-lg font-bold">
                  <span className="text-slate-900 dark:text-white">Grand Total:</span>
                  <span className="text-teal-600 dark:text-teal-400">
                    {formatRupiah(grandTotal)}
                  </span>
                </div>
              </div>
            )}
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
              {saving ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              <span>{saving ? 'Menyimpan...' : 'Simpan Quotation'}</span>
            </button>
          </div>
        </form>
      ) : selectedQuotation ? (
        /* ---------- DETAIL QUOTATION ---------- */
        <div className="space-y-5">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center border-b border-gray-200 dark:border-slate-700 pb-4 gap-4">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setSelectedQuotation(null)}
                className="p-2 rounded-lg bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  Detail Quotation —{' '}
                  <span className="font-mono text-teal-600 dark:text-teal-400">
                    {selectedQuotation.quotation_number}
                  </span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                  <Calendar className="w-3.5 h-3.5" /> Tanggal: {formatQuoteDate(selectedQuotation.date)} | Rev: {selectedQuotation.revision ?? '0'} | Model Unit: {selectedQuotation.model_unit || 'SY215H'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className={`px-3 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1.5 ${statusBadge(selectedQuotation.status || 'Pending')}`}>
                {selectedQuotation.status === 'Deal' && <CheckCircle2 className="w-3.5 h-3.5" />}
                {selectedQuotation.status || 'Pending'}
              </span>

              {selectedQuotation.status !== 'Deal' && selectedQuotation.status !== 'Not Deal' && (
                <>
                  <button
                    type="button"
                    disabled={processingId === (selectedQuotation.id || selectedQuotation.quotation_number)}
                    onClick={(e) => handleActionStatus(selectedQuotation, 'Deal', e)}
                    className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer"
                  >
                    <ArrowRightCircle className="w-3.5 h-3.5" />
                    {processingId === (selectedQuotation.id || selectedQuotation.quotation_number) ? 'Memproses...' : 'Deal (ke SO)'}
                  </button>
                  <button
                    type="button"
                    disabled={processingId === (selectedQuotation.id || selectedQuotation.quotation_number)}
                    onClick={(e) => handleActionStatus(selectedQuotation, 'Not Deal', e)}
                    className="flex items-center gap-1.5 bg-rose-50 dark:bg-rose-500/20 hover:bg-rose-100 dark:hover:bg-rose-500/35 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-500/30 disabled:opacity-50 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5" /> Not Deal
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => printQuotation(selectedQuotation)}
                className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-600 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" /> Cetak Penawaran
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5 bg-slate-50 dark:bg-slate-900/70 p-5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm">
            <div className="space-y-1.5">
              <p className="text-[11px] text-slate-500 dark:text-slate-400 uppercase font-semibold">
                To (Customer)
              </p>
              <p className="font-bold text-slate-900 dark:text-white text-base">
                {selectedQuotation.customer_name}
              </p>
              <p className="text-slate-600 dark:text-slate-300">
                {selectedQuotation.customer_address}
              </p>
              <p className="text-slate-500 dark:text-slate-400 text-xs pt-1">
                Tlp: {selectedQuotation.customer_phone || '-'} | E-mail: {selectedQuotation.customer_email || '-'}
              </p>
              <p className="font-semibold text-slate-700 dark:text-slate-200">
                Up: {selectedQuotation.attention_person}
              </p>
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] text-slate-500 dark:text-slate-400 uppercase font-semibold">
                General Sales Terms &amp; Info
              </p>
              <p className="font-semibold text-rose-600 dark:text-rose-400">
                Berlaku s/d: {selectedQuotation.valid_until ? formatQuoteDate(selectedQuotation.valid_until) : '-'}
              </p>
              <p className="text-slate-800 dark:text-slate-200">
                Subject: {selectedQuotation.subject} | Admin: {selectedQuotation.admin_sales}
              </p>
              <p className="text-slate-600 dark:text-slate-400 text-xs pt-1">
                Currency: {formatCurrencyLabel(selectedQuotation.currency)} | Place of Delivery:{' '}
                <strong className="text-slate-800 dark:text-slate-200">
                  {selectedQuotation.place_of_delivery || DEFAULT_PLACE_OF_DELIVERY}
                </strong>
              </p>
              <p className="text-slate-600 dark:text-slate-400 text-xs">
                Payment: {selectedQuotation.terms_of_payment || DEFAULT_TERMS_OF_PAYMENT}
              </p>
              <p className="text-slate-600 dark:text-slate-400 text-xs">
                Delivery: {selectedQuotation.terms_of_delivery || DEFAULT_TERMS_OF_DELIVERY} | Warranty:{' '}
                {selectedQuotation.terms_of_warranty || DEFAULT_TERMS_OF_WARRANTY}
              </p>
            </div>
          </div>

          <div className="overflow-x-auto border border-gray-200 dark:border-slate-700 rounded-xl">
            <table className="min-w-full divide-y divide-gray-200 dark:divide-slate-700">
              <thead className="bg-gray-50 dark:bg-slate-900">
                <tr>
                  <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider w-12">No</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Part Number</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Description</th>
                  <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider w-24">Qty / Unit</th>
                  <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider w-40">Harga Satuan</th>
                  <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider w-40">Amount</th>
                </tr>
              </thead>
              <tbody className="bg-white dark:bg-slate-800 divide-y divide-gray-200 dark:divide-slate-700 text-sm">
                {(selectedQuotation.items || []).length === 0 ? (
                  <tr>
                    <td colSpan="6" className="px-6 py-10 text-center text-slate-500 dark:text-slate-400">
                      Tidak ada rincian barang/jasa.
                    </td>
                  </tr>
                ) : (
                  selectedQuotation.items.map((it, idx) => (
                    <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition">
                      <td className="px-4 py-3 text-center text-slate-500 dark:text-slate-400 font-semibold">{idx + 1}</td>
                      <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-300">{it.part_number}</td>
                      <td className="px-4 py-3 font-medium text-slate-800 dark:text-slate-100">{it.description}</td>
                      <td className="px-4 py-3 text-center font-bold text-slate-800 dark:text-slate-100">{it.qty} {it.unit}</td>
                      <td className="px-4 py-3 text-right text-slate-600 dark:text-slate-300">{formatRupiah(it.unit_price)}</td>
                      <td className="px-4 py-3 text-right font-bold text-slate-900 dark:text-white">{formatRupiah(Number(it.qty) * Number(it.unit_price))}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>

            <div className="bg-slate-50 dark:bg-slate-900/80 border-t border-gray-200 dark:border-slate-700 p-5 space-y-2 text-sm">
              <div className="flex justify-end items-center gap-6">
                <span className="font-semibold text-slate-500 dark:text-slate-400">Sub Total:</span>
                <span className="font-bold text-slate-800 dark:text-slate-200 w-36 text-right">
                  {formatRupiah(detailTotals.subTotal)}
                </span>
              </div>
              <div className="flex justify-end items-center gap-6">
                <span className="font-semibold text-slate-500 dark:text-slate-400">PPN ({detailTotals.taxPercentage}%):</span>
                <span className="font-bold text-slate-800 dark:text-slate-200 w-36 text-right">
                  {formatRupiah(detailTotals.taxAmount)}
                </span>
              </div>
              <div className="flex justify-end items-center gap-6 pt-3 mt-2 border-t border-gray-200 dark:border-slate-700">
                <span className="font-bold text-slate-900 dark:text-white text-base">Grand Total:</span>
                <span className="font-extrabold text-teal-600 dark:text-teal-400 text-base w-36 text-right">
                  {formatRupiah(detailTotals.grandTotal)}
                </span>
              </div>
            </div>
          </div>
        </div>
      ) : activeTab === 'list' ? (
        /* ---------- TAB 1: TABEL DAFTAR UTAMA ---------- */
        <div>
          <div className="flex justify-between items-center mb-3">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              {monthFilter === 'ALL'
                ? 'Semua Quotation'
                : `Quotation Bulan ${formatMonthLabel(monthFilter)}`}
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
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">No. Reff / Customer</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Subject / Unit</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Tanggal</th>
                  <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Grand Total</th>
                  <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Status</th>
                  <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Keputusan</th>
                  <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Aksi</th>
                </tr>
              </thead>
              <tbody className="bg-white dark:bg-slate-800 divide-y divide-gray-200 dark:divide-slate-700">
                {loadingQuotations && quotations.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="px-6 py-8 text-center text-sm text-slate-400">
                      <RefreshCw className="h-4 w-4 animate-spin inline mr-2" /> Memuat data Quotation...
                    </td>
                  </tr>
                ) : pagination.paginatedItems.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="px-6 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                      {loadError
                        ? 'Gagal mengambil data dari server.'
                        : searchTerm
                          ? `Tidak ada penawaran yang cocok dengan "${searchTerm}".`
                          : 'Belum ada Penawaran yang diterbitkan.'}
                    </td>
                  </tr>
                ) : (
                  pagination.paginatedItems.map((q) => {
                    const uniqueKey = q.id || q.quotation_number;
                    const isFinished = q.status === 'Deal' || q.status === 'Not Deal';
                    const isProcessing = processingId === uniqueKey;
                    return (
                      <tr
                        key={uniqueKey}
                        className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition"
                      >
                        <td className="px-6 py-4 whitespace-nowrap text-sm">
                          <div className="font-mono font-bold text-teal-600 dark:text-teal-400">
                            {q.quotation_number}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {q.customer_name}
                          </div>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-600 dark:text-slate-300">
                          {q.subject} ({q.model_unit || 'SY215H'})
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500 dark:text-slate-300">
                          {extractCleanDate(q)}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-bold text-teal-600 dark:text-teal-400">
                          {formatRupiah(calcQuotationGrandTotal(q))}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-center text-sm">
                          <span className={`px-2.5 py-1 rounded-full text-xs font-semibold border inline-flex items-center w-max ${statusBadge(q.status || 'Pending')}`}>
                            {q.status || 'Pending'}
                          </span>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-center text-xs font-medium">
                          {isFinished ? (
                            <span className="text-xs font-medium text-slate-400 dark:text-slate-500 italic">
                              {q.status === 'Deal' ? 'Dialihkan ke Sales Order' : 'Tidak dilanjutkan'}
                            </span>
                          ) : (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isProcessing}
                                onClick={(e) => handleActionStatus(q, 'Deal', e)}
                                className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 transition cursor-pointer"
                              >
                                <ArrowRightCircle className="w-3.5 h-3.5" />
                                {isProcessing ? 'Memproses...' : 'Deal (ke SO)'}
                              </button>
                              <button
                                type="button"
                                disabled={isProcessing}
                                onClick={(e) => handleActionStatus(q, 'Not Deal', e)}
                                className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md font-semibold bg-rose-50 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-500/35 disabled:opacity-50 border border-rose-200 dark:border-rose-500/30 transition cursor-pointer"
                              >
                                <XCircle className="w-3.5 h-3.5" /> Not Deal
                              </button>
                            </div>
                          )}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-center text-xs font-medium">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSelectedQuotation(q)}
                              className="text-indigo-700 dark:text-indigo-200 bg-indigo-100 dark:bg-indigo-600/30 hover:bg-indigo-200 dark:hover:bg-indigo-600/50 border border-indigo-200 dark:border-indigo-500/40 px-2.5 py-1.5 rounded-md transition cursor-pointer inline-flex items-center gap-1"
                              title="Lihat Detail Quotation"
                            >
                              <Eye className="h-3.5 w-3.5" /> Detail
                            </button>
                            <button
                              type="button"
                              onClick={() => printQuotation(q)}
                              className="text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 px-2.5 py-1.5 rounded-md transition cursor-pointer inline-flex items-center gap-1"
                              title="Cetak Surat Penawaran"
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
                Catatan History Quotation Per Bulan
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Rekap surat penawaran otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk langsung membuka rinciannya.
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
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Total Penawaran</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Deal</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Pending</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Not Deal</th>
                  <th className="px-6 py-3 text-right text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Total Nilai</th>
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
                            <Calendar className="h-4 w-4 text-teal-500 dark:text-teal-400" />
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
                          {rec.totalQuote} Penawaran
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-emerald-600 dark:text-emerald-400 font-semibold">
                          {rec.dealCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-amber-600 dark:text-amber-400 font-semibold">
                          {rec.pendingCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-rose-600 dark:text-rose-400 font-semibold">
                          {rec.notDealCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-right text-sm font-bold text-teal-600 dark:text-teal-400">
                          {formatRupiah(rec.totalAmount)}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              disabled={rec.totalQuote === 0 || exporting}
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
                                    Rincian Quotation — {rec.label}
                                  </h3>
                                  <p className="text-xs text-slate-500 dark:text-slate-400">
                                    Total {rec.totalQuote} surat penawaran • Nilai Keseluruhan: {formatRupiah(rec.totalAmount)}
                                  </p>
                                </div>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={rec.totalQuote === 0 || exporting}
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
                                  Tidak ada catatan penawaran pada bulan {rec.label}.
                                </p>
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                                    <thead>
                                      <tr className="text-left text-xs uppercase text-slate-500 dark:text-slate-400">
                                        <th className="py-2 px-3">Tanggal</th>
                                        <th className="py-2 px-3">No. Reff</th>
                                        <th className="py-2 px-3">Customer</th>
                                        <th className="py-2 px-3">Subject / Unit</th>
                                        <th className="py-2 px-3 text-right">Grand Total</th>
                                        <th className="py-2 px-3 text-center">Status</th>
                                        <th className="py-2 px-3 text-center">Aksi</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                      {rec.items.map((qItem, i) => (
                                        <tr key={qItem.id || i} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                          <td className="py-2 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                            {extractCleanDate(qItem)}
                                          </td>
                                          <td className="py-2 px-3 font-mono font-bold text-teal-600 dark:text-teal-400 whitespace-nowrap">
                                            {qItem.quotation_number}
                                          </td>
                                          <td className="py-2 px-3 text-slate-800 dark:text-white font-medium">
                                            {qItem.customer_name}
                                          </td>
                                          <td className="py-2 px-3 text-slate-500 dark:text-slate-400 text-xs">
                                            {qItem.subject} ({qItem.model_unit || 'SY215H'})
                                          </td>
                                          <td className="py-2 px-3 text-right font-semibold text-teal-600 dark:text-teal-400 whitespace-nowrap">
                                            {formatRupiah(calcQuotationGrandTotal(qItem))}
                                          </td>
                                          <td className="py-2 px-3 text-center whitespace-nowrap">
                                            <span className={`px-2 py-0.5 rounded-full text-xs font-semibold border ${statusBadge(qItem.status || 'Pending')}`}>
                                              {qItem.status || 'Pending'}
                                            </span>
                                          </td>
                                          <td className="py-2 px-3 text-center whitespace-nowrap space-x-2">
                                            <button
                                              type="button"
                                              onClick={() => setSelectedQuotation(qItem)}
                                              className="text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                            >
                                              <Eye className="h-3.5 w-3.5" /> Detail
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => printQuotation(qItem)}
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