import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  FileText, Plus, ArrowLeft, Save, Trash2, Printer, CheckCircle2,
  RefreshCw, Calendar, DollarSign, List, History, ChevronRight, BookOpen
} from 'lucide-react';
import api from '../services/api';
import logoPerusahaan from '../../LOGO ALDIGENS2.jpeg';
import { swalError, swalConfirm, swalToast } from '../utils/swal';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';

const INVOICE_STORAGE_KEY = 'aldigens_invoices';
const DO_STORAGE_KEY = 'aldigens_delivery_orders';
const SO_STORAGE_KEY = 'aldigens_sales_orders';

const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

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
const PRINT_PAYMENT_INFO = { accountName: 'PT. ALDIGENS PUTERA PERSADA', bankName: 'BANK PERMATA', accountNo: '070.224.339-4' };
const PRINT_SIGNER = { name: 'KHAFID YUSUF', title: 'Direktur' };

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
          <tr><td>Nama Account</td><td>: ${pEsc(PRINT_PAYMENT_INFO.accountName)}</td></tr>
          <tr><td>Nama Bank</td><td>: ${pEsc(PRINT_PAYMENT_INFO.bankName)}</td></tr>
          <tr><td>Account No</td><td>: ${pEsc(PRINT_PAYMENT_INFO.accountNo || '......................')}</td></tr>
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

  const [invoices, setInvoices] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(INVOICE_STORAGE_KEY) || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const [deliveryOrders, setDeliveryOrders] = useState(() => {
    try {
      const saved = JSON.parse(
        localStorage.getItem(DO_STORAGE_KEY) || localStorage.getItem('delivery_orders') || '[]'
      );
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const [salesOrders, setSalesOrders] = useState(() => {
    try {
      const saved = JSON.parse(
        localStorage.getItem(SO_STORAGE_KEY) || localStorage.getItem('sales_orders') || '[]'
      );
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const [loading, setLoading] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState(null);
  const [saving, setSaving] = useState(false);
  const [postingId, setPostingId] = useState(null);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Tab & Filter Bulan
  const [activeTab, setActiveTab] = useState('list');
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [selectedHistoryYear, setSelectedHistoryYear] = useState(currentYear);
  const [expandedHistoryMonthKey, setExpandedHistoryMonthKey] = useState(null);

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
    tax_percentage: 0,
    notes: 'Pembayaran ditransfer ke rekening PT. Aldigens Putera Persada',
    items: [],
  });

  const taxPct = Number(formData.tax_percentage ?? 0);
  const formSubTotal = formData.items.reduce((acc, curr) => acc + calcLineTotal(curr), 0);
  const formTaxAmount = Math.round(formSubTotal * (taxPct / 100));
  const formGrandTotal = formSubTotal + formTaxAmount;

  const fetchInvoices = useCallback(async (isInitial = false) => {
    if (!isInitial) setLoading(true);
    try {
      const res = await api.get('/invoices', { timeout: 8000 });
      const raw = res.data?.data || res.data || [];
      const apiInvoices = Array.isArray(raw) ? raw : [];
      const localInvoices = JSON.parse(localStorage.getItem(INVOICE_STORAGE_KEY) || '[]');
      const localMap = new Map(
        (Array.isArray(localInvoices) ? localInvoices : []).map((inv) => [inv.invoice_number, inv])
      );

      const mergedList = apiInvoices.map((apiInv) => {
        const localMatch = localMap.get(apiInv.invoice_number);
        const mergedItems = (apiInv.items || []).map((it, idx) => ({
          ...(localMatch?.items?.[idx] || {}),
          ...it,
          part_number: it.part_number || localMatch?.items?.[idx]?.part_number || '',
          discount: it.discount ?? localMatch?.items?.[idx]?.discount ?? 0,
        }));
        return {
          ...(localMatch || {}),
          ...apiInv,
          items: mergedItems.length ? mergedItems : localMatch?.items || [],
        };
      });

      setInvoices(mergedList);
      localStorage.setItem(INVOICE_STORAGE_KEY, JSON.stringify(mergedList));

      setSelectedInvoice((prev) => {
        if (!prev) return null;
        return mergedList.find((x) => x.id === prev.id || x.invoice_number === prev.invoice_number) || prev;
      });
    } catch {
      const localInvoices = JSON.parse(localStorage.getItem(INVOICE_STORAGE_KEY) || '[]');
      setInvoices(Array.isArray(localInvoices) ? localInvoices : []);
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchDOsAndSOs = useCallback(async () => {
    try {
      let apiDOs = [];
      let apiSOs = [];

      const [doRes, soRes] = await Promise.allSettled([
        api.get('/delivery-orders', { timeout: 8000 }),
        api.get('/sales-orders', { timeout: 8000 }),
      ]);

      if (doRes.status === 'fulfilled') {
        apiDOs = doRes.value.data?.data || doRes.value.data || [];
      }
      if (soRes.status === 'fulfilled') {
        apiSOs = soRes.value.data?.data || soRes.value.data || [];
      }

      const localDOs = JSON.parse(localStorage.getItem(DO_STORAGE_KEY) || localStorage.getItem('delivery_orders') || '[]');
      const localSOs = JSON.parse(localStorage.getItem(SO_STORAGE_KEY) || localStorage.getItem('sales_orders') || '[]');

      const mergedDOs = [...(Array.isArray(localDOs) ? localDOs : []), ...(Array.isArray(apiDOs) ? apiDOs : [])];
      const uniqueDOs = Array.from(new Map(mergedDOs.map((d) => [d.do_number || d.id, d])).values());

      const mergedSOs = [...(Array.isArray(localSOs) ? localSOs : []), ...(Array.isArray(apiSOs) ? apiSOs : [])];
      const uniqueSOs = Array.from(new Map(mergedSOs.map((s) => [s.so_number || s.soNo || s.id, s])).values());

      setDeliveryOrders(uniqueDOs);
      setSalesOrders(uniqueSOs);
    } catch {
      // abaikan
    }
  }, []);

  useEffect(() => {
    fetchInvoices(true);
    fetchDOsAndSOs();
  }, [fetchInvoices, fetchDOsAndSOs]);

  const availableDOs = deliveryOrders.filter(
    (doItem) =>
      doItem.status !== 'Cancelled' &&
      !invoices.some((inv) => inv.do_reference === doItem.do_number || inv.do_number === doItem.do_number)
  );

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

  const handleSelectDO = (doNumber) => {
    setFormData((prev) => ({ ...prev, do_reference: doNumber, items: [] }));
    if (!doNumber) return;

    const selDO = deliveryOrders.find((d) => d.do_number === doNumber);
    if (!selDO) return;

    const normalizeText = (v) => String(v || '').trim().toLowerCase();

    const relatedSO =
      selDO.sales_order ||
      salesOrders.find(
        (so) =>
          (selDO.so_number && (normalizeText(so.so_number) === normalizeText(selDO.so_number) || normalizeText(so.soNo) === normalizeText(selDO.so_number))) ||
          (selDO.sales_order_id && String(so.id) === String(selDO.sales_order_id))
      );

    const soItems = relatedSO?.items || relatedSO?.details || [];
    const doItems = selDO.items || selDO.details || [];

    const mappedItems = doItems.map((it, idx) => {
      const doCode = normalizeText(it.part_number || it.code || it.product?.part_number);
      const doDesc = normalizeText(it.description || it.name || it.product?.name);

      const matchedSoItem =
        soItems.find(
          (soItem) =>
            (doCode && [soItem.part_number, soItem.code, soItem.product?.part_number].some((c) => normalizeText(c) === doCode)) ||
            (doDesc && [soItem.description, soItem.name, soItem.product?.name].some((d) => normalizeText(d) === doDesc))
        ) || soItems[idx];

      const soPrice = Number(
        matchedSoItem?.unit_price ?? matchedSoItem?.price ?? matchedSoItem?.harga ?? matchedSoItem?.selling_price ?? 0
      );
      const doPrice = Number(it.unit_price ?? it.price ?? it.harga ?? 0);
      const finalPrice = soPrice > 0 ? soPrice : doPrice;

      const finalDisc = Number(
        matchedSoItem?.discount ?? matchedSoItem?.discount_percent ?? matchedSoItem?.disc_percent ?? it.discount ?? 0
      );

      const itemTaxCode = String(matchedSoItem?.tax_code ?? it.tax_code ?? '').toUpperCase();

      return {
        part_number: it.part_number || it.code || matchedSoItem?.part_number || matchedSoItem?.code || '',
        description: it.description || it.name || matchedSoItem?.description || matchedSoItem?.name || it.part_number || '-',
        qty: Number(it.qty_sent ?? it.qty ?? it.quantity ?? 1),
        unit_price: finalPrice,
        discount: finalDisc,
        tax_code: itemTaxCode,
      };
    });

    const hasTaxableItem = mappedItems.some((m) => m.tax_code === 'T');
    let resolvedTax = 0;

    if (relatedSO) {
      const soHasTaxAmount = Number(relatedSO.tax_amount || 0) > 0;
      if (soHasTaxAmount || hasTaxableItem) {
        resolvedTax = Number(relatedSO.tax_percentage || 11);
      } else {
        resolvedTax = 0;
      }
    } else if (selDO.tax_percentage !== undefined && selDO.tax_percentage !== null) {
      resolvedTax = Number(selDO.tax_percentage);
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
    setFormData({
      invoice_number: `INV-${Math.floor(1000 + Math.random() * 9000)}`,
      date: new Date().toISOString().split('T')[0],
      due_date: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
      do_reference: '',
      customer_name: '',
      customer_address: '',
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
    setSaving(true);
    setError('');

    try {
      const payload = {
        ...formData,
        status: 'Unpaid',
        sub_total: formSubTotal,
        tax_amount: formTaxAmount,
        grand_total: formGrandTotal,
      };
      const res = await api.post('/invoices', payload, { timeout: 10000 });
      const savedRecord = {
        ...payload,
        ...(res.data?.data || {}),
        items: formData.items,
      };

      const existing = JSON.parse(localStorage.getItem(INVOICE_STORAGE_KEY) || '[]').filter(
        (x) => x.invoice_number !== savedRecord.invoice_number
      );
      const updatedList = [savedRecord, ...existing];
      localStorage.setItem(INVOICE_STORAGE_KEY, JSON.stringify(updatedList));
      setInvoices(updatedList);

      swalToast('Invoice berhasil diterbitkan!', 'success');
      setSuccessMsg('Invoice berhasil dibuat!');
      setIsCreating(false);
      resetForm();
      fetchInvoices(true);
      setTimeout(() => setSuccessMsg(''), 3000);
    } catch (err) {
      const errorMsg = err.response?.data?.message || err.message;
      swalError('Gagal Menerbitkan Invoice', errorMsg);
      setError('Gagal: ' + errorMsg);
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateStatus = async (newStatus) => {
    if (!selectedInvoice) return;

    if (!isValidDbId(selectedInvoice.id)) {
      swalError('Data Lokal', 'Invoice ini belum tersinkron dengan ID database.');
      return;
    }

    try {
      await api.patch(`/invoices/${selectedInvoice.id}/status`, { status: newStatus }, { timeout: 8000 });

      const updatedInvoice = { ...selectedInvoice, status: newStatus };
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
      fetchInvoices(true);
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
      const res = await api.post(`/invoices/${inv.id}/post-jurnal`, {}, { timeout: 10000 });
      swalToast(res.data?.message || 'Invoice berhasil diposting ke jurnal!', 'success');
      fetchInvoices(true);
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
                onClick={() => fetchInvoices(false)}
                title="Refresh data dari server"
                className="p-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl transition cursor-pointer"
              >
                <RefreshCw className={`w-5 h-5 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => { resetForm(); setIsCreating(true); }}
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

      {isCreating ? (
        <form onSubmit={handleSubmit} className="bg-white rounded-2xl shadow-sm border border-slate-800 p-8 space-y-8 w-full">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center border-b border-slate-800 pb-5 gap-4">
            <div className="flex items-center gap-4">
              <button type="button" onClick={() => setIsCreating(false)} className="p-2.5 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-600 transition cursor-pointer">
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

          {error && <div className="bg-red-50 border border-red-500/30 text-red-600 text-sm px-4 py-3 rounded-xl">{error}</div>}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
            <div className="space-y-1.5 lg:col-span-1">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Referensi D.O / BAST</label>
              <select
                value={formData.do_reference}
                onChange={(e) => handleSelectDO(e.target.value)}
                className="w-full bg-slate-50 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500 transition cursor-pointer"
              >
                <option value="">-- Pilih D.O --</option>
                {availableDOs.map((d) => (
                  <option key={d.id || d.do_number} value={d.do_number}>
                    {d.do_number} - {d.customer_name}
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

          <div className="grid grid-cols-2 md:grid-cols-4 gap-6 bg-slate-50 p-6 rounded-2xl border border-slate-800">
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
                  <th className="p-5 font-bold text-right">Total</th>
                  <th className="p-5 font-bold text-center">Status</th>
                  <th className="p-5 font-bold text-center">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {loading && invoices.length === 0 ? (
                  <tr><td colSpan="7" className="text-center p-12 text-slate-400 text-sm">
                    <RefreshCw className="h-5 w-5 animate-spin inline mr-2" /> Memuat data...
                  </td></tr>
                ) : filteredInvoices.length === 0 ? (
                  <tr><td colSpan="7" className="text-center p-16 text-slate-400 text-sm">
                    <div className="flex flex-col items-center justify-center space-y-3">
                      <FileText className="w-12 h-12 text-slate-500" />
                      <p className="font-medium">Belum ada Invoice yang diterbitkan.</p>
                    </div>
                  </td></tr>
                ) : pagination.paginatedItems.map((inv) => (
                  <tr key={inv.id || inv.invoice_number} className="hover:bg-slate-50/80 transition text-sm">
                    <td className="p-5 font-bold text-slate-800">
                      <div>{inv.invoice_number}</div>
                      {inv.journal_voucher_id && (
                        <span className="text-[10px] font-semibold text-indigo-600">Jurnal Terposting</span>
                      )}
                    </td>
                    <td className="p-5 text-slate-700 font-medium">{inv.customer_name}</td>
                    <td className="p-5 text-slate-500">{extractCleanDate(inv)}</td>
                    <td className="p-5 text-slate-500">{inv.due_date ? String(inv.due_date).slice(0, 10) : '-'}</td>
                    <td className="p-5 text-right font-semibold text-slate-800">{formatRupiah(calcInvoiceGrandTotal(inv))}</td>
                    <td className="p-5 text-center">
                      <span className={`px-3 py-1 rounded-full text-xs font-bold border ${statusBadge(inv.status || 'Unpaid')}`}>{inv.status || 'Unpaid'}</span>
                    </td>
                    <td className="p-5 text-center">
                      <button type="button" onClick={() => setSelectedInvoice(inv)} className="text-indigo-600 hover:text-white font-semibold text-xs bg-indigo-50 hover:bg-indigo-600 px-4 py-2 rounded-xl transition-all cursor-pointer">
                        Lihat Detail
                      </button>
                    </td>
                  </tr>
                ))}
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
                                        <th className="py-2 px-3 text-right">Total</th>
                                        <th className="py-2 px-3 text-center">Status</th>
                                        <th className="py-2 px-3 text-center">Aksi</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-800">
                                      {rec.items.map((invItem, i) => (
                                        <tr key={invItem.id || invItem.invoice_number || i} className="hover:bg-slate-50">
                                          <td className="py-2 px-3 text-slate-500 whitespace-nowrap">{extractCleanDate(invItem)}</td>
                                          <td className="py-2 px-3 font-bold text-slate-800 whitespace-nowrap">
                                            {invItem.invoice_number}
                                          </td>
                                          <td className="py-2 px-3 text-slate-700 font-medium">{invItem.customer_name}</td>
                                          <td className="py-2 px-3 text-slate-500 text-xs">{invItem.do_reference || invItem.do_number || '-'}</td>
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