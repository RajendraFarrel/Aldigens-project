import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import * as XLSX from 'xlsx';
import {
  Search, Plus, PlusCircle, ArrowLeft, Save, Trash2, Printer,
  CheckCircle2, RotateCcw, RefreshCw, Eye, PackageX, Calendar,
  List, History, ChevronRight, ChevronDown, FileText, FileSpreadsheet,
  Pencil, AlertCircle, X,
} from 'lucide-react';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';
import api, { getPurchaseInvoices } from '../services/api';
import logoPerusahaan from '../../LOGO ALDIGENS2.jpeg';
import { swalConfirm, swalSuccess, swalError } from '../utils/swal';

const RETURN_STORAGE_KEY = 'aldigens_purchase_returns';
const PI_STORAGE_KEY = 'aldigens_purchase_invoices';
const SUPPLIER_STORAGE_KEY = 'aldigens_suppliers';
const PRODUCT_STORAGE_KEY = 'aldigens_products';

const INACTIVE_INVOICE_STATUSES = ['cancelled', 'canceled', 'batal', 'void', 'rejected'];
const UNIT_OPTIONS = ['PCS', 'SET', 'UNIT', 'BOX', 'KG', 'LITER', 'METER', 'ROLL', 'PACK', 'LOT', 'EA'];
const REASON_OPTIONS = ['Rusak / Cacat', 'Salah Spesifikasi', 'Kelebihan Kirim', 'Lainnya'];

const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

const isValidDbId = (id) => {
  const num = Number(id);
  return Number.isInteger(num) && num > 0 && num < 2147483647;
};

const isReturnDone = (item) => {
  const st = String(item?.status || '').trim().toLowerCase();
  return st === 'selesai' || st === 'completed' || st === 'done';
};

const isInvoiceInactive = (inv) => {
  const st = String(inv?.status || '').trim().toLowerCase();
  return INACTIVE_INVOICE_STATUSES.includes(st);
};

const calcTotalReturn = (items = []) =>
  (Array.isArray(items) ? items : []).reduce(
    (sum, it) => sum + Number(it?.qty || 0) * Number(it?.unit_price || 0),
    0
  );

const normalizeReturnItem = (it = {}, fallbackSeq = 0) => ({
  id: it.id ?? `${Date.now()}-${fallbackSeq}`,
  part_number: String(it.part_number || it.code || it.product?.part_number || '').trim(),
  description: String(it.description || it.product_name || it.product?.name || it.name || '').trim(),
  qty: Number(it.qty ?? it.quantity ?? 1),
  unit: String(it.unit || it.satuan || it.uom || 'PCS').toUpperCase(),
  unit_price: Number(it.unit_price ?? it.price ?? 0),
  reason: it.reason || 'Rusak / Cacat',
});

const normalizeReturnRecord = (item = {}) => {
  const rawItems = item.items || item.details || item.lines || [];
  const items = Array.isArray(rawItems)
    ? rawItems.map((it, idx) => normalizeReturnItem(it, idx))
    : [];
  const computedTotal = calcTotalReturn(items);
  const storedTotal = item.total_amount ?? item.amount;
  const totalAmount =
    storedTotal != null && Number(storedTotal) > 0 ? Number(storedTotal) : computedTotal;

  return {
    ...item,
    return_number: String(item.return_number || item.return_no || '').trim(),
    supplier_name: String(item.supplier_name || item.vendor_name || item.supplier?.supplier_name || '').trim(),
    ref_document: String(item.ref_document || item.invoice_ref || '').trim(),
    settlement_type: item.settlement_type || 'Potong Tagihan',
    status: item.status || 'Diproses',
    total_amount: totalAmount,
    notes: item.notes ?? item.description ?? '',
    items,
  };
};

const extractCleanDate = (item) => {
  const raw = String(item?.date || item?.return_date || item?.created_at || '');
  return raw.includes('T') ? raw.split('T')[0] : raw.slice(0, 10);
};

const sortReturnsLatest = (list = []) =>
  [...list].sort((a, b) => {
    const dateA = extractCleanDate(a);
    const dateB = extractCleanDate(b);
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    const idA = isValidDbId(a?.id) ? Number(a.id) : 0;
    const idB = isValidDbId(b?.id) ? Number(b.id) : 0;
    if (idB !== idA) return idB - idA;
    return String(b?.return_number || '').localeCompare(String(a?.return_number || ''));
  });

const mergeAndSortReturns = (apiList = [], localList = [], trustApi = false) => {
  const map = new Map();
  const localByKey = new Map();

  localList.forEach((raw) => {
    const r = normalizeReturnRecord(raw);
    const key = String(r.return_number || r.id || '').trim().toLowerCase();
    if (key) localByKey.set(key, r);
  });

  apiList.forEach((raw) => {
    const r = normalizeReturnRecord(raw);
    const key = String(r.return_number || r.id || '').trim().toLowerCase();
    if (!key) return;
    const localMatch = localByKey.get(key);
    const mergedItems = r.items.length > 0 ? r.items : (localMatch?.items || []);
    const mergedTotal =
      r.total_amount > 0 ? r.total_amount : (localMatch?.total_amount || calcTotalReturn(mergedItems));

    map.set(key, {
      ...(localMatch || {}),
      ...r,
      items: mergedItems,
      total_amount: mergedTotal,
    });
  });

  localList.forEach((raw) => {
    const r = normalizeReturnRecord(raw);
    if (trustApi && isValidDbId(r?.id)) return;
    const key = String(r.return_number || r.id || '').trim().toLowerCase();
    if (key && !map.has(key)) {
      map.set(key, r);
    }
  });

  return sortReturnsLatest(Array.from(map.values()));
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

const generateReturnNumber = (dateStr, existingReturns = []) => {
  const fallbackDate = new Date().toISOString().split('T')[0];
  const match = String(dateStr || fallbackDate).match(/^(\d{4})-(\d{2})/);
  const now = new Date();
  const yy = match ? match[1].slice(2) : String(now.getFullYear()).slice(2);
  const mm = match ? match[2] : String(now.getMonth() + 1).padStart(2, '0');
  const prefix = `PRET-${yy}${mm}`;

  let maxSeq = 0;
  existingReturns.forEach((ret) => {
    const text = String(ret?.return_number || ret?.return_no || '').trim().toUpperCase();
    if (text.startsWith(prefix)) {
      const seqPart = text.slice(prefix.length).replace(/^[-/\s]+/, '');
      if (/^\d+$/.test(seqPart)) {
        maxSeq = Math.max(maxSeq, Number(seqPart));
      }
    }
  });

  return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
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
const pFmt = (n) => Number(n || 0).toLocaleString('id-ID', { maximumFractionDigits: 2 });
const pFmtRp = (n) => Math.round(Number(n || 0)).toLocaleString('id-ID');

const emptyItem = (seq = 0) => ({
  id: Date.now() + seq,
  part_number: '',
  description: '',
  qty: 1,
  unit: 'PCS',
  unit_price: 0,
  reason: 'Rusak / Cacat',
});

const createEmptyForm = (existingReturns = []) => {
  const today = new Date().toISOString().split('T')[0];
  return {
    return_number: generateReturnNumber(today, existingReturns),
    date: today,
    supplier_name: '',
    ref_document: '',
    settlement_type: 'Potong Tagihan',
    status: 'Diproses',
    notes: '',
    items: [emptyItem(0)],
  };
};

const PRINT_RETURN_STYLE = `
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
    #aldigens-print-root .meta {
      margin-top: 12px;
      border: 1px solid #000;
      padding: 10px 12px;
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 6px 20px;
    }
    #aldigens-print-root .meta div { font-size: 11px; }
    #aldigens-print-root table { width: 100%; border-collapse: collapse; margin-top: 14px; }
    #aldigens-print-root th,
    #aldigens-print-root td { border: 1px solid #000; padding: 6px 8px; font-size: 10.5px; vertical-align: top; }
    #aldigens-print-root th { background: #f3f4f6; text-align: left; }
    #aldigens-print-root .r { text-align: right; }
    #aldigens-print-root .c { text-align: center; }
    #aldigens-print-root .total-box {
      margin-top: 12px;
      border: 2px solid #000;
      background: #f3f4f6;
      padding: 9px 14px;
      display: flex;
      justify-content: space-between;
      font-size: 12.5px;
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

function buildReturnHtml(rawItem, { logoUrl = '' } = {}) {
  const item = normalizeReturnRecord(rawItem);
  const rows = item.items;
  const computedValue = calcTotalReturn(rows);
  const finalTotal = item.total_amount > 0 ? item.total_amount : computedValue;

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
      <div class="doc-title">NOTA RETUR PEMBELIAN</div>
      <div class="doc-no">No. ${pEsc(item.return_number)}</div>
    </div>
  </div>

  <div class="meta">
    <div><strong>Supplier:</strong> ${pEsc(item.supplier_name || '-')}</div>
    <div><strong>Tanggal Retur:</strong> ${pEsc(extractCleanDate(item) || '-')}</div>
    <div><strong>Ref. Dokumen (PO/Invoice):</strong> ${pEsc(item.ref_document || '-')}</div>
    <div><strong>Jenis Penyelesaian:</strong> ${pEsc(item.settlement_type || 'Potong Tagihan')}</div>
    <div style="grid-column: 1 / -1;"><strong>Catatan:</strong> ${pEsc(item.notes || '-')}</div>
  </div>

  <table>
    <thead>
      <tr>
        <th class="c" style="width: 34px;">No</th>
        <th style="width: 112px;">Part Number</th>
        <th>Deskripsi Barang</th>
        <th class="c" style="width: 72px;">Qty</th>
        <th class="r" style="width: 102px;">Harga Satuan</th>
        <th style="width: 115px;">Alasan Retur</th>
        <th class="r" style="width: 110px;">Subtotal</th>
      </tr>
    </thead>
    <tbody>
      ${rows.length > 0
        ? rows
            .map(
              (r, idx) => `<tr>
                <td class="c">${idx + 1}</td>
                <td>${pEsc(r.part_number || '-')}</td>
                <td>${pEsc(r.description || '-')}</td>
                <td class="c">${pFmt(r.qty)} ${pEsc(r.unit || 'PCS')}</td>
                <td class="r">Rp ${pFmtRp(r.unit_price)}</td>
                <td>${pEsc(r.reason || '-')}</td>
                <td class="r">Rp ${pFmtRp(Number(r.qty || 0) * Number(r.unit_price || 0))}</td>
              </tr>`
            )
            .join('')
        : '<tr><td colspan="7" class="c">Tidak ada rincian barang.</td></tr>'}
    </tbody>
  </table>

  <div class="total-box">
    <span>TOTAL NILAI RETUR PEMBELIAN :</span>
    <span>Rp ${pFmtRp(finalTotal)}</span>
  </div>
  <div class="terbilang">Terbilang: ${pEsc(terbilang(finalTotal))}</div>

  <div class="sign-wrap">
    <div class="sign-col">
      <div>Penerima Barang Retur (Supplier),</div>
      <div class="space"></div>
      <div class="line"></div>
      <div>${pEsc(item.supplier_name || '-')}</div>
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

function printReturnDocument(item, logoUrl) {
  cleanupBlockingOverlays();

  let printRoot = document.getElementById('aldigens-print-root');
  if (!printRoot) {
    printRoot = document.createElement('div');
    printRoot.id = 'aldigens-print-root';
    printRoot.setAttribute('data-gramm', 'false');
    printRoot.setAttribute('data-gramm_editor', 'false');
    document.body.appendChild(printRoot);
  }

  printRoot.innerHTML = buildReturnHtml(item, { logoUrl });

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
  styleEl.textContent = PRINT_RETURN_STYLE;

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

function exportReturnExcelFile({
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
    { wch: 12 },
    { wch: 12 },
    { wch: 20 },
    { wch: 20 },
    { wch: 22 },
  ];
  XLSX.utils.book_append_sheet(wb, wsRecap, recapSheetName);

  const detailRows = monthRecords
    .flatMap((rec) =>
      (rec.items || []).map((raw) => {
        const ret = normalizeReturnRecord(raw);
        return {
          'Periode Bulan': rec.label,
          'Tanggal Retur': extractCleanDate(ret) || '-',
          'No. Retur': ret.return_number,
          Supplier: ret.supplier_name || '-',
          'Ref. PO / Invoice': ret.ref_document || '-',
          Penyelesaian: ret.settlement_type || 'Potong Tagihan',
          'Jumlah Unit': ret.items.reduce((s, it) => s + Number(it.qty || 0), 0),
          'Total Nilai Retur (Rp)': Math.round(ret.total_amount),
          Status: ret.status || 'Diproses',
          Catatan: ret.notes || '-',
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
      { wch: 13 },
      { wch: 22 },
      { wch: 13 },
      { wch: 30 },
    ]
    : [{ wch: 48 }];
  XLSX.utils.book_append_sheet(wb, wsDetail, detailSheetName);

  const itemRows = monthRecords
    .flatMap((rec) =>
      (rec.items || []).flatMap((raw) => {
        const ret = normalizeReturnRecord(raw);
        const cleanDate = extractCleanDate(ret) || '-';
        return ret.items.map((it) => ({
          'Periode Bulan': rec.label,
          'Tanggal Retur': cleanDate,
          'No. Retur': ret.return_number,
          Supplier: ret.supplier_name || '-',
          'Ref. PO / Invoice': ret.ref_document || '-',
          'Part Number': it.part_number || '-',
          'Deskripsi Barang': it.description || '-',
          Qty: it.qty,
          Satuan: it.unit || 'PCS',
          'Harga Satuan (Rp)': Math.round(Number(it.unit_price || 0)),
          Subtotal: Math.round(Number(it.qty || 0) * Number(it.unit_price || 0)),
          'Alasan Retur': it.reason || '-',
          'Status Retur': ret.status || 'Diproses',
        }));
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
      { wch: 18 },
      { wch: 18 },
      { wch: 20 },
      { wch: 14 },
    ]
    : [{ wch: 48 }];
  XLSX.utils.book_append_sheet(wb, wsItems, itemSheetName);

  XLSX.writeFile(wb, fileName);
}

function PartNumberSelect({ value, options, onChangeCode, onSelectProduct }) {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef(null);

  useEffect(() => {
    const handleOutside = (e) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const filteredOptions = useMemo(() => {
    const q = String(value || '').trim().toLowerCase();
    if (!q) return options.slice(0, 40);
    return options
      .filter(
        (opt) =>
          opt.part_number.toLowerCase().includes(q) ||
          opt.description.toLowerCase().includes(q)
      )
      .slice(0, 40);
  }, [options, value]);

  return (
    <div ref={wrapperRef} className="relative">
      <div className="relative flex items-center">
        <input
          type="text"
          value={value}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            onChangeCode(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setOpen(false);
            if (e.key === 'Enter' && open) {
              e.preventDefault();
              setOpen(false);
            }
          }}
          placeholder="Cari part number / nama barang..."
          className="w-full pl-3 pr-9 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-slate-100 rounded-lg text-sm font-mono focus:outline-none focus:border-blue-500"
        />
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          className="absolute right-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 cursor-pointer"
          tabIndex={-1}
        >
          <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {open && (
        <div className="absolute left-0 right-0 mt-1 max-h-52 overflow-y-auto bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600 rounded-lg shadow-xl z-40">
          {filteredOptions.length > 0 ? (
            filteredOptions.map((opt) => (
              <button
                key={`${opt.part_number}|${opt.description}`}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onSelectProduct(opt);
                  setOpen(false);
                }}
                className="w-full text-left px-3 py-2 text-sm hover:bg-blue-50 dark:hover:bg-slate-700 transition border-b border-slate-100 dark:border-slate-700/60 last:border-b-0 cursor-pointer"
              >
                <div className="flex justify-between items-center gap-2">
                  <span className="font-mono font-semibold text-blue-600 dark:text-blue-400 text-xs">
                    {opt.part_number || '-'}
                  </span>
                  <span className="text-[11px] text-slate-400">
                    {opt.unit || 'PCS'}
                  </span>
                </div>
                <div className="text-slate-700 dark:text-slate-200 text-xs truncate">
                  {opt.description}
                </div>
              </button>
            ))
          ) : (
            <div className="px-3 py-2.5 text-xs text-slate-400">
              Tidak ditemukan di master barang. Tetap bisa diketik manual.
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function PurchaseReturn() {
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  const [searchTerm, setSearchTerm] = useState('');
  const [returns, setReturns] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(RETURN_STORAGE_KEY) || '[]');
      return Array.isArray(saved) ? sortReturnsLatest(saved.map(normalizeReturnRecord)) : [];
    } catch {
      return [];
    }
  });
  const [purchaseInvoices, setPurchaseInvoices] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(PI_STORAGE_KEY) || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const [suppliers, setSuppliers] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(SUPPLIER_STORAGE_KEY) || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const [masterProducts, setMasterProducts] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(PRODUCT_STORAGE_KEY) || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [viewMode, setViewMode] = useState('list');
  const [activeTab, setActiveTab] = useState('list');
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [selectedHistoryYear, setSelectedHistoryYear] = useState(currentYear);
  const [expandedHistoryMonthKey, setExpandedHistoryMonthKey] = useState(null);

  const [editingReturn, setEditingReturn] = useState(null);
  const [isManualReturnNumber, setIsManualReturnNumber] = useState(false);
  const [selectedReturn, setSelectedReturn] = useState(null);
  const rowSeq = useRef(1);

  const [formData, setFormData] = useState(() => createEmptyForm([]));

  const fetchAllData = useCallback(async (isInitial = false) => {
    if (!isInitial) setLoading(true);
    try {
      const [retRes, invRes, supRes, prodRes] = await Promise.allSettled([
        api.get('/purchase-returns', { timeout: 5000 }),
        getPurchaseInvoices(),
        api.get('/suppliers', { timeout: 5000 }),
        api.get('/products', { timeout: 5000 }),
      ]);

      const localRaw = JSON.parse(localStorage.getItem(RETURN_STORAGE_KEY) || '[]');
      const safeLocalReturns = Array.isArray(localRaw) ? localRaw : [];
      if (retRes.status === 'fulfilled') {
        const raw = retRes.value?.data?.data?.data ?? retRes.value?.data?.data ?? retRes.value?.data;
        if (Array.isArray(raw)) {
          const merged = mergeAndSortReturns(raw, safeLocalReturns, true);
          setReturns(merged);
          localStorage.setItem(RETURN_STORAGE_KEY, JSON.stringify(merged));
        } else {
          setReturns(mergeAndSortReturns([], safeLocalReturns, false));
        }
      } else {
        setReturns(mergeAndSortReturns([], safeLocalReturns, false));
      }

      const localInvRaw = JSON.parse(localStorage.getItem(PI_STORAGE_KEY) || '[]');
      const safeLocalInv = Array.isArray(localInvRaw) ? localInvRaw : [];
      if (invRes.status === 'fulfilled') {
        const rawInv = invRes.value?.data?.data?.data ?? invRes.value?.data?.data ?? invRes.value?.data ?? invRes.value;
        if (Array.isArray(rawInv)) {
          const mergedInv = mergeInvoices(rawInv, safeLocalInv, true);
          setPurchaseInvoices(mergedInv);
          localStorage.setItem(PI_STORAGE_KEY, JSON.stringify(mergedInv));
        } else {
          setPurchaseInvoices(safeLocalInv);
        }
      } else {
        setPurchaseInvoices(safeLocalInv);
      }

      if (supRes.status === 'fulfilled') {
        const rawSup = supRes.value?.data?.data?.data ?? supRes.value?.data?.data ?? supRes.value?.data;
        if (Array.isArray(rawSup) && rawSup.length > 0) {
          setSuppliers(rawSup);
          localStorage.setItem(SUPPLIER_STORAGE_KEY, JSON.stringify(rawSup));
        }
      } else {
        try {
          const localSup = JSON.parse(localStorage.getItem(SUPPLIER_STORAGE_KEY) || '[]');
          if (Array.isArray(localSup)) setSuppliers(localSup);
        } catch { /* abaikan */ }
      }

      if (prodRes.status === 'fulfilled') {
        const rawProd = prodRes.value?.data?.data?.data ?? prodRes.value?.data?.data ?? prodRes.value?.data;
        if (Array.isArray(rawProd) && rawProd.length > 0) {
          setMasterProducts(rawProd);
          localStorage.setItem(PRODUCT_STORAGE_KEY, JSON.stringify(rawProd));
        }
      } else {
        try {
          const localProd = JSON.parse(
            localStorage.getItem(PRODUCT_STORAGE_KEY) || localStorage.getItem('aldigens_items') || '[]'
          );
          if (Array.isArray(localProd)) setMasterProducts(localProd);
        } catch { /* abaikan */ }
      }
    } catch {
      try {
        const localReturns = JSON.parse(localStorage.getItem(RETURN_STORAGE_KEY) || '[]');
        setReturns(mergeAndSortReturns([], Array.isArray(localReturns) ? localReturns : [], false));
      } catch { /* abaikan */ }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    cleanupBlockingOverlays();
    fetchAllData(true);
  }, [fetchAllData]);

  const hydrateInvoiceRecord = async (inv) => {
    const rawItems = inv?.items || inv?.details || inv?.lines || [];
    if (rawItems.length === 0 && isValidDbId(inv?.id)) {
      const res = await api.get(`/purchase-invoices/${inv.id}`).catch(() => null);
      const full = res?.data?.data ?? res?.data;
      if (full && typeof full === 'object' && !Array.isArray(full)) {
        return { ...inv, ...full };
      }
    }
    return inv;
  };

  const hydrateReturnRecord = async (ret) => {
    const normalized = normalizeReturnRecord(ret);
    if (normalized.items.length === 0 && isValidDbId(normalized.id)) {
      const res = await api.get(`/purchase-returns/${normalized.id}`).catch(() => null);
      const full = res?.data?.data ?? res?.data;
      if (full && typeof full === 'object' && !Array.isArray(full)) {
        return normalizeReturnRecord({ ...normalized, ...full });
      }
    }
    return normalized;
  };

  const hydrateReturnsForExport = async (monthRecords) =>
    Promise.all(
      monthRecords.map(async (rec) => {
        const hydratedItems = await Promise.all(
          (rec.items || []).map((ret) => hydrateReturnRecord(ret))
        );
        return { ...rec, items: hydratedItems };
      })
    );

  // Filter Purchase Invoice aktif untuk dropdown referensi
  const activeInvoices = useMemo(
    () => purchaseInvoices.filter((inv) => !isInvoiceInactive(inv)),
    [purchaseInvoices]
  );

  // Hitung berapa retur yang sudah merujuk ke nomor invoice tertentu
  const returnsCountByInvoice = useMemo(() => {
    const counts = new Map();
    returns.forEach((ret) => {
      if (editingReturn && String(ret.id) === String(editingReturn.id)) return;
      const refKey = String(ret.ref_document || '').trim().toLowerCase();
      if (!refKey) return;
      counts.set(refKey, (counts.get(refKey) || 0) + 1);
    });
    return counts;
  }, [returns, editingReturn]);

  // Opsi supplier gabungan dari Master Supplier + Invoice + riwayat Retur
  const supplierOptions = useMemo(() => {
    const map = new Map();
    const register = (name) => {
      const clean = String(name || '').trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (!map.has(key)) map.set(key, clean);
    };
    suppliers.forEach((s) => register(s?.supplier_name));
    purchaseInvoices.forEach((inv) => register(inv?.supplier?.supplier_name || inv?.supplier_name));
    returns.forEach((r) => register(r?.supplier_name));
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }, [suppliers, purchaseInvoices, returns]);

  // Opsi barang gabungan dari Master Barang + Invoice + riwayat Retur
  const productOptions = useMemo(() => {
    const map = new Map();
    const register = (item) => {
      const partNumber = String(item?.part_number || item?.product_code || item?.code || item?.sku || '').trim();
      const description = String(item?.description || item?.product_name || item?.item_name || item?.name || '').trim();
      if (!partNumber && !description) return;
      const key = `${partNumber.toLowerCase()}|${description.toLowerCase()}`;
      if (map.has(key)) return;
      map.set(key, {
        part_number: partNumber,
        description: description || partNumber,
        unit: String(item?.unit || item?.satuan || item?.uom || 'PCS').toUpperCase(),
        unit_price: Number(item?.purchase_price ?? item?.unit_price ?? item?.price ?? item?.cost ?? 0),
      });
    };

    masterProducts.forEach(register);
    purchaseInvoices.forEach((inv) => {
      (inv?.items || inv?.details || inv?.lines || []).forEach(register);
    });
    returns.forEach((ret) => {
      (ret?.items || []).forEach(register);
    });

    return Array.from(map.values()).sort((a, b) =>
      (a.part_number || a.description).localeCompare(b.part_number || b.description)
    );
  }, [masterProducts, purchaseInvoices, returns]);

  const availableMonthOptions = useMemo(() => {
    const set = new Set();
    returns.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) set.add(ym.key);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [returns]);

  const monthFilteredReturns = useMemo(() => {
    if (monthFilter === 'ALL') return returns;
    return returns.filter((item) => extractYearMonth(extractCleanDate(item))?.key === monthFilter);
  }, [returns, monthFilter]);

  const filteredReturns = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return monthFilteredReturns;
    return monthFilteredReturns.filter((item) => {
      const inItems = (item.items || []).some(
        (it) =>
          String(it.part_number || '').toLowerCase().includes(q) ||
          String(it.description || '').toLowerCase().includes(q)
      );
      return (
        String(item.return_number || '').toLowerCase().includes(q) ||
        String(item.supplier_name || '').toLowerCase().includes(q) ||
        String(item.ref_document || '').toLowerCase().includes(q) ||
        String(item.settlement_type || '').toLowerCase().includes(q) ||
        String(item.notes || '').toLowerCase().includes(q) ||
        inItems
      );
    });
  }, [monthFilteredReturns, searchTerm]);

  const kpiStats = useMemo(() => {
    const doneItems = monthFilteredReturns.filter(isReturnDone);
    const processingItems = monthFilteredReturns.filter((r) => !isReturnDone(r));
    const totalValue = monthFilteredReturns.reduce(
      (sum, r) => sum + Number(r.total_amount ?? calcTotalReturn(r.items)),
      0
    );
    const totalUnits = monthFilteredReturns.reduce(
      (sum, r) => sum + (Array.isArray(r.items) ? r.items.reduce((s, i) => s + Number(i.qty || 0), 0) : 0),
      0
    );
    return {
      totalValue,
      totalDocs: monthFilteredReturns.length,
      totalUnits,
      doneCount: doneItems.length,
      processingCount: processingItems.length,
    };
  }, [monthFilteredReturns]);

  const pagination = usePagination(filteredReturns, 10);

  const availableYears = useMemo(() => {
    const years = new Set([currentYear]);
    returns.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) years.add(ym.year);
    });
    return Array.from(years).sort((a, b) => b - a);
  }, [returns, currentYear]);

  const monthlyHistoryRecords = useMemo(() => {
    const maxMonth = selectedHistoryYear === currentYear ? currentMonth : 12;
    const grouped = new Map();

    returns.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (!ym || ym.year !== selectedHistoryYear) return;
      if (!grouped.has(ym.key)) grouped.set(ym.key, []);
      grouped.get(ym.key).push(item);
    });

    const records = [];
    for (let m = maxMonth; m >= 1; m -= 1) {
      const key = `${selectedHistoryYear}-${String(m).padStart(2, '0')}`;
      const list = grouped.get(key) || [];
      const doneItems = list.filter(isReturnDone);
      const processingItems = list.filter((r) => !isReturnDone(r));
      const doneAmount = doneItems.reduce(
        (sum, r) => sum + Number(r.total_amount ?? calcTotalReturn(r.items)),
        0
      );
      const processingAmount = processingItems.reduce(
        (sum, r) => sum + Number(r.total_amount ?? calcTotalReturn(r.items)),
        0
      );

      records.push({
        key,
        month: m,
        year: selectedHistoryYear,
        label: `${MONTHS_ID[m - 1]} ${selectedHistoryYear}`,
        isPastMonth: selectedHistoryYear < currentYear || m < currentMonth,
        items: list,
        totalRetur: list.length,
        doneCount: doneItems.length,
        processingCount: processingItems.length,
        doneAmount,
        processingAmount,
        totalAmount: doneAmount + processingAmount,
      });
    }
    return records;
  }, [returns, selectedHistoryYear, currentYear, currentMonth]);

  const selectedRefPriorCount = useMemo(() => {
    const refKey = String(formData.ref_document || '').trim().toLowerCase();
    if (!refKey) return 0;
    return returnsCountByInvoice.get(refKey) || 0;
  }, [formData.ref_document, returnsCountByInvoice]);

  const handleOpenAddForm = () => {
    setEditingReturn(null);
    setSelectedReturn(null);
    setIsManualReturnNumber(false);
    setFormData(createEmptyForm(returns));
    setViewMode('form');
    fetchAllData(true);
  };

  const handleOpenDetail = async (ret) => {
    setSelectedReturn(normalizeReturnRecord(ret));
    const full = await hydrateReturnRecord(ret);
    setSelectedReturn(full);
  };

  const handleOpenEditForm = async (ret) => {
    if (isReturnDone(ret)) {
      swalError('Tidak Bisa Diedit', 'Nota retur yang sudah berstatus Selesai tidak dapat diubah.');
      return;
    }
    const full = await hydrateReturnRecord(ret);
    setSelectedReturn(null);
    setEditingReturn(full);
    setIsManualReturnNumber(true);
    setFormData({
      return_number: full.return_number,
      date: extractCleanDate(full) || new Date().toISOString().split('T')[0],
      supplier_name: full.supplier_name || '',
      ref_document: full.ref_document || '',
      settlement_type: full.settlement_type || 'Potong Tagihan',
      status: full.status || 'Diproses',
      notes: full.notes || '',
      items:
        full.items.length > 0
          ? full.items.map((it, idx) => normalizeReturnItem(it, idx))
          : [emptyItem(rowSeq.current++)],
    });
    setViewMode('form');
    fetchAllData(true);
  };

  const handleSelectReferenceInvoice = async (invoiceNumber) => {
    if (!invoiceNumber) {
      setFormData((prev) => ({ ...prev, ref_document: '' }));
      return;
    }

    const found = activeInvoices.find(
      (inv) => (inv.invoice_number || inv.supplier_invoice_number) === invoiceNumber
    );
    if (!found) return;

    const fullInvoice = await hydrateInvoiceRecord(found);
    const supplierName = fullInvoice.supplier?.supplier_name || fullInvoice.supplier_name || '';
    const invItems = fullInvoice.items || fullInvoice.details || fullInvoice.lines || [];
    const invNo = fullInvoice.invoice_number || fullInvoice.supplier_invoice_number;

    const mappedItems =
      Array.isArray(invItems) && invItems.length > 0
        ? invItems.map((it) => {
          const rawPrice = Number(it.unit_price ?? it.price ?? 0);
          const discPct = Number(it.discount ?? it.discount_percent ?? it.disc_percent ?? 0);
          const effectivePrice = discPct > 0 ? Math.round(rawPrice * (1 - discPct / 100)) : rawPrice;
          return {
            id: Date.now() + rowSeq.current++,
            part_number: it.part_number || it.product?.part_number || it.code || '',
            description: it.description || it.product_name || it.product?.name || it.name || '',
            qty: Number(it.qty ?? it.quantity ?? 1),
            unit: String(it.unit || it.satuan || it.uom || 'PCS').toUpperCase(),
            unit_price: effectivePrice,
            reason: 'Rusak / Cacat',
          };
        })
        : [emptyItem(rowSeq.current++)];

    setFormData((prev) => {
      const shouldReplaceNote =
        !prev.notes || prev.notes.startsWith('Retur barang dari faktur ');
      return {
        ...prev,
        ref_document: invNo,
        supplier_name: supplierName || prev.supplier_name,
        notes: shouldReplaceNote ? `Retur barang dari faktur ${invNo}` : prev.notes,
        items: mappedItems,
      };
    });
  };

  const handleItemChange = (id, field, value) => {
    setFormData((prev) => ({
      ...prev,
      items: prev.items.map((i) => (i.id === id ? { ...i, [field]: value } : i)),
    }));
  };

  const handleSelectProduct = (id, product) => {
    setFormData((prev) => ({
      ...prev,
      items: prev.items.map((i) =>
        i.id === id
          ? {
            ...i,
            part_number: product.part_number || i.part_number,
            description: product.description || i.description,
            unit: product.unit || i.unit || 'PCS',
            unit_price: product.unit_price > 0 ? product.unit_price : i.unit_price,
          }
          : i
      ),
    }));
  };

  const handleAddItemRow = () => {
    setFormData((prev) => ({
      ...prev,
      items: [...prev.items, emptyItem(rowSeq.current++)],
    }));
  };

  const handleRemoveItemRow = (id) => {
    if (formData.items.length === 1) return;
    setFormData((prev) => ({
      ...prev,
      items: prev.items.filter((i) => i.id !== id),
    }));
  };

  const handleSave = async (e) => {
    e.preventDefault();

    const cleanReturnNo = formData.return_number.trim();
    const cleanSupplier = formData.supplier_name.trim();
    if (!cleanReturnNo || !cleanSupplier) {
      swalError('Data Belum Lengkap', 'Nomor retur dan nama supplier wajib diisi.');
      return;
    }

    const cleanItems = formData.items.map((it) => ({
      part_number: String(it.part_number || '').trim() || null,
      description: String(it.description || '').trim(),
      qty: Number(it.qty || 0),
      unit: String(it.unit || 'PCS').toUpperCase(),
      unit_price: Number(it.unit_price || 0),
      reason: it.reason || 'Rusak / Cacat',
    }));

    if (cleanItems.some((it) => !it.description || it.qty <= 0)) {
      swalError('Item Tidak Valid', 'Pastikan setiap baris memiliki deskripsi barang dan qty lebih dari 0.');
      return;
    }

    setSaving(true);
    const totalAmount = calcTotalReturn(cleanItems);

    const apiPayload = {
      return_number: cleanReturnNo,
      date: formData.date,
      supplier_name: cleanSupplier,
      ref_document: formData.ref_document.trim() || null,
      settlement_type: formData.settlement_type,
      status: editingReturn ? (editingReturn.status || 'Diproses') : 'Diproses',
      notes: formData.notes.trim() || null,
      total_amount: totalAmount,
      items: cleanItems,
    };

    const localFallback = normalizeReturnRecord({
      ...apiPayload,
      id: editingReturn ? editingReturn.id : `pret-${Date.now()}`,
      items: cleanItems.map((it, idx) => ({ ...it, id: formData.items[idx]?.id ?? Date.now() + idx })),
    });

    try {
      let savedRecord = localFallback;
      let savedToApi = false;

      if (editingReturn) {
        if (isValidDbId(editingReturn.id)) {
          try {
            const res = await api.put(`/purchase-returns/${editingReturn.id}`, apiPayload);
            const updatedApi = res?.data?.data ?? res?.data;
            if (updatedApi && typeof updatedApi === 'object' && !Array.isArray(updatedApi)) {
              const apiItems = updatedApi.items || updatedApi.details || [];
              savedRecord = normalizeReturnRecord({
                ...localFallback,
                ...updatedApi,
                items: Array.isArray(apiItems) && apiItems.length > 0 ? apiItems : localFallback.items,
              });
            }
            savedToApi = true;
          } catch (apiErr) {
            if (apiErr?.response) throw apiErr;
            savedToApi = false;
          }
        }

        const existing = JSON.parse(localStorage.getItem(RETURN_STORAGE_KEY) || '[]');
        const safeExisting = Array.isArray(existing) ? existing : [];
        const updatedList = sortReturnsLatest([
          savedRecord,
          ...safeExisting
            .map(normalizeReturnRecord)
            .filter(
              (x) =>
                String(x.id) !== String(editingReturn.id) &&
                String(x.return_number).toLowerCase() !== String(savedRecord.return_number).toLowerCase()
            ),
        ]);
        localStorage.setItem(RETURN_STORAGE_KEY, JSON.stringify(updatedList));
        setReturns(updatedList);

        setEditingReturn(null);
        setIsManualReturnNumber(false);
        setViewMode('list');
        swalSuccess(
          'Perubahan Tersimpan',
          savedToApi
            ? `${savedRecord.return_number} berhasil diperbarui.`
            : `${savedRecord.return_number} diperbarui di penyimpanan lokal.`
        );
      } else {
        try {
          const res = await api.post('/purchase-returns', apiPayload);
          const createdApi = res?.data?.data ?? res?.data;
          if (createdApi && typeof createdApi === 'object' && !Array.isArray(createdApi)) {
            const apiItems = createdApi.items || createdApi.details || [];
            savedRecord = normalizeReturnRecord({
              ...localFallback,
              ...createdApi,
              items: Array.isArray(apiItems) && apiItems.length > 0 ? apiItems : localFallback.items,
            });
          }
          savedToApi = true;
        } catch (apiErr) {
          if (apiErr?.response) throw apiErr;
          savedToApi = false;
        }

        const existing = JSON.parse(localStorage.getItem(RETURN_STORAGE_KEY) || '[]');
        const safeExisting = Array.isArray(existing) ? existing : [];
        const updatedList = sortReturnsLatest([
          savedRecord,
          ...safeExisting
            .map(normalizeReturnRecord)
            .filter(
              (x) => String(x.return_number).toLowerCase() !== String(savedRecord.return_number).toLowerCase()
            ),
        ]);
        localStorage.setItem(RETURN_STORAGE_KEY, JSON.stringify(updatedList));
        setReturns(updatedList);
        pagination.setCurrentPage(1);

        setIsManualReturnNumber(false);
        setViewMode('list');
        swalSuccess(
          'Retur Tersimpan',
          savedToApi
            ? `${savedRecord.return_number} berhasil dicatat.`
            : `${savedRecord.return_number} disimpan ke penyimpanan lokal.`
        );
      }

      fetchAllData(true);
    } catch (err) {
      const validationErrors = err?.response?.data?.errors;
      const msg = validationErrors
        ? Object.values(validationErrors).flat().join(', ')
        : (err?.response?.data?.message || 'Terjadi kesalahan saat menyimpan data retur.');
      swalError('Gagal Menyimpan', msg);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (item) => {
    const currentlyDone = isReturnDone(item);
    const nextStatus = currentlyDone ? 'Diproses' : 'Selesai';
    const ok = await swalConfirm({
      title: currentlyDone ? 'Kembalikan ke Diproses?' : 'Selesaikan Retur?',
      text: `Status nota ${item.return_number} akan diubah menjadi "${nextStatus}".`,
      confirmText: `Ya, ${nextStatus}`,
      cancelText: 'Batal',
      icon: 'question',
    });
    cleanupBlockingOverlays();
    if (!ok) return;

    let finalStatus = nextStatus;
    try {
      if (isValidDbId(item.id)) {
        try {
          const res = await api.put(`/purchase-returns/${item.id}`, { status: nextStatus });
          if (res?.data?.data?.status) {
            finalStatus = res.data.data.status;
          }
        } catch (apiErr) {
          if (apiErr?.response) throw apiErr;
        }
      }

      const updated = returns.map((r) =>
        String(r.id) === String(item.id) ? { ...r, status: finalStatus } : r
      );
      setReturns(updated);
      localStorage.setItem(RETURN_STORAGE_KEY, JSON.stringify(updated));
      if (selectedReturn && String(selectedReturn.id) === String(item.id)) {
        setSelectedReturn({ ...selectedReturn, status: finalStatus });
      }
      swalSuccess('Status Diperbarui', `Status retur diubah menjadi ${finalStatus}.`);
    } catch (err) {
      swalError('Gagal Memperbarui', err?.response?.data?.message || 'Gagal memperbarui status retur.');
    }
  };

  const handleDelete = async (itemOrId) => {
    const target =
      typeof itemOrId === 'object'
        ? itemOrId
        : returns.find((r) => String(r.id) === String(itemOrId));
    const targetId = target?.id ?? itemOrId;
    const label = target?.return_number ? ` ${target.return_number}` : '';

    const ok = await swalConfirm({
      title: 'Hapus Dokumen Retur?',
      text: `Dokumen retur pembelian${label} akan dihapus secara permanen.`,
      confirmText: 'Ya, Hapus',
      cancelText: 'Batal',
      icon: 'warning',
    });
    cleanupBlockingOverlays();
    if (!ok) return;

    try {
      if (isValidDbId(targetId)) {
        await api.delete(`/purchase-returns/${targetId}`);
      }
      const updated = returns.filter((item) => String(item.id) !== String(targetId));
      setReturns(updated);
      localStorage.setItem(RETURN_STORAGE_KEY, JSON.stringify(updated));
      if (selectedReturn && String(selectedReturn.id) === String(targetId)) {
        setSelectedReturn(null);
      }
      swalSuccess('Terhapus', 'Dokumen retur pembelian berhasil dihapus.');
    } catch (err) {
      swalError('Gagal Menghapus', err?.response?.data?.message || 'Dokumen retur gagal dihapus.');
    }
  };

  const handlePrint = (item) => {
    if (!item) return;
    const logoUrl = new URL(logoPerusahaan, window.location.href).href;
    printReturnDocument(item, logoUrl);
  };

  const handleExportYearlyExcel = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const hydratedRecords = await hydrateReturnsForExport(monthlyHistoryRecords);

      const recapRows = hydratedRecords.map((rec) => ({
        'Periode Bulan': rec.label,
        'Status Periode': rec.isPastMonth ? 'Arsip Bulan Lalu' : 'Bulan Berjalan',
        'Total Nota': rec.totalRetur,
        Selesai: rec.doneCount,
        Diproses: rec.processingCount,
        'Nilai Selesai (Rp)': Math.round(rec.doneAmount),
        'Nilai Diproses (Rp)': Math.round(rec.processingAmount),
        'Total Nilai Retur (Rp)': Math.round(rec.totalAmount),
      }));

      recapRows.push({
        'Periode Bulan': `TOTAL ${selectedHistoryYear}`,
        'Status Periode': '-',
        'Total Nota': hydratedRecords.reduce((s, r) => s + r.totalRetur, 0),
        Selesai: hydratedRecords.reduce((s, r) => s + r.doneCount, 0),
        Diproses: hydratedRecords.reduce((s, r) => s + r.processingCount, 0),
        'Nilai Selesai (Rp)': Math.round(hydratedRecords.reduce((s, r) => s + r.doneAmount, 0)),
        'Nilai Diproses (Rp)': Math.round(hydratedRecords.reduce((s, r) => s + r.processingAmount, 0)),
        'Total Nilai Retur (Rp)': Math.round(hydratedRecords.reduce((s, r) => s + r.totalAmount, 0)),
      });

      exportReturnExcelFile({
        fileName: `Rekap_Purchase_Return_${selectedHistoryYear}.xlsx`,
        recapSheetName: `Rekap ${selectedHistoryYear}`,
        detailSheetName: `Rincian Retur ${selectedHistoryYear}`,
        itemSheetName: `Detail Item ${selectedHistoryYear}`,
        recapRows,
        monthRecords: hydratedRecords,
        emptyText: `Belum ada data Purchase Return di tahun ${selectedHistoryYear}.`,
      });

      swalSuccess('Berhasil', `Rekap Excel tahun ${selectedHistoryYear} berhasil diunduh!`);
    } catch (err) {
      console.error('Gagal export Excel Purchase Return:', err);
      swalError('Gagal Export Excel', err.message || 'Terjadi kesalahan saat membuat file Excel.');
    } finally {
      setExporting(false);
    }
  };

  const handleExportMonthExcel = async (rec) => {
    if (!rec || exporting) return;
    setExporting(true);
    try {
      const [hydratedRec] = await hydrateReturnsForExport([rec]);

      const recapRows = [{
        'Periode Bulan': hydratedRec.label,
        'Status Periode': hydratedRec.isPastMonth ? 'Arsip Bulan Lalu' : 'Bulan Berjalan',
        'Total Nota': hydratedRec.totalRetur,
        Selesai: hydratedRec.doneCount,
        Diproses: hydratedRec.processingCount,
        'Nilai Selesai (Rp)': Math.round(hydratedRec.doneAmount),
        'Nilai Diproses (Rp)': Math.round(hydratedRec.processingAmount),
        'Total Nilai Retur (Rp)': Math.round(hydratedRec.totalAmount),
      }];

      const safeLabel = String(hydratedRec.label).replace(/\s+/g, '_');
      exportReturnExcelFile({
        fileName: `Purchase_Return_${safeLabel}.xlsx`,
        recapSheetName: 'Rekap',
        detailSheetName: 'Rincian Retur',
        itemSheetName: 'Detail Item',
        recapRows,
        monthRecords: [hydratedRec],
        emptyText: `Belum ada data Purchase Return pada bulan ${hydratedRec.label}.`,
      });

      swalSuccess('Berhasil', `Excel ${hydratedRec.label} berhasil diunduh!`);
    } catch (err) {
      console.error('Gagal export Excel bulanan Purchase Return:', err);
      swalError('Gagal Export Excel', err.message || 'Terjadi kesalahan saat membuat file Excel.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="p-6 bg-white dark:bg-slate-800 rounded-lg shadow space-y-5">
      {viewMode === 'list' && !selectedReturn && (
        <>
          {/* KPI Summary Cards & Search Bar */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Total Nilai Retur Pembelian
                </span>
                <RotateCcw className="h-5 w-5 text-amber-400" />
              </div>
              <div className="mt-2">
                <p className="text-2xl font-bold text-amber-500 dark:text-amber-400">
                  {formatRupiah(kpiStats.totalValue)}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {kpiStats.totalDocs} dokumen nota retur
                  {monthFilter !== 'ALL' ? ` (${formatMonthLabel(monthFilter)})` : ''}
                </p>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Status &amp; Unit Diretur
                </span>
                <PackageX className="h-5 w-5 text-sky-400" />
              </div>
              <div className="mt-2">
                <p className="text-2xl font-bold text-sky-600 dark:text-sky-400">
                  {pFmt(kpiStats.totalUnits)} Unit ({kpiStats.totalDocs} Nota)
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {kpiStats.doneCount} Selesai &bull; {kpiStats.processingCount} Diproses
                </p>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-center">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                Cari No. Retur / PO / Supplier / Barang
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
                  placeholder="Ketik No. Retur, PO/Invoice, Supplier..."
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
                <span>Daftar Purchase Return</span>
                <span className="ml-1 px-2 py-0.5 text-xs rounded-full bg-black/20">
                  {filteredReturns.length}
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
                onClick={() => fetchAllData(false)}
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
                <span>Buat Retur Pembelian</span>
              </button>
            </div>
          </div>
        </>
      )}

      {/* Mode Form Input / Edit Retur */}
      {viewMode === 'form' ? (
        <div className="space-y-6">
          <div className="flex items-center justify-between pb-4 border-b border-gray-200 dark:border-slate-700">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setViewMode('list');
                  setEditingReturn(null);
                  setIsManualReturnNumber(false);
                }}
                className="p-2 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg transition cursor-pointer"
              >
                <ArrowLeft className="h-5 w-5 text-slate-500 dark:text-slate-300" />
              </button>
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  {editingReturn ? 'Edit Retur Pembelian' : 'Buat Retur Pembelian (Purchase Return)'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Pilih Purchase Invoice untuk menarik item otomatis atau isi daftar barang retur secara manual
                </p>
              </div>
            </div>
            <span className="px-3 py-1 bg-amber-500/15 border border-amber-500/30 text-amber-600 dark:text-amber-400 rounded-full text-xs font-mono font-bold">
              {formData.return_number}
            </span>
          </div>

          <form onSubmit={handleSave} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-slate-50 dark:bg-slate-900/70 p-5 rounded-xl border border-slate-200 dark:border-slate-700">
              <div>
                <div className="flex justify-between items-center mb-1.5">
                  <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300">
                    No. Retur *
                  </label>
                  {!editingReturn && isManualReturnNumber && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsManualReturnNumber(false);
                        setFormData((prev) => ({
                          ...prev,
                          return_number: generateReturnNumber(prev.date, returns),
                        }));
                      }}
                      className="text-[11px] text-blue-500 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Reset Auto
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  required
                  value={formData.return_number}
                  onChange={(e) => {
                    setIsManualReturnNumber(true);
                    setFormData((prev) => ({ ...prev, return_number: e.target.value }));
                  }}
                  placeholder="PRET-26120001"
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm font-mono font-bold text-amber-600 dark:text-amber-400 outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Tanggal Retur *
                </label>
                <input
                  required
                  type="date"
                  value={formData.date}
                  onChange={(e) => {
                    const nextDate = e.target.value;
                    setFormData((prev) => ({
                      ...prev,
                      date: nextDate,
                      return_number:
                        !editingReturn && !isManualReturnNumber
                          ? generateReturnNumber(nextDate, returns)
                          : prev.return_number,
                    }));
                  }}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Tarik dari Purchase Invoice (Opsional)
                </label>
                <select
                  value={
                    activeInvoices.some(
                      (inv) => (inv.invoice_number || inv.supplier_invoice_number) === formData.ref_document
                    )
                      ? formData.ref_document
                      : ''
                  }
                  onChange={(e) => handleSelectReferenceInvoice(e.target.value)}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
                >
                  <option value="">-- Pilih No. Purchase Invoice ({activeInvoices.length}) --</option>
                  {activeInvoices.map((inv, idx) => {
                    const invNo = inv.invoice_number || inv.supplier_invoice_number;
                    const count = returnsCountByInvoice.get(String(invNo || '').trim().toLowerCase()) || 0;
                    return (
                      <option key={inv.id || idx} value={invNo}>
                        {invNo} - {inv.supplier?.supplier_name || inv.supplier_name || 'Supplier'}
                        {count > 0 ? ` [Sudah diretur ${count}x]` : ''}
                      </option>
                    );
                  })}
                </select>
                {selectedRefPriorCount > 0 && (
                  <p className="mt-1.5 text-xs text-amber-600 dark:text-amber-400 flex items-center gap-1">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>Faktur ini sudah memiliki {selectedRefPriorCount} nota retur sebelumnya. Periksa kembali qty yang diretur.</span>
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Nama Supplier *
                </label>
                <input
                  required
                  type="text"
                  list="supplier-options"
                  placeholder="Pilih atau ketik nama supplier..."
                  value={formData.supplier_name}
                  onChange={(e) => setFormData((prev) => ({ ...prev, supplier_name: e.target.value }))}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                />
                <datalist id="supplier-options">
                  {supplierOptions.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Ref. PO / Invoice Manual
                </label>
                <input
                  type="text"
                  placeholder="Contoh: PI-26120001 / PO-2026-001"
                  value={formData.ref_document}
                  onChange={(e) => setFormData((prev) => ({ ...prev, ref_document: e.target.value }))}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Jenis Penyelesaian Retur
                </label>
                <select
                  value={formData.settlement_type}
                  onChange={(e) => setFormData((prev) => ({ ...prev, settlement_type: e.target.value }))}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
                >
                  <option value="Potong Tagihan">Potong Tagihan (Debit Note)</option>
                  <option value="Tukar Barang Baru">Tukar Barang Baru (Replacement)</option>
                  <option value="Refund Dana">Refund Dana ke Kas / Bank</option>
                </select>
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Keterangan / Catatan
                </label>
                <input
                  type="text"
                  placeholder="Catatan tambahan terkait pengembalian barang..."
                  value={formData.notes}
                  onChange={(e) => setFormData((prev) => ({ ...prev, notes: e.target.value }))}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                />
              </div>
            </div>

            {/* Daftar Item Diretur (Stacked Card agar dropdown PartNumberSelect tidak terpotong overflow) */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2">
                  <PackageX className="h-4 w-4 text-amber-500" /> Daftar Barang yang Diretur
                </h3>
                <button
                  type="button"
                  onClick={handleAddItemRow}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs px-3 py-1.5 rounded-lg font-medium flex items-center gap-1 cursor-pointer transition"
                >
                  <Plus className="h-3.5 w-3.5" /> Tambah Baris Retur
                </button>
              </div>

              <div className="space-y-3">
                {formData.items.map((item, index) => {
                  const sub = Number(item.qty || 0) * Number(item.unit_price || 0);
                  const unitSelectOptions = UNIT_OPTIONS.includes(item.unit)
                    ? UNIT_OPTIONS
                    : [item.unit, ...UNIT_OPTIONS];

                  return (
                    <div
                      key={item.id}
                      className="p-4 bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 rounded-xl space-y-3"
                    >
                      <div className="flex justify-between items-center">
                        <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                          Item #{index + 1}
                        </span>
                        <div className="flex items-center gap-3">
                          <span className="text-xs font-bold text-amber-600 dark:text-amber-400">
                            {formatRupiah(sub)}
                          </span>
                          {formData.items.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveItemRow(item.id)}
                              className="p-1 hover:bg-rose-500/20 text-rose-500 dark:text-rose-400 rounded-lg transition cursor-pointer"
                              title="Hapus Baris"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase mb-1">
                            Pilih Part Number / Barang
                          </label>
                          <PartNumberSelect
                            value={item.part_number}
                            options={productOptions}
                            onChangeCode={(val) => handleItemChange(item.id, 'part_number', val)}
                            onSelectProduct={(opt) => handleSelectProduct(item.id, opt)}
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase mb-1">
                            Deskripsi Barang *
                          </label>
                          <input
                            required
                            type="text"
                            placeholder="Nama / deskripsi barang..."
                            value={item.description}
                            onChange={(e) => handleItemChange(item.id, 'description', e.target.value)}
                            className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase mb-1">
                            Qty *
                          </label>
                          <input
                            required
                            type="number"
                            min="1"
                            step="any"
                            value={item.qty}
                            onChange={(e) => handleItemChange(item.id, 'qty', e.target.value)}
                            className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-center font-bold text-slate-900 dark:text-white outline-none focus:border-blue-500"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase mb-1">
                            Satuan
                          </label>
                          <select
                            value={item.unit || 'PCS'}
                            onChange={(e) => handleItemChange(item.id, 'unit', e.target.value)}
                            className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
                          >
                            {unitSelectOptions.map((u) => (
                              <option key={u} value={u}>{u}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase mb-1">
                            Harga Satuan (Rp)
                          </label>
                          <input
                            type="number"
                            min="0"
                            value={item.unit_price}
                            onChange={(e) => handleItemChange(item.id, 'unit_price', e.target.value)}
                            className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-right text-slate-900 dark:text-white outline-none focus:border-blue-500"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase mb-1">
                            Alasan Retur
                          </label>
                          <select
                            value={item.reason}
                            onChange={(e) => handleItemChange(item.id, 'reason', e.target.value)}
                            className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
                          >
                            {REASON_OPTIONS.map((opt) => (
                              <option key={opt} value={opt}>{opt}</option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="mt-4 p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row justify-between sm:items-center gap-2">
                <p className="text-xs italic text-slate-500 dark:text-slate-400">
                  Terbilang: {terbilang(calcTotalReturn(formData.items))}
                </p>
                <div className="flex items-center gap-4">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Total Nilai Retur
                  </span>
                  <span className="text-lg font-extrabold text-amber-600 dark:text-amber-400">
                    {formatRupiah(calcTotalReturn(formData.items))}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-4 border-t border-gray-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => {
                  setViewMode('list');
                  setEditingReturn(null);
                  setIsManualReturnNumber(false);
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
                {saving ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                <span>
                  {saving
                    ? 'Menyimpan...'
                    : editingReturn
                      ? 'Simpan Perubahan'
                      : 'Simpan Retur Pembelian'}
                </span>
              </button>
            </div>
          </form>
        </div>
      ) : selectedReturn ? (
        /* Mode Detail Nota Retur */
        <div className="space-y-5">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center border-b border-gray-200 dark:border-slate-700 pb-4 gap-4">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setSelectedReturn(null)}
                className="p-2 rounded-lg bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  Detail Purchase Return —{' '}
                  <span className="font-mono text-amber-600 dark:text-amber-400">
                    {selectedReturn.return_number}
                  </span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                  <Calendar className="w-3.5 h-3.5" /> {extractCleanDate(selectedReturn) || '-'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleToggleStatus(selectedReturn)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition ${
                  isReturnDone(selectedReturn)
                    ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                    : 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/30'
                }`}
                title="Klik untuk ubah status"
              >
                {isReturnDone(selectedReturn) ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : (
                  <RotateCcw className="w-3.5 h-3.5" />
                )}
                {selectedReturn.status || 'Diproses'}
              </button>

              {!isReturnDone(selectedReturn) && (
                <button
                  type="button"
                  onClick={() => handleOpenEditForm(selectedReturn)}
                  className="flex items-center gap-1.5 bg-amber-600 hover:bg-amber-700 text-white px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" /> Edit
                </button>
              )}

              <button
                type="button"
                onClick={() => handlePrint(selectedReturn)}
                className="flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" /> Cetak Nota Retur
              </button>

              {!isReturnDone(selectedReturn) && (
                <button
                  type="button"
                  onClick={() => handleDelete(selectedReturn)}
                  className="flex items-center gap-1.5 bg-rose-50 dark:bg-rose-500/20 hover:bg-rose-100 dark:hover:bg-rose-500/35 text-rose-600 dark:text-rose-300 border border-rose-200 dark:border-rose-500/30 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Hapus
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-slate-50 dark:bg-slate-900/70 p-5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm">
            <div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 uppercase font-semibold">Supplier Tujuan Retur</p>
              <p className="font-bold text-slate-900 dark:text-white mt-0.5">{selectedReturn.supplier_name || '-'}</p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 uppercase font-semibold">Ref. Dokumen &amp; Penyelesaian</p>
              <p className="font-mono font-semibold text-blue-600 dark:text-blue-400 mt-0.5">
                {selectedReturn.ref_document || '-'} &bull; {selectedReturn.settlement_type || 'Potong Tagihan'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 uppercase font-semibold">Total Nilai Retur</p>
              <p className="text-lg font-extrabold text-amber-600 dark:text-amber-400 mt-0.5">
                {formatRupiah(selectedReturn.total_amount ?? calcTotalReturn(selectedReturn.items))}
              </p>
            </div>
            <div className="md:col-span-3 pt-2 border-t border-slate-200 dark:border-slate-700">
              <p className="text-[11px] text-slate-500 dark:text-slate-400 uppercase font-semibold">Catatan</p>
              <p className="text-slate-700 dark:text-slate-300 mt-0.5">{selectedReturn.notes || '-'}</p>
            </div>
          </div>

          <div className="border border-gray-200 dark:border-slate-700 rounded-xl overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-gray-50 dark:bg-slate-900 text-gray-500 dark:text-slate-400 text-xs uppercase border-b border-gray-200 dark:border-slate-700">
                <tr>
                  <th className="px-4 py-3 text-center w-12">No</th>
                  <th className="px-4 py-3">Part Number</th>
                  <th className="px-4 py-3">Deskripsi Barang</th>
                  <th className="px-4 py-3 text-center">Qty</th>
                  <th className="px-4 py-3 text-right">Harga Satuan</th>
                  <th className="px-4 py-3">Alasan</th>
                  <th className="px-4 py-3 text-right">Subtotal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-slate-700">
                {(selectedReturn.items || []).length > 0 ? (
                  selectedReturn.items.map((it, idx) => (
                    <tr key={it.id || idx}>
                      <td className="px-4 py-3 text-center text-slate-500 dark:text-slate-400">{idx + 1}</td>
                      <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-300">{it.part_number || '-'}</td>
                      <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">{it.description}</td>
                      <td className="px-4 py-3 text-center font-bold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                        {pFmt(it.qty)} {it.unit || 'PCS'}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {formatRupiah(it.unit_price)}
                      </td>
                      <td className="px-4 py-3 text-slate-500 dark:text-slate-400">{it.reason}</td>
                      <td className="px-4 py-3 text-right font-bold text-amber-600 dark:text-amber-400 whitespace-nowrap">
                        {formatRupiah(Number(it.qty || 0) * Number(it.unit_price || 0))}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={7} className="px-4 py-6 text-center text-slate-400">
                      Rincian barang retur belum tersedia.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 text-xs italic text-slate-500 dark:text-slate-400">
            Terbilang: {terbilang(selectedReturn.total_amount ?? calcTotalReturn(selectedReturn.items))}
          </div>
        </div>
      ) : activeTab === 'list' ? (
        /* ---------- TAB 1: TABEL DAFTAR UTAMA ---------- */
        <div>
          <div className="flex justify-between items-center mb-3">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              {monthFilter === 'ALL'
                ? 'Semua Purchase Return'
                : `Purchase Return Bulan ${formatMonthLabel(monthFilter)}`}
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
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">No. Retur / Supplier</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Tanggal</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Ref. PO / Invoice</th>
                  <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Penyelesaian</th>
                  <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Nilai Retur</th>
                  <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Status</th>
                  <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Aksi</th>
                </tr>
              </thead>
              <tbody className="bg-white dark:bg-slate-800 divide-y divide-gray-200 dark:divide-slate-700">
                {loading && returns.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="px-6 py-8 text-center text-sm text-slate-400">
                      <RefreshCw className="h-4 w-4 animate-spin inline mr-2" /> Memuat data retur pembelian...
                    </td>
                  </tr>
                ) : pagination.paginatedItems.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="px-6 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                      {searchTerm
                        ? `Tidak ada nota retur yang cocok dengan "${searchTerm}".`
                        : 'Belum ada dokumen Retur Pembelian (Purchase Return).'}
                    </td>
                  </tr>
                ) : (
                  pagination.paginatedItems.map((item) => {
                    const rowValue = Number(item.total_amount ?? calcTotalReturn(item.items));
                    const isDone = isReturnDone(item);
                    return (
                      <tr key={item.id || item.return_number} className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition">
                        <td className="px-6 py-4 whitespace-nowrap text-sm">
                          <div className="font-mono font-bold text-amber-600 dark:text-amber-400">
                            {item.return_number}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {item.supplier_name}
                          </div>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500 dark:text-slate-300">
                          {extractCleanDate(item) || '-'}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm font-mono text-blue-600 dark:text-blue-400">
                          {item.ref_document || '-'}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-center text-sm">
                          <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700">
                            {item.settlement_type || 'Potong Tagihan'}
                          </span>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-bold text-amber-600 dark:text-amber-400">
                          {formatRupiah(rowValue)}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-center text-sm">
                          <span
                            className={`px-2.5 py-1 rounded-full text-xs font-semibold border inline-flex items-center w-max ${
                              isDone
                                ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                                : 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/30'
                            }`}
                          >
                            {item.status || 'Diproses'}
                          </span>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-center text-xs font-medium">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenDetail(item)}
                              className="text-indigo-700 dark:text-indigo-200 bg-indigo-100 dark:bg-indigo-600/30 hover:bg-indigo-200 dark:hover:bg-indigo-600/50 border border-indigo-200 dark:border-indigo-500/40 px-2.5 py-1.5 rounded-md transition cursor-pointer inline-flex items-center gap-1"
                              title="Lihat Detail Retur"
                            >
                              <Eye className="h-3.5 w-3.5" /> Detail
                            </button>

                            {!isDone && (
                              <button
                                type="button"
                                onClick={() => handleOpenEditForm(item)}
                                className="text-amber-700 dark:text-amber-200 bg-amber-100 dark:bg-amber-600/25 hover:bg-amber-200 dark:hover:bg-amber-600/40 border border-amber-200 dark:border-amber-500/40 px-2.5 py-1.5 rounded-md transition cursor-pointer inline-flex items-center gap-1"
                                title="Edit Retur"
                              >
                                <Pencil className="h-3.5 w-3.5" /> Edit
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => handlePrint(item)}
                              className="text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 px-2.5 py-1.5 rounded-md transition cursor-pointer inline-flex items-center gap-1"
                              title="Cetak Nota Retur"
                            >
                              <Printer className="h-3.5 w-3.5" /> Cetak
                            </button>

                            {!isDone && (
                              <button
                                type="button"
                                onClick={() => handleToggleStatus(item)}
                                className="text-white bg-emerald-600 hover:bg-emerald-700 px-2.5 py-1.5 rounded-md transition cursor-pointer"
                              >
                                Tandai Selesai
                              </button>
                            )}

                            {!isDone && (
                              <button
                                type="button"
                                onClick={() => handleDelete(item)}
                                className="text-rose-600 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/20 hover:bg-rose-100 dark:hover:bg-rose-500/35 border border-rose-200 dark:border-rose-500/30 p-1.5 rounded-md transition cursor-pointer inline-flex items-center"
                                title="Hapus Retur"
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
                Catatan History Purchase Return Per Bulan
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Rekap retur pembelian otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk langsung membuka rinciannya.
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
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Total Retur</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Selesai</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Diproses</th>
                  <th className="px-6 py-3 text-right text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Total Nilai Retur</th>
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
                            <Calendar className="h-4 w-4 text-amber-400" />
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
                          {rec.totalRetur} Nota
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-emerald-600 dark:text-emerald-400 font-semibold">
                          {rec.doneCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-amber-600 dark:text-amber-400 font-semibold">
                          {rec.processingCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-right text-sm font-bold text-amber-600 dark:text-amber-400">
                          {formatRupiah(rec.totalAmount)}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              disabled={rec.totalRetur === 0 || exporting}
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
                                    Rincian Retur Pembelian — {rec.label}
                                  </h3>
                                  <p className="text-xs text-slate-500 dark:text-slate-400">
                                    Total {rec.totalRetur} nota retur &bull; Nilai Keseluruhan: {formatRupiah(rec.totalAmount)}
                                  </p>
                                </div>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={rec.totalRetur === 0 || exporting}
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
                                  Tidak ada catatan retur pembelian pada bulan {rec.label}.
                                </p>
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                                    <thead>
                                      <tr className="text-left text-xs uppercase text-slate-500 dark:text-slate-400">
                                        <th className="py-2 px-3">Tanggal</th>
                                        <th className="py-2 px-3">No. Retur</th>
                                        <th className="py-2 px-3">Supplier</th>
                                        <th className="py-2 px-3">Ref. Dokumen</th>
                                        <th className="py-2 px-3 text-right">Nilai Retur</th>
                                        <th className="py-2 px-3 text-center">Status</th>
                                        <th className="py-2 px-3 text-center">Aksi</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                      {rec.items.map((ret, i) => {
                                        const val = Number(ret.total_amount ?? calcTotalReturn(ret.items));
                                        const done = isReturnDone(ret);
                                        return (
                                          <tr key={ret.id || i} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                            <td className="py-2 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                              {extractCleanDate(ret) || '-'}
                                            </td>
                                            <td className="py-2 px-3 font-mono font-bold text-amber-600 dark:text-amber-400 whitespace-nowrap">
                                              {ret.return_number}
                                            </td>
                                            <td className="py-2 px-3 text-slate-800 dark:text-white font-medium">
                                              {ret.supplier_name}
                                            </td>
                                            <td className="py-2 px-3 font-mono text-blue-600 dark:text-blue-400 text-xs">
                                              {ret.ref_document || '-'}
                                            </td>
                                            <td className="py-2 px-3 text-right font-semibold text-amber-600 dark:text-amber-400 whitespace-nowrap">
                                              {formatRupiah(val)}
                                            </td>
                                            <td className="py-2 px-3 text-center whitespace-nowrap">
                                              <span
                                                className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                                                  done
                                                    ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                                                    : 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                                                }`}
                                              >
                                                {ret.status || 'Diproses'}
                                              </span>
                                            </td>
                                            <td className="py-2 px-3 text-center whitespace-nowrap">
                                              <div className="inline-flex items-center gap-2">
                                                <button
                                                  type="button"
                                                  onClick={() => handleOpenDetail(ret)}
                                                  className="text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                                >
                                                  <Eye className="h-3.5 w-3.5" /> Detail
                                                </button>
                                                {!done && (
                                                  <button
                                                    type="button"
                                                    onClick={() => handleOpenEditForm(ret)}
                                                    className="text-amber-600 dark:text-amber-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                                  >
                                                    <Pencil className="h-3.5 w-3.5" /> Edit
                                                  </button>
                                                )}
                                                <button
                                                  type="button"
                                                  onClick={() => handlePrint(ret)}
                                                  className="text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                                >
                                                  <Printer className="h-3.5 w-3.5" /> Cetak
                                                </button>
                                                {!done && (
                                                  <button
                                                    type="button"
                                                    onClick={() => handleToggleStatus(ret)}
                                                    className="text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                                  >
                                                    Tandai Selesai
                                                  </button>
                                                )}
                                              </div>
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