import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Search, Plus, MoreVertical, ArrowLeft, Save, Edit3, Trash2, Printer,
  ShoppingCart, CheckCircle2, Truck, AlertCircle, List, History, Calendar,
  ChevronRight, FileText, RefreshCw
} from 'lucide-react';
import api, { getProducts, getCustomers, getCustomerPartNumbers, createDeliveryOrder, getMasterSettings } from '../services/api';
import { swalError, swalToast } from '../utils/swal';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';
import logoAldigens from '../../LOGO ALDIGENS2.jpeg';

const SO_STORAGE_KEY = 'aldigens_sales_orders';
const MASTER_SETTINGS_CACHE_KEY = 'aldigens_master_settings';

const DEFAULT_TERMS_OPTIONS = [
  'CASH', 'NET 7', 'NET 14', 'NET 21', 'NET 30', 'NET 45', 'NET 60', 'FOB'
];
const DEFAULT_SALESMAN_OPTIONS = ['FIKHA Y', 'OFFICE'];
const DEFAULT_DELIVERY_BY_OPTIONS = [
  'B 1234 SZT',
  'B 1234 XYZ',
  'Ekspedisi',
  'INSTALL',
  'RAKITAN DEP-ELC',
];

const DEFAULT_SALESMAN = 'FIKHA Y';
const DEFAULT_DELIVERY_BY = 'B 1234 SZT';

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

const buildSettingOptions = (rows, categories, fallbackOptions = [], currentValue = '') => {
  const categoryList = (Array.isArray(categories) ? categories : [categories]).map((c) =>
    String(c).trim().toLowerCase()
  );
  const seen = new Set();
  const options = [];

  const pushUnique = (rawVal) => {
    if (rawVal === null || rawVal === undefined) return;
    const val = String(rawVal).trim();
    if (!val) return;
    const key = val.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      options.push(val);
    }
  };

  (Array.isArray(rows) ? rows : [])
    .filter((item) => {
      const cat = String(item?.category || '').trim().toLowerCase();
      if (!categoryList.includes(cat)) return false;
      if (item?.is_active === undefined || item?.is_active === null) return true;
      return item.is_active === true || item.is_active === 1 || item.is_active === '1';
    })
    .forEach((item) => pushUnique(item?.name ?? item?.label ?? item?.value));

  if (options.length === 0) {
    fallbackOptions.forEach((opt) => pushUnique(opt));
  }

  pushUnique(currentValue);

  return options;
};

const isValidDbId = (id) => {
  const num = Number(id);
  return Number.isInteger(num) && num > 0 && num < 2147483647;
};

const extractCleanDate = (item) => {
  const raw = String(item?.date || item?.so_date || item?.created_at || '');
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

const calcSoGrandTotal = (so) => {
  if (so.grand_total != null && Number(so.grand_total) > 0) return Number(so.grand_total);
  let subTotal = 0;
  let taxAmount = 0;
  (so.items || []).forEach((it) => {
    const qty = Number(it.qty ?? it.qty_sent ?? it.quantity ?? 1);
    const price = Number(it.price ?? it.unit_price ?? 0);
    const disc = Number(it.disc ?? it.discount ?? 0);
    const totalItem = qty * price * (1 - disc / 100);
    subTotal += totalItem;
    if ((it.tax_code || '').toUpperCase() === 'T') {
      taxAmount += totalItem * ((so.tax_percentage ?? 11) / 100);
    }
  });
  return subTotal + (so.tax_amount != null ? Number(so.tax_amount) : taxAmount);
};

const normalizeSalesOrderRecord = (so = {}) => {
  const rawItems = Array.isArray(so.items) ? so.items : [];
  const normalizedItems = rawItems.map((i, idx) => ({
    id: i.id ?? Date.now() + idx,
    product_id: i.product_id ?? i.product?.id ?? null,
    code: i.code ?? i.part_number ?? i.product?.part_number ?? '',
    part_number: i.part_number ?? i.code ?? i.product?.part_number ?? '',
    name: i.name ?? i.description ?? i.product?.name ?? '',
    description: i.description ?? i.name ?? i.product?.name ?? '',
    qty: Number(i.qty ?? i.quantity ?? 1),
    qty_sent: Number(i.qty_sent ?? 0),
    unit: i.unit ?? 'PCS',
    price: Number(i.price ?? i.unit_price ?? 0),
    unit_price: Number(i.unit_price ?? i.price ?? 0),
    disc: Number(i.disc ?? i.discount ?? 0),
    tax_code: (i.tax_code ?? '').toUpperCase(),
    current_stock: Number(i.current_stock ?? i.product?.stock ?? 0),
  }));

  const cleanDate = extractCleanDate(so) || new Date().toISOString().split('T')[0];
  const soNumber = so.soNo ?? so.so_number ?? '-';
  const custName = so.customer ?? so.customer_name ?? '-';
  const shipAddress = so.shipTo ?? so.customer_address ?? '';
  const poNumber = so.client_po_number ?? so.refPo ?? so.ref_po ?? so.reff_po ?? so.customer_po ?? '';
  const estDeliv = so.estDate ?? so.est_delivery_date ?? cleanDate;
  const courier = so.sentBy ?? so.delivery_by ?? DEFAULT_DELIVERY_BY;
  const salesName = so.salesman ?? so.admin_sales ?? DEFAULT_SALESMAN;
  const memoText = so.keterangan ?? so.subject ?? '';

  return {
    ...so,
    id: so.id ?? `so-${Date.now()}`,
    soNo: soNumber,
    so_number: soNumber,
    date: cleanDate,
    so_date: cleanDate,
    customer: custName,
    customer_name: custName,
    shipTo: shipAddress,
    customer_address: shipAddress,
    refPo: poNumber === '-' ? '' : poNumber,
    client_po_number: poNumber || '-',
    terms: String(so.terms ?? 'CASH').trim() || 'CASH',
    estDate: estDeliv,
    est_delivery_date: estDeliv,
    sentBy: courier,
    delivery_by: courier,
    salesman: salesName,
    status: so.status ?? 'Disetujui',
    keterangan: memoText,
    subject: memoText,
    tax_percentage: Number(so.tax_percentage ?? 11),
    sub_total: Number(so.sub_total ?? 0),
    tax_amount: Number(so.tax_amount ?? 0),
    grand_total: calcSoGrandTotal({ ...so, items: normalizedItems }),
    items: normalizedItems,
  };
};

const PRINT_COMPANY = {
  name: 'PT. ALDIGENS PUTERA PERSADA',
  address: ['Ruko Bekasi Mas Blok C-25', 'Jl. Jend Ahmad Yani, Margajaya', 'Bekasi Selatan - 17141'],
};
const PRINT_PRINTED_BY = 'ADMIN';

const P_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

const pEsc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pLines = (v) => pEsc(v).replace(/\r?\n/g, '<br/>');
const pFmt = (n) => Number(n || 0).toLocaleString('id-ID', { maximumFractionDigits: 2 });
const pad2 = (n) => String(n).padStart(2, '0');

const pDate = (value) => {
  if (!value) return '-';
  const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(value);
  return `${Number(m[3])} ${P_MONTHS[Number(m[2]) - 1]} ${m[1]}`;
};

const normalizeSalesOrderForPrint = (so = {}) => {
  const items = (so.items || []).map((i) => {
    const qty = Number(i.qty ?? i.quantity ?? 1);
    const price = Number(i.price ?? i.unit_price ?? 0);
    const disc = Number(i.disc ?? i.discount ?? 0);
    const gross = qty * price;
    return {
      code: i.code || i.part_number || '',
      name: i.name || i.description || '',
      qty,
      unit: i.unit || 'PCS',
      price,
      disc,
      tax: i.tax_code ? String(i.tax_code).toUpperCase() : '',
      gross,
      discAmount: gross * disc / 100,
      total: gross * (1 - disc / 100),
    };
  });

  const subTotal = items.reduce((s, i) => s + i.gross, 0);
  const discount = items.reduce((s, i) => s + i.discAmount, 0);
  const ppn = Number(so.tax_amount || 0);

  const customer = so.customer || so.customer_name || '-';
  const shipTo = so.shipTo || so.customer_address || '';

  return {
    number: so.soNo || so.so_number || '-',
    date: pDate(so.date || so.so_date),
    refPo: so.client_po_number || so.refPo || so.reff_po || so.customer_po || so.ref_po || '-',
    terms: so.terms || 'CASH',
    estDate: pDate(so.estDate || so.est_delivery_date),
    sentBy: so.sentBy || so.delivery_by || '-',
    salesman: so.salesman || '-',
    customer,
    customerAddress: so.customer_address || shipTo,
    shipTo,
    memo: so.keterangan || so.subject || '',
    items,
    subTotal,
    discount,
    ppn,
    taxPct: ppn > 0 ? (so.tax_percentage ?? 11) : 0,
    total: subTotal - discount + ppn,
  };
};

const PRINT_SO_STYLE = `
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 10px; color: #000; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .page { padding: 10mm 14mm; }
  .head { display: flex; justify-content: space-between; align-items: flex-start; }
  .logo { width: 62mm; height: auto; display: block; margin-bottom: 2mm; filter: brightness(1.06); }
  .co-name { font-weight: 700; }
  .co-addr { line-height: 1.35; }
  .head-right { text-align: right; padding-top: 7mm; }
  .doc-title { font-size: 19px; font-weight: 700; text-decoration: underline; letter-spacing: .5px; }
  .doc-no { font-size: 13px; font-weight: 700; margin-top: 3px; }
  .mid { display: flex; justify-content: space-between; margin-top: 2mm; }
  .parties { display: flex; flex: 0 0 66%; padding-top: 9mm; }
  .party { flex: 0 0 52%; line-height: 1.4; padding-right: 6mm; }
  .party .name { font-weight: 700; margin: 3px 0 6px; }
  .meta { text-align: right; line-height: 2; }
  .items { width: 100%; border-collapse: collapse; table-layout: fixed; margin-top: 3mm; }
  .items th { border: 1px solid #000; padding: 4px 3px; font-weight: 700; text-align: center; background: #ececec; }
  .items td { border-left: 1px solid #000; border-right: 1px solid #000; padding: 2px 5px; vertical-align: top; word-wrap: break-word; }
  .items tr.fill td { border-bottom: 1px solid #000; }
  .items .r { text-align: right; }
  .items .c { text-align: center; }
  .bottom { display: flex; justify-content: space-between; margin-top: 2mm; }
  .memo-wrap { flex: 0 0 63%; }
  .memo-box { border: 1px solid #000; min-height: 15mm; padding: 3px 4px; margin-top: 1mm; line-height: 1.4; }
  .sum-wrap { flex: 0 0 35%; }
  .sum { width: 100%; border-collapse: collapse; table-layout: fixed; margin-top: 2mm; }
  .sum td { border: 1px solid #000; padding: 2px 6px; height: 5.2mm; }
  .sum .l { width: 55%; text-align: right; }
  .sum .v { text-align: right; }
  .printed { text-align: right; font-size: 7px; margin-top: 3mm; }
  .sign { display: flex; margin-top: 8mm; page-break-inside: avoid; }
  .sign .col { flex: 0 0 31%; padding-left: 3mm; }
  .sign .space { height: 22mm; }
  .sign .line { border-top: 1px solid #000; width: 28mm; margin-bottom: 2px; }
`;

function buildSalesOrderHtml(rawSO, { autoPrint = false, logoUrl = '' } = {}) {
  const d = normalizeSalesOrderForPrint(rawSO);

  const rows = d.items
    .map(
      (it, idx) => `
        <tr>
          <td class="c">${idx + 1}</td>
          <td>${pEsc(it.code)}</td>
          <td>${pEsc(it.name)}</td>
          <td class="r">${pFmt(it.qty)}</td>
          <td class="c">${pEsc(it.unit)}</td>
          <td class="r">${pFmt(it.price)}</td>
          <td class="c">${pFmt(it.disc)}</td>
          <td class="c">${pEsc(it.tax)}</td>
          <td class="r">${pFmt(it.total)}</td>
        </tr>`
    )
    .join('');

  const fillHeightMm = Math.max(0, 92 - d.items.length * 5);

  const logoTag = logoUrl
    ? `<img class="logo" src="${pEsc(logoUrl)}" alt="PT. Aldigens Putera Persada" onerror="this.style.display='none'" />`
    : '';

  const now = new Date();
  const printedAt = `${pad2(now.getDate())}/${pad2(now.getMonth() + 1)}/${now.getFullYear()} &nbsp; ${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Sales Order - ${pEsc(d.number)}</title>
  <style>${PRINT_SO_STYLE}</style>
</head>
<body>
<div class="page">
  <div class="head">
    <div>
      ${logoTag}
      <div class="co-name">${pEsc(PRINT_COMPANY.name)}</div>
      <div class="co-addr">${PRINT_COMPANY.address.map(pEsc).join('<br/>')}</div>
    </div>
    <div class="head-right">
      <div class="doc-title">SALES ORDER</div>
      <div class="doc-no">No : ${pEsc(d.number)}</div>
    </div>
  </div>
  <div class="mid">
    <div class="parties">
      <div class="party">
        <div>Pelanggan :</div>
        <div class="name">${pEsc(d.customer)}</div>
        <div>${pLines(d.customerAddress)}</div>
      </div>
      <div class="party">
        <div>Dikirim Ke :</div>
        <div class="name">${pEsc(d.customer)}</div>
        <div>${pLines(d.shipTo)}</div>
      </div>
    </div>
    <div class="meta">
      <div>Tanggal : ${pEsc(d.date)}</div>
      <div>Reff. PO. No : ${pEsc(d.refPo)}</div>
      <div>Term Pembayaran : ${pEsc(d.terms)}</div>
      <div>Est. Tgl Kirim : ${pEsc(d.estDate)}</div>
      <div>Dikirim Oleh : ${pEsc(d.sentBy)}</div>
      <div>Salesman : ${pEsc(d.salesman)}</div>
      ${d.items.length <= 18 ? '<div>Halaman : 1 / 1</div>' : ''}
    </div>
  </div>
  <table class="items">
    <colgroup>
      <col style="width:4%" /><col style="width:20%" /><col style="width:30%" /><col style="width:5%" />
      <col style="width:7%" /><col style="width:12%" /><col style="width:6%" /><col style="width:4.5%" /><col style="width:11.5%" />
    </colgroup>
    <thead>
      <tr><th>No.</th><th>Kode Barang</th><th>Nama Barang</th><th>Qty</th><th>Satuan</th><th>Harga @</th><th>Disc %</th><th>PPN</th><th>Jumlah</th></tr>
    </thead>
    <tbody>
      ${rows}
      <tr class="fill"><td style="height:${fillHeightMm}mm"></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
    </tbody>
  </table>
  <div class="bottom">
    <div class="memo-wrap">
      <div>Keterangan :</div>
      <div class="memo-box">${pLines(d.memo)}</div>
    </div>
    <div class="sum-wrap">
      <table class="sum">
        <tr><td class="l">Sub Total :</td><td class="v">${pFmt(d.subTotal)}</td></tr>
        <tr><td class="l">Discount :</td><td class="v">${pFmt(d.discount)}</td></tr>
        <tr><td class="l">PPN ${pEsc(d.taxPct)} % :</td><td class="v">${pFmt(d.ppn)}</td></tr>
        <tr><td class="l">Total :</td><td class="v">${pFmt(d.total)}</td></tr>
      </table>
      <div class="printed">Dicetak oleh : ${pEsc(PRINT_PRINTED_BY)} &nbsp; ${printedAt}</div>
    </div>
  </div>
  <div class="sign">
    <div class="col">
      <div>Dibuat Oleh :</div>
      <div class="space"></div>
      <div class="line"></div>
      <div>Tgl :</div>
    </div>
    <div class="col">
      <div>Disetujui Oleh :</div>
      <div class="space"></div>
      <div class="line"></div>
      <div>Tgl :</div>
    </div>
  </div>
</div>
${autoPrint ? '<script>window.onload = function () { window.focus(); setTimeout(function () { window.print(); }, 500); };</script>' : ''}
</body>
</html>`;
}

function printSalesOrderDocument(so, logoUrl) {
  if (!so) return;

  const htmlContent = buildSalesOrderHtml(so, { autoPrint: false, logoUrl });

  const oldFrame = document.getElementById('print-so-frame');
  if (oldFrame) oldFrame.remove();

  const iframe = document.createElement('iframe');
  iframe.id = 'print-so-frame';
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
}

export default function SalesOrder() {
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
  const [loadingSO, setLoadingSO] = useState(false);
  const [savingSO, setSavingSO] = useState(false);

  const [masterProducts, setMasterProducts] = useState([]);
  const [masterCustomers, setMasterCustomers] = useState([]);
  const [customerParts, setCustomerParts] = useState([]);
  const [masterSettings, setMasterSettings] = useState(() => readCache([MASTER_SETTINGS_CACHE_KEY]));

  const [salesOrders, setSalesOrders] = useState(() => {
    const saved = localStorage.getItem(SO_STORAGE_KEY) || localStorage.getItem('sales_orders');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        return Array.isArray(parsed) ? parsed.map(normalizeSalesOrderRecord) : [];
      } catch {
        return [];
      }
    }
    return [];
  });

  const fetchMasterSettings = useCallback(async () => {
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
    }
  }, []);

  const fetchSalesOrders = useCallback(async (silent = false) => {
    if (!silent) setLoadingSO(true);
    try {
      const res = await api.get('/sales-orders', { timeout: 8000 });
      const rawData = res.data?.data?.data || res.data?.data || res.data || [];
      const apiList = Array.isArray(rawData) ? rawData.map(normalizeSalesOrderRecord) : [];

      setSalesOrders((prevLocal) => {
        const map = new Map();
        apiList.forEach((so) => {
          const key = so.soNo || so.id;
          if (key) map.set(key, so);
        });
        prevLocal.forEach((localSo) => {
          const key = localSo.soNo || localSo.id;
          if (key && !map.has(key) && !isValidDbId(localSo.id)) {
            map.set(key, localSo);
          }
        });
        const merged = Array.from(map.values());
        localStorage.setItem(SO_STORAGE_KEY, JSON.stringify(merged));
        return merged;
      });
    } catch (err) {
      console.error('Gagal memuat Sales Order dari server:', err.response?.data || err.message);
    } finally {
      setLoadingSO(false);
    }
  }, []);

  useEffect(() => {
    fetchSalesOrders();
    fetchMasterSettings();
    fetchMasterProducts();
    fetchMasterCustomers();
    fetchCustomerParts();
  }, [fetchSalesOrders, fetchMasterSettings]);

  const fetchMasterProducts = async () => {
    try {
      const res = await getProducts('');
      let prods = res.data?.data || res.data || [];
      if (!Array.isArray(prods)) prods = Object.values(prods);
      setMasterProducts(prods);
    } catch {
      const fallback = JSON.parse(localStorage.getItem('aldigens_products') || '[]');
      setMasterProducts(fallback);
    }
  };

  const fetchMasterCustomers = async () => {
    try {
      const res = await getCustomers();
      let dataCust = res.data?.data || res.data || [];
      if (!Array.isArray(dataCust)) dataCust = Object.values(dataCust);
      setMasterCustomers(dataCust);
    } catch {
      const fallback = JSON.parse(localStorage.getItem('aldigens_master_customers') || '[]');
      setMasterCustomers(fallback);
    }
  };

  const fetchCustomerParts = async () => {
    try {
      const res = await getCustomerPartNumbers({ limit: 5000, per_page: 5000, all: true });
      let parts = res.data?.data || res.data || [];
      if (!Array.isArray(parts)) parts = Object.values(parts);
      setCustomerParts(parts);
    } catch {
      const fallback = JSON.parse(localStorage.getItem('aldigens_customer_parts') || '[]');
      setCustomerParts(fallback);
    }
  };

  const availableMonthOptions = useMemo(() => {
    const set = new Set();
    salesOrders.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) set.add(ym.key);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [salesOrders]);

  const filteredSalesOrders = useMemo(() => {
    return salesOrders.filter((item) => {
      if (monthFilter !== 'ALL') {
        const ym = extractYearMonth(extractCleanDate(item));
        if (ym?.key !== monthFilter) return false;
      }

      const keyword = searchTerm.toLowerCase();
      return (
        (item.soNo || item.so_number || '').toLowerCase().includes(keyword) ||
        (item.customer || item.customer_name || '').toLowerCase().includes(keyword) ||
        (item.client_po_number || item.refPo || item.reff_po || item.customer_po || '').toLowerCase().includes(keyword)
      );
    });
  }, [salesOrders, searchTerm, monthFilter]);

  const pagination = usePagination(filteredSalesOrders, 10);

  // Rekap History Per Bulan (Januari s/d Bulan Berjalan)
  const availableYears = useMemo(() => {
    const years = new Set([currentYear]);
    salesOrders.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) years.add(ym.year);
    });
    return Array.from(years).sort((a, b) => b - a);
  }, [salesOrders, currentYear]);

  const monthlyHistoryRecords = useMemo(() => {
    const maxMonth = selectedHistoryYear === currentYear ? currentMonth : 12;
    const grouped = new Map();

    salesOrders.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (!ym || ym.year !== selectedHistoryYear) return;
      if (!grouped.has(ym.key)) grouped.set(ym.key, []);
      grouped.get(ym.key).push(item);
    });

    const records = [];
    for (let m = maxMonth; m >= 1; m -= 1) {
      const key = `${selectedHistoryYear}-${String(m).padStart(2, '0')}`;
      const list = grouped.get(key) || [];
      const totalItems = list.reduce(
        (sum, so) => sum + (so.items || []).reduce((s, it) => s + Number(it.qty ?? it.qty_sent ?? 0), 0),
        0
      );
      const totalAmount = list.reduce((sum, so) => sum + calcSoGrandTotal(so), 0);

      records.push({
        key,
        month: m,
        year: selectedHistoryYear,
        label: `${MONTHS_ID[m - 1]} ${selectedHistoryYear}`,
        isPastMonth: selectedHistoryYear < currentYear || m < currentMonth,
        items: list,
        totalSO: list.length,
        totalItems,
        totalAmount,
      });
    }
    return records;
  }, [salesOrders, selectedHistoryYear, currentYear, currentMonth]);

  const generateNewSoNumber = (targetDate = null) => {
    const d = targetDate ? new Date(targetDate) : new Date();
    const yy = String(d.getFullYear()).slice(-2);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const prefix = `${yy}${mm}`;

    const maxSeq = salesOrders.reduce((max, so) => {
      const raw = String(so.soNo || so.so_number || '').replace(/^SO-/i, '').replace(/-/g, '');
      if (!raw.startsWith(prefix)) return max;
      const seq = parseInt(raw.slice(4), 10);
      return !Number.isNaN(seq) && seq > max ? seq : max;
    }, 0);

    return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
  };

  const formatRupiah = (angka) => {
    return new Intl.NumberFormat('id-ID').format(angka || 0);
  };

  const [formData, setFormData] = useState({
    soNo: '',
    date: new Date().toISOString().split('T')[0],
    customer: '',
    shipTo: '',
    refPo: '',
    terms: 'CASH',
    estDate: new Date().toISOString().split('T')[0],
    sentBy: DEFAULT_DELIVERY_BY,
    salesman: DEFAULT_SALESMAN,
    status: 'Disetujui',
    keterangan: '',
    items: [],
    tax_percentage: 11
  });

  const settingOptions = useMemo(() => ({
    terms: buildSettingOptions(
      masterSettings,
      ['terms', 'payment_terms', 'terms_of_payment'],
      DEFAULT_TERMS_OPTIONS,
      editingId ? formData.terms : ''
    ),
    deliveries: buildSettingOptions(
      masterSettings,
      ['shipments', 'shipment', 'expeditions', 'expedition', 'ekspedisi', 'ekspedisi_armada', 'couriers', 'courier', 'delivery_by', 'shipping_methods', 'armada', 'armadas', 'deliveries'],
      DEFAULT_DELIVERY_BY_OPTIONS,
      editingId ? formData.sentBy : ''
    ),
    salesmen: buildSettingOptions(
      masterSettings,
      ['salesmen', 'salesman', 'sales'],
      DEFAULT_SALESMAN_OPTIONS,
      editingId ? formData.salesman : ''
    ),
  }), [masterSettings, editingId, formData.terms, formData.sentBy, formData.salesman]);

  const calculatedTotals = useMemo(() => {
    let subTotal = 0;
    let taxAmount = 0;

    formData.items.forEach(it => {
      const qty = Number(it.qty || 1);
      const price = Number(it.price || 0);
      const disc = Number(it.disc || 0);
      const totalItem = qty * price * (1 - disc / 100);

      subTotal += totalItem;
      if ((it.tax_code || '').toUpperCase() === 'T') {
        taxAmount += totalItem * ((formData.tax_percentage ?? 11) / 100);
      }
    });

    return {
      subTotal,
      taxAmount,
      grandTotal: subTotal + taxAmount
    };
  }, [formData.items, formData.tax_percentage]);

  const handleOpenAddForm = () => {
    const todayStr = new Date().toISOString().split('T')[0];
    fetchMasterSettings();
    setEditingId(null);
    setFormData({
      soNo: generateNewSoNumber(todayStr),
      date: todayStr,
      customer: '',
      shipTo: '',
      refPo: '',
      terms: settingOptions.terms.includes('CASH') ? 'CASH' : (settingOptions.terms[0] || 'CASH'),
      estDate: todayStr,
      sentBy: settingOptions.deliveries.includes(DEFAULT_DELIVERY_BY) ? DEFAULT_DELIVERY_BY : (settingOptions.deliveries[0] || DEFAULT_DELIVERY_BY),
      salesman: settingOptions.salesmen.includes(DEFAULT_SALESMAN) ? DEFAULT_SALESMAN : (settingOptions.salesmen[0] || DEFAULT_SALESMAN),
      status: 'Disetujui',
      keterangan: '',
      tax_percentage: 11,
      items: []
    });
    setViewMode('form');
  };

  const handleOpenEditForm = (item) => {
    const norm = normalizeSalesOrderRecord(item);
    fetchMasterSettings();
    setEditingId(norm.id);
    setFormData({
      ...norm,
      soNo: norm.soNo || generateNewSoNumber(norm.date),
      customer: norm.customer === '-' ? '' : norm.customer,
      shipTo: norm.shipTo || '',
      refPo: norm.refPo || (norm.client_po_number === '-' ? '' : norm.client_po_number) || '',
      terms: String(norm.terms ?? 'CASH').trim() || 'CASH',
      estDate: norm.estDate || norm.date || new Date().toISOString().split('T')[0],
      sentBy: norm.sentBy ?? DEFAULT_DELIVERY_BY,
      salesman: norm.salesman ?? DEFAULT_SALESMAN,
      keterangan: norm.keterangan || '',
      tax_percentage: norm.tax_percentage ?? 11,
      items: (norm.items || []).map(i => ({
        id: i.id || Date.now() + Math.random(),
        product_id: i.product_id || null,
        code: i.code || i.part_number || '',
        name: i.name || i.description || '',
        qty: i.qty || 1,
        unit: i.unit || 'PCS',
        price: i.price || i.unit_price || 0,
        disc: i.disc || 0,
        tax_code: i.tax_code || '',
        current_stock: i.current_stock ?? 0
      }))
    });
    setViewMode('form');
    setActiveMenuId(null);
  };

  const handleCustomerChange = (customerName) => {
    const selectedCust = masterCustomers.find(c => (c.customer_name || c.name) === customerName);
    setFormData({
      ...formData,
      customer: customerName,
      shipTo: selectedCust?.customer_address || selectedCust?.address || formData.shipTo,
      items: []
    });
  };

  const getFilteredProductsForCustomer = () => {
    if (!formData.customer) return [];

    let filteredParts = customerParts.filter(cp => {
      const cpName = cp.customer_name || (cp.customer && cp.customer.customer_name) || cp.customer || '';
      return String(cpName).toLowerCase() === String(formData.customer).toLowerCase();
    });

    if (filteredParts.length === 0) {
      const selectedCust = masterCustomers.find(c => (c.customer_name || c.name) === formData.customer);
      if (selectedCust) {
        filteredParts = selectedCust.part_numbers || selectedCust.customer_part_numbers || selectedCust.items || [];
      }
    }

    return filteredParts.map(p => {
      const partNum = p.part_number || p.part_no || p.code || '';
      const invCode = p.inventory_part_number;

      let matchedInv = null;

      if (invCode) {
        matchedInv = masterProducts.find(mp =>
          String(mp.product_code || mp.part_number || mp.code || '').trim().toLowerCase() === String(invCode).trim().toLowerCase()
        );
      }

      if (!matchedInv) {
        matchedInv = masterProducts.find(mp =>
          String(mp.part_number || mp.product_code || '').trim().toLowerCase() === String(partNum).trim().toLowerCase()
        );
      }

      if (!matchedInv) {
        const desc = (p.item_description || p.description || p.name || '').trim().toLowerCase();
        if (desc) {
          matchedInv = masterProducts.find(mp =>
            String(mp.name || mp.item_description || '').trim().toLowerCase() === desc
          );
        }
      }

      const stockQty = matchedInv
          ? Number(matchedInv.stock || matchedInv.qty || 0)
          : Number(p.inventory_product?.stock_gudang || p.inventory_product?.stock || p.stock_gudang || p.stock || p.inventory_stock_total || 0);

      return {
        ...p,
        _product_id: matchedInv?.id || p.product_id || null,
        _part_number: partNum,
        _description: p.item_description || p.description || p.name || matchedInv?.name || '',
        _price: p.selling_price || p.price || p.unit_price || 0,
        _unit: p.unit || 'PCS',
        _stock: stockQty
      };
    });
  };

  const handleAddItemRow = () => {
    if (!formData.customer) {
      swalError('Peringatan', 'Silakan pilih Nama Pelanggan terlebih dahulu sebelum menambah barang.');
      return;
    }
    setFormData({
      ...formData,
      items: [...formData.items, { id: Date.now(), product_id: null, code: '', name: '', qty: 1, unit: 'PCS', price: 0, disc: 0, tax_code: '', current_stock: 0 }]
    });
  };

  const handleRemoveItemRow = (id) => {
    setFormData({
      ...formData,
      items: formData.items.filter(i => i.id !== id)
    });
  };

  const handleItemChange = (id, field, value) => {
    setFormData({
      ...formData,
      items: formData.items.map(i => {
        if (i.id === id) {
          const updated = { ...i, [field]: value };
          if (field === 'code' || field === 'part_number') {
            const availableList = getFilteredProductsForCustomer();
            const matched = availableList.find(
              (p) => String(p._part_number).toLowerCase() === String(value).toLowerCase()
            );

            if (matched) {
              updated.product_id = matched._product_id || null;
              updated.code = matched._part_number || value;
              updated.name = matched._description || '';
              updated.unit = matched._unit || 'PCS';
              updated.price = matched._price || 0;
              updated.current_stock = matched._stock || 0;
            }
          }
          return updated;
        }
        return i;
      })
    });
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!formData.customer.trim()) {
      swalError('Perhatian', 'Nama Pelanggan wajib diisi!');
      return;
    }
    if (formData.items.length === 0) {
      swalError('Error', 'Minimal ada 1 barang/jasa dalam SO ini.');
      return;
    }

    setSavingSO(true);
    const currentSoNo = formData.soNo || generateNewSoNumber(formData.date);
    const { subTotal, taxAmount, grandTotal } = calculatedTotals;
    const effectiveTaxPct = taxAmount > 0 ? Number(formData.tax_percentage || 11) : 0;

    const normalizedItemsPayload = formData.items.map((it) => {
      const qtyNum = Number(it.qty || 1);
      const priceNum = Number(it.price || 0);
      const discNum = Number(it.disc || 0);
      const amountNum = qtyNum * priceNum * (1 - discNum / 100);
      return {
        product_id: it.product_id || null,
        part_number: it.code || it.part_number || '-',
        code: it.code || it.part_number || '-',
        description: it.name || it.description || '-',
        name: it.name || it.description || '-',
        qty: qtyNum,
        unit: it.unit || 'PCS',
        unit_price: priceNum,
        price: priceNum,
        disc: discNum,
        tax_code: (it.tax_code || '').toUpperCase(),
        amount: amountNum,
      };
    });

    const apiPayload = {
      so_number: currentSoNo,
      client_po_number: formData.refPo || '-',
      so_date: formData.date,
      est_delivery_date: formData.estDate,
      customer_name: formData.customer,
      customer_address: formData.shipTo,
      terms: formData.terms,
      delivery_by: formData.sentBy,
      salesman: formData.salesman,
      subject: formData.keterangan,
      status: formData.status || 'Disetujui',
      sub_total: subTotal,
      tax_percentage: effectiveTaxPct,
      tax_amount: taxAmount,
      grand_total: grandTotal,
      items: normalizedItemsPayload,
    };

    try {
      let savedRecord = null;
      if (isValidDbId(editingId)) {
        const res = await api.put(`/sales-orders/${editingId}`, apiPayload, { timeout: 10000 });
        savedRecord = res.data?.data || res.data || { id: editingId, ...apiPayload };
      } else {
        const res = await api.post('/sales-orders', apiPayload, { timeout: 10000 });
        savedRecord = res.data?.data || res.data || { id: Date.now(), ...apiPayload };
      }

      const normSaved = normalizeSalesOrderRecord({
        ...apiPayload,
        ...savedRecord,
        items: Array.isArray(savedRecord?.items) && savedRecord.items.length > 0
          ? savedRecord.items
          : formData.items,
      });

      const updatedList = editingId
        ? salesOrders.map((item) => (item.id === editingId ? normSaved : item))
        : [normSaved, ...salesOrders.filter((item) => item.soNo !== normSaved.soNo)];

      setSalesOrders(updatedList);
      localStorage.setItem(SO_STORAGE_KEY, JSON.stringify(updatedList));
      swalToast(editingId ? 'Sales Order berhasil diperbarui' : 'Sales Order berhasil disimpan', 'success');
      fetchSalesOrders(true);
      setViewMode('list');
    } catch (error) {
      console.error('GAGAL SIMPAN SALES ORDER:', error.response?.data || error.message);
      const serverMsg =
        error.response?.data?.message ||
        (error.response?.data?.errors ? Object.values(error.response.data.errors).flat().join(', ') : null) ||
        error.message;
      swalError('Gagal Menyimpan ke Server', `Server menolak data SO: ${serverMsg}`);
    } finally {
      setSavingSO(false);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Apakah Anda yakin ingin menghapus Sales Order ini?')) return;
    setActiveMenuId(null);

    try {
      if (isValidDbId(id)) {
        await api.delete(`/sales-orders/${id}`, { timeout: 8000 });
      }
      const updated = salesOrders.filter((item) => item.id !== id);
      setSalesOrders(updated);
      localStorage.setItem(SO_STORAGE_KEY, JSON.stringify(updated));
      swalToast('Sales Order dihapus', 'success');
    } catch (error) {
      const serverMsg = error.response?.data?.message || error.message;
      swalError('Gagal Menghapus', `Server gagal menghapus SO: ${serverMsg}`);
    }
  };

  const handleConvertToDO = async (item) => {
    setActiveMenuId(null);

    const soNumber = item.soNo || item.so_number || item.id || 'SO-UNKNOWN';
    const customerPo = item.client_po_number || item.refPo || item.reff_po || item.customer_po || item.ref_po || '-';

    if (!window.confirm(`Proses Sales Order ${soNumber} menjadi Delivery Order (Surat Jalan)?`)) {
      return;
    }

    const uniqueDoNumber = 'DO-' + Date.now().toString().slice(-6) + '-' + Math.floor(100 + Math.random() * 900);
    const hasTax = Number(item.tax_amount || 0) > 0;

    const payload = {
      sales_order_id: isValidDbId(item.id) ? Number(item.id) : null,
      do_number: uniqueDoNumber,
      so_number: soNumber,
      ref_po: customerPo,
      customer_po: customerPo,
      do_date: new Date().toISOString().split('T')[0],
      customer_name: item.customer || item.customer_name || 'Pelanggan',
      delivery_address: item.shipTo || item.customer_address || 'Jakarta',
      vehicle_number: item.sentBy || DEFAULT_DELIVERY_BY,
      driver_name: item.sentBy || DEFAULT_DELIVERY_BY,
      notes: 'Barang dikirim berdasarkan SO: ' + soNumber,
      tax_percentage: hasTax ? Number(item.tax_percentage || 11) : 0,
      status: 'Draft',
      items: (item.items || []).map(i => ({
        sales_order_item_id: isValidDbId(i.id) ? Number(i.id) : null,
        part_number: i.code || i.part_number || '-',
        description: i.name || i.description || '-',
        qty_sent: i.qty || 1,
        unit: i.unit || 'PCS',
        unit_price: i.price || i.unit_price || 0,
        tax_code: i.tax_code || ''
      }))
    };

    try {
      await createDeliveryOrder(payload);
      swalToast(`Sales Order ${soNumber} berhasil diproses ke Delivery Order (DO)!`, 'success');
    } catch (error) {
      console.error("DETAIL ERROR API RESPONSE:", error.response?.data);
      const serverMessage = error.response?.data?.message || JSON.stringify(error.response?.data) || error.message;
      swalError('Gagal Total', `Pesan dari Server: ${serverMessage}`);
    }
  };

  const handlePrint = (item) => {
    setActiveMenuId(null);
    const logoUrl = new URL(logoAldigens, window.location.origin).href;
    printSalesOrderDocument(item, logoUrl);
  };

  if (viewMode === 'form') {
    return (
      <div className="p-6 max-w-5xl mx-auto">
        <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-800 p-8">
          <div className="flex items-center justify-between mb-8 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => setViewMode('list')} className="p-2 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition">
                <ArrowLeft className="h-5 w-5 text-slate-500" />
              </button>
              <div>
                <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100">
                  {editingId ? 'Edit Sales Order (SO)' : 'Buat Sales Order Baru'}
                </h2>
                <p className="text-xs text-slate-500">Formulir pesanan penjualan terintegrasi stok gudang</p>
              </div>
            </div>
            <span className="px-3 py-1 bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 rounded-full text-xs font-semibold font-mono">
              {formData.soNo}
            </span>
          </div>

          <form onSubmit={handleSave} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 bg-slate-50 dark:bg-slate-950/50 p-5 rounded-xl border border-slate-200/60 dark:border-slate-800">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">No. SO Internal</label>
                <input
                  type="text"
                  value={formData.soNo}
                  readOnly
                  className="w-full px-4 py-2.5 bg-slate-200/60 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-mono font-bold text-slate-600 dark:text-slate-400 cursor-not-allowed"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">Tanggal</label>
                <input
                  required
                  type="date"
                  value={formData.date}
                  onChange={(e) => {
                    const newDate = e.target.value;
                    setFormData((prev) => ({
                      ...prev,
                      date: newDate,
                      soNo: !editingId ? generateNewSoNumber(newDate) : prev.soNo,
                    }));
                  }}
                  className="w-full px-4 py-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">Est. Tgl Kirim</label>
                <input
                  type="date"
                  value={formData.estDate}
                  onChange={(e) => setFormData({ ...formData, estDate: e.target.value })}
                  className="w-full px-4 py-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">Nama Pelanggan <span className="text-red-500">*</span></label>
                <select
                  required
                  className="w-full px-4 py-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500 dark:text-white cursor-pointer"
                  value={formData.customer}
                  onChange={(e) => handleCustomerChange(e.target.value)}
                >
                  <option value="">-- Pilih Customer --</option>
                  {masterCustomers.map((cust, idx) => {
                    const cName = cust.customer_name || cust.name || '-';
                    return <option key={idx} value={cName}>{cName}</option>;
                  })}
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">Alamat Kirim (Ship To)</label>
                <input type="text" placeholder="Alamat pengiriman otomatis..." value={formData.shipTo} onChange={(e) => setFormData({...formData, shipTo: e.target.value})} className="w-full px-4 py-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500 dark:text-white" />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400 mb-2">No. PO Pelanggan (Customer PO)</label>
                <input type="text" placeholder="Masukkan Nomor PO Pelanggan..." value={formData.refPo} onChange={(e) => setFormData({...formData, refPo: e.target.value})} className="w-full px-4 py-2.5 bg-white dark:bg-slate-900 border border-blue-300 dark:border-blue-700 rounded-xl text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500 dark:text-white" />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">Term Pembayaran</label>
                <select
                  value={formData.terms || ''}
                  onChange={(e) => setFormData({ ...formData, terms: e.target.value })}
                  className="w-full px-4 py-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500 dark:text-white cursor-pointer"
                >
                  <option value="">-- Pilih Term --</option>
                  {settingOptions.terms.map((opt) => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">Dikirim Oleh</label>
                <select
                  value={formData.sentBy || ''}
                  onChange={(e) => setFormData({ ...formData, sentBy: e.target.value })}
                  className="w-full px-4 py-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500 dark:text-white cursor-pointer"
                >
                  <option value="">-- Pilih Pengiriman --</option>
                  {settingOptions.deliveries.map((opt) => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">Salesman</label>
                <select
                  value={formData.salesman || ''}
                  onChange={(e) => setFormData({ ...formData, salesman: e.target.value })}
                  className="w-full px-4 py-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500 dark:text-white cursor-pointer"
                >
                  <option value="">-- Pilih Salesman --</option>
                  {settingOptions.salesmen.map((opt) => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">Keterangan / Memo</label>
                <textarea
                  rows="2"
                  placeholder="Tambahkan catatan khusus untuk Sales Order ini..."
                  value={formData.keterangan}
                  onChange={(e) => setFormData({...formData, keterangan: e.target.value})}
                  className="w-full px-4 py-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500 dark:text-white resize-none"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-3 mt-4">
                <h3 className="text-sm font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-2">
                  <ShoppingCart className="h-4 w-4 text-blue-500" /> Detail Item Penjualan
                </h3>
                <button type="button" onClick={handleAddItemRow} className="flex items-center gap-1.5 text-xs bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/50 dark:hover:bg-blue-900/50 text-blue-600 dark:text-blue-400 font-semibold px-3 py-1.5 rounded-lg transition cursor-pointer">
                  <Plus className="h-3.5 w-3.5" /> Tambah Baris Barang
                </button>
              </div>

              {formData.items.length === 0 ? (
                <p className="text-sm text-slate-400 bg-slate-50 dark:bg-slate-900 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl p-6 text-center">
                  Belum ada item ditambahkan. Silakan klik "Tambah Baris Barang".
                </p>
              ) : (
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto mb-6">
                  <table className="w-full text-left text-sm whitespace-nowrap">
                    <thead className="bg-slate-100 dark:bg-slate-950 text-slate-500 text-xs uppercase font-semibold">
                      <tr>
                        <th className="px-4 py-3 w-12 text-center">#</th>
                        <th className="px-4 py-3">Part No Pelanggan & Info Stok</th>
                        <th className="px-4 py-3">Nama Barang</th>
                        <th className="px-4 py-3 w-24">Qty</th>
                        <th className="px-4 py-3 w-24">Satuan</th>
                        <th className="px-4 py-3 w-32">Harga (Rp)</th>
                        <th className="px-4 py-3 w-24 text-center">Pajak</th>
                        <th className="px-4 py-3 w-16 text-center">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800 bg-white dark:bg-slate-900">
                      {formData.items.map((item, index) => (
                        <tr key={item.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                          <td className="px-4 py-3 text-center text-slate-400 font-medium text-xs">{index + 1}</td>
                          <td className="px-4 py-3">
                            <input
                              required
                              type="text"
                              list={`master-parts-list-${item.id}`}
                              placeholder="Ketik Part No..."
                              value={item.code || item.part_number || ''}
                              onChange={(e) => handleItemChange(item.id, 'code', e.target.value)}
                              className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-500 dark:text-white font-mono"
                              disabled={!formData.customer}
                            />
                            <datalist id={`master-parts-list-${item.id}`}>
                              {getFilteredProductsForCustomer().map((p, idx) => (
                                <option key={idx} value={p._part_number}>
                                  {p._description} (Stok Gudang: {p._stock})
                                </option>
                              ))}
                            </datalist>

                            <div className="mt-1 flex items-center gap-1.5">
                              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium ${
                                Number(item.current_stock || 0) > 0
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-amber-50 text-amber-700 border border-amber-200'
                              }`}>
                                <AlertCircle className="w-3 h-3" />
                                Sisa Stok Gudang: <b>{item.current_stock || 0} Pcs</b>
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <input required type="text" placeholder="Nama barang..." value={item.name || item.description || ''} onChange={(e) => handleItemChange(item.id, 'name', e.target.value)} className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-500 dark:text-white" />
                          </td>
                          <td className="px-4 py-3">
                            <input required type="number" min="1" value={item.qty || 1} onChange={(e) => handleItemChange(item.id, 'qty', Number(e.target.value))} className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-500 dark:text-white text-center" />
                          </td>
                          <td className="px-4 py-3">
                            <select value={item.unit || 'PCS'} onChange={(e) => handleItemChange(item.id, 'unit', e.target.value)} className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-500 dark:text-white cursor-pointer">
                              <option value="PCS">PCS</option>
                              <option value="Unit">Unit</option>
                              <option value="Set">Set</option>
                              <option value="Batang">Batang</option>
                            </select>
                          </td>
                          <td className="px-4 py-3">
                            <input required type="number" min="0" value={item.price || item.unit_price || 0} onChange={(e) => handleItemChange(item.id, 'price', Number(e.target.value))} className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-500 dark:text-white text-right" />
                          </td>
                          <td className="px-4 py-3">
                            <input
                              type="text"
                              maxLength="1"
                              placeholder="T"
                              title="Isi T untuk kena PPN, kosongkan jika tanpa PPN"
                              value={item.tax_code || ''}
                              onChange={(e) => handleItemChange(item.id, 'tax_code', e.target.value.toUpperCase())}
                              className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-500 dark:text-white text-center font-bold"
                            />
                          </td>
                          <td className="px-4 py-3 text-center">
                            <button type="button" onClick={() => handleRemoveItemRow(item.id)} className="p-1.5 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-500 rounded-lg transition cursor-pointer" title="Hapus Baris">
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {formData.items.length > 0 && (
                <div className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 w-full md:w-1/2 ml-auto space-y-3">
                  <div className="flex justify-between items-center text-sm font-semibold text-slate-500 dark:text-slate-400">
                    <span>Sub Total:</span>
                    <span className="text-slate-700 dark:text-slate-200">Rp {formatRupiah(calculatedTotals.subTotal)}</span>
                  </div>
                  <div className="flex justify-between items-center text-sm font-semibold text-slate-500 dark:text-slate-400">
                    <div className="flex items-center gap-2">
                      <span>PPN (%):</span>
                      <select
                        value={formData.tax_percentage}
                        onChange={(e) => setFormData({...formData, tax_percentage: Number(e.target.value)})}
                        className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded px-2 py-1 outline-none text-xs"
                      >
                        <option value={11}>11%</option>
                        <option value={0}>0%</option>
                      </select>
                    </div>
                    <span className="text-slate-700 dark:text-slate-200">(+ Rp {formatRupiah(calculatedTotals.taxAmount)})</span>
                  </div>
                  <div className="border-t border-slate-200 dark:border-slate-700 pt-3 mt-1 flex justify-between items-center text-base font-bold">
                    <span className="text-slate-800 dark:text-slate-100">Grand Total:</span>
                    <span className="text-blue-600 dark:text-blue-400">Rp {formatRupiah(calculatedTotals.grandTotal)}</span>
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-3 pt-4 border-t border-slate-200 dark:border-slate-800 mt-6">
              <button type="button" onClick={() => setViewMode('list')} className="px-6 py-2.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl font-medium transition cursor-pointer">Batal</button>
              <button type="submit" disabled={savingSO} className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white px-6 py-2.5 rounded-xl font-medium shadow-lg shadow-blue-500/25 transition cursor-pointer">
                {savingSO ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                <span>{savingSO ? 'Menyimpan...' : 'Simpan Sales Order'}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-4">
      {/* Switcher Tab Daftar & History Per Bulan */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 bg-white dark:bg-slate-900 p-4 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('list')}
            className={`px-4 py-2 rounded-xl text-sm font-semibold flex items-center gap-2 transition cursor-pointer ${
              activeTab === 'list'
                ? 'bg-blue-600 text-white shadow'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
            }`}
          >
            <List className="h-4 w-4" />
            <span>Daftar Sales Order</span>
            <span className={`px-2 py-0.5 text-xs rounded-full ${activeTab === 'list' ? 'bg-black/20' : 'bg-slate-200 dark:bg-slate-700'}`}>
              {salesOrders.length}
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
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
            }`}
          >
            <History className="h-4 w-4" />
            <span>History Per Bulan</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              fetchSalesOrders(false);
              fetchMasterSettings();
            }}
            title="Refresh data dari server"
            className="p-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-xl transition cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${loadingSO ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={handleOpenAddForm}
            className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-5 py-2.5 rounded-xl text-sm font-semibold shadow-lg shadow-blue-500/25 transition cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Buat Sales Order (SO) Baru
          </button>
        </div>
      </div>

      {activeTab === 'list' ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800">
          <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  placeholder="Cari no. SO atau pelanggan..."
                  className="pl-10 pr-4 py-2.5 w-full sm:w-80 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 dark:text-slate-200"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
              </div>

              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-slate-400" />
                <select
                  value={monthFilter}
                  onChange={(e) => {
                    setMonthFilter(e.target.value);
                    pagination.setCurrentPage(1);
                  }}
                  className="px-3 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="ALL">Semua Bulan</option>
                  {availableMonthOptions.map((ymKey) => (
                    <option key={ymKey} value={ymKey}>
                      {formatMonthLabel(ymKey)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto min-h-[350px]">
            <table className="w-full text-left text-sm whitespace-nowrap">
              <thead className="bg-slate-50 dark:bg-slate-950/50 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800 text-xs uppercase font-semibold">
                <tr>
                  <th className="px-6 py-3.5">Tanggal</th>
                  <th className="px-6 py-3.5">No. SO</th>
                  <th className="px-6 py-3.5">Pelanggan</th>
                  <th className="px-6 py-3.5">No. PO Pelanggan</th>
                  <th className="px-6 py-3.5">Est. Tgl Kirim</th>
                  <th className="px-6 py-3.5">Salesman</th>
                  <th className="px-6 py-3.5">Status</th>
                  <th className="px-6 py-3.5 text-center">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                {loadingSO && salesOrders.length === 0 ? (
                  <tr>
                    <td colSpan="8" className="px-6 py-12 text-center text-slate-400">
                      <RefreshCw className="h-5 w-5 animate-spin inline mr-2" /> Memuat data Sales Order...
                    </td>
                  </tr>
                ) : pagination.paginatedItems.length === 0 ? (
                  <tr>
                    <td colSpan="8" className="px-6 py-12 text-center text-slate-400">
                      Tidak ada data Sales Order ditemukan.
                    </td>
                  </tr>
                ) : pagination.paginatedItems.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition relative">
                    <td className="px-6 py-4">{item.date || '-'}</td>
                    <td className="px-6 py-4 font-bold font-mono text-blue-600 dark:text-blue-400">{item.soNo || item.so_number}</td>
                    <td className="px-6 py-4 font-semibold text-slate-800 dark:text-slate-100">{item.customer || item.customer_name}</td>
                    <td className="px-6 py-4 text-blue-600 dark:text-blue-400 font-medium">{item.client_po_number || item.refPo || '-'}</td>
                    <td className="px-6 py-4">{item.estDate || item.est_delivery_date || '-'}</td>
                    <td className="px-6 py-4">{item.salesman || 'Administrator'}</td>
                    <td className="px-6 py-4">
                      <span className="px-2.5 py-1 rounded-full text-xs font-semibold flex items-center gap-1.5 w-max bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {item.status || 'Disetujui'}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-center relative">
                      <button
                        type="button"
                        onClick={() => setActiveMenuId(activeMenuId === item.id ? null : item.id)}
                        className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
                      >
                        <MoreVertical className="h-4 w-4 inline" />
                      </button>

                      {activeMenuId === item.id && (
                        <div className="absolute right-12 top-10 w-44 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl py-1.5 z-20 text-left">
                          <button
                            type="button"
                            onClick={() => handleConvertToDO(item)}
                            className="w-full px-4 py-2 text-xs font-medium flex items-center gap-2.5 hover:bg-blue-50 dark:hover:bg-blue-950/30 text-blue-600 dark:text-blue-400 cursor-pointer"
                          >
                            <Truck className="h-4 w-4" /> Proses ke DO
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenEditForm(item)}
                            className="w-full px-4 py-2 text-xs font-medium flex items-center gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                          >
                            <Edit3 className="h-4 w-4 text-blue-500" /> Edit SO
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePrint(item)}
                            className="w-full px-4 py-2 text-xs font-medium flex items-center gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                          >
                            <Printer className="h-4 w-4 text-emerald-500" /> Cetak Dokumen
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(item.id)}
                            className="w-full px-4 py-2 text-xs font-medium flex items-center gap-2.5 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-600 dark:text-rose-400 border-t border-slate-100 dark:border-slate-700 cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" /> Hapus SO
                          </button>
                        </div>
                      )}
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
        <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800 p-6 space-y-4">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                Catatan History Sales Order Per Bulan
              </h2>
              <p className="text-xs text-slate-500">
                Rekap pesanan penjualan otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk langsung membuka rinciannya.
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
                className="px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-xl text-sm font-semibold"
              >
                {availableYears.map((yr) => (
                  <option key={yr} value={yr}>{yr}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
            <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800">
              <thead className="bg-slate-50 dark:bg-slate-950/60">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-slate-500 uppercase">Periode Bulan</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-500 uppercase">Jumlah SO</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-500 uppercase">Total Qty Item</th>
                  <th className="px-6 py-3 text-right text-xs font-semibold text-slate-500 uppercase">Total Nilai Penjualan</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-500 uppercase">Catatan / Detail</th>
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
                            ? 'bg-indigo-50/70 dark:bg-indigo-950/30'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <td className="px-6 py-3.5 whitespace-nowrap text-sm font-semibold text-slate-900 dark:text-slate-100">
                          <div className="flex items-center gap-2">
                            <Calendar className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                            <span>{rec.label}</span>
                            {rec.isPastMonth ? (
                              <span className="px-2 py-0.5 text-[10px] rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                                Arsip Bulan Lalu
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 text-[10px] rounded bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                                Bulan Berjalan
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-slate-700 dark:text-slate-200 font-semibold">
                          {rec.totalSO} SO
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-slate-600 dark:text-slate-300">
                          {rec.totalItems.toLocaleString('id-ID')} Unit/Pcs
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-right text-sm font-bold text-blue-600 dark:text-blue-400">
                          Rp {formatRupiah(rec.totalAmount)}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedHistoryMonthKey(isSelected ? null : rec.key);
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 transition cursor-pointer"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            <span>{isSelected ? 'Tutup Rincian' : 'Lihat Rincian'}</span>
                            <ChevronRight className={`h-3.5 w-3.5 transition-transform ${isSelected ? 'rotate-90' : ''}`} />
                          </button>
                        </td>
                      </tr>

                      {isSelected && (
                        <tr>
                          <td colSpan={5} className="p-4 bg-slate-50 dark:bg-slate-950/60 border-t border-indigo-200 dark:border-indigo-900">
                            <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 shadow-xs">
                              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
                                <div>
                                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                                    Rincian Sales Order — {rec.label}
                                  </h3>
                                  <p className="text-xs text-slate-500">
                                    Total {rec.totalSO} pesanan • Total Nilai: Rp {formatRupiah(rec.totalAmount)}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setExpandedHistoryMonthKey(null)}
                                  className="text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800 cursor-pointer"
                                >
                                  Tutup
                                </button>
                              </div>

                              {rec.items.length === 0 ? (
                                <p className="text-sm text-slate-400 py-4 text-center">
                                  Tidak ada catatan Sales Order pada bulan {rec.label}.
                                </p>
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                                    <thead>
                                      <tr className="text-left text-xs uppercase text-slate-400">
                                        <th className="py-2 px-3">Tanggal</th>
                                        <th className="py-2 px-3">No. SO</th>
                                        <th className="py-2 px-3">Pelanggan</th>
                                        <th className="py-2 px-3">No. PO Pelanggan</th>
                                        <th className="py-2 px-3 text-right">Total</th>
                                        <th className="py-2 px-3 text-center">Aksi</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                      {rec.items.map((soItem, i) => (
                                        <tr key={soItem.id || i} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                          <td className="py-2 px-3 text-slate-500 whitespace-nowrap">{extractCleanDate(soItem)}</td>
                                          <td className="py-2 px-3 font-mono font-bold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                                            {soItem.soNo || soItem.so_number}
                                          </td>
                                          <td className="py-2 px-3 text-slate-700 dark:text-slate-200 font-medium">{soItem.customer || soItem.customer_name}</td>
                                          <td className="py-2 px-3 text-slate-500 text-xs">{soItem.client_po_number || soItem.refPo || '-'}</td>
                                          <td className="py-2 px-3 text-right font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                                            Rp {formatRupiah(calcSoGrandTotal(soItem))}
                                          </td>
                                          <td className="py-2 px-3 text-center whitespace-nowrap space-x-2">
                                            <button
                                              type="button"
                                              onClick={() => handleOpenEditForm(soItem)}
                                              className="text-blue-600 hover:text-blue-800 inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                            >
                                              <Edit3 className="h-3.5 w-3.5" /> Edit
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => handlePrint(soItem)}
                                              className="text-emerald-600 hover:text-emerald-800 inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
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