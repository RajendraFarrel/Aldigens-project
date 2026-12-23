import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Truck, Plus, ArrowLeft, Save, Trash2, Printer, Package, RefreshCw,
  Calendar, CheckCircle2, BadgeCheck, Factory, AlertTriangle, Wrench,
  List, History, ChevronRight, FileText
} from 'lucide-react';
import api, { approveDeliveryOrder } from '../services/api';
import logoPerusahaan from '../../LOGO ALDIGENS2.jpeg';
import { swalConfirm, swalError, swalToast } from '../utils/swal';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';

const DO_STORAGE_KEY = 'aldigens_delivery_orders';
const SO_STORAGE_KEY = 'aldigens_sales_orders';

const INACTIVE_DO_STATUSES = ['cancelled', 'batal', 'void', 'rejected'];
const CLOSED_SO_STATUSES = [
  'diproses do', 'terkirim', 'closed', 'selesai', 'shipped',
  'delivered', 'invoiced', 'batal', 'cancelled', 'do created'
];

const normKey = (val) => String(val ?? '').trim().toLowerCase();

const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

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

const PRINT_DO_STYLE = `
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; }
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

export default function DeliveryOrder() {
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  const [deliveryOrders, setDeliveryOrders] = useState(() => {
    try {
      const saved = JSON.parse(
        localStorage.getItem(DO_STORAGE_KEY) || localStorage.getItem('delivery_orders') || '[]'
      );
      return Array.isArray(saved) ? sortNewestDO(saved) : [];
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
  const [selectedDO, setSelectedDO] = useState(null);
  const [saving, setSaving] = useState(false);
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Menandai apakah nomor DO diubah manual agar tidak tertimpa sinkronisasi otomatis
  const isDoNoEditedRef = useRef(false);

  // Tab & Filter Bulan
  const [activeTab, setActiveTab] = useState('list'); // 'list' | 'history'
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
    if (monthFilter === 'ALL') return deliveryOrders;
    return deliveryOrders.filter((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      return ym?.key === monthFilter;
    });
  }, [deliveryOrders, monthFilter]);

  const pagination = usePagination(filteredDeliveryOrders, 10);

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
      const approvedCount = list.filter((d) => ['Approved', 'Delivered'].includes(d.status)).length;
      const totalQtySent = list.reduce(
        (sum, d) => sum + (d.items || []).reduce((s, it) => s + Number(it.qty_sent ?? it.qty ?? 0), 0),
        0
      );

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

  // Sinkronkan nomor DO otomatis saat daftar DO dari API selesai dimuat atau tanggal berubah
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

      const localSaved = JSON.parse(
        localStorage.getItem(DO_STORAGE_KEY) || localStorage.getItem('delivery_orders') || '[]'
      );
      const localMap = new Map(
        (Array.isArray(localSaved) ? localSaved : [])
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
    const items = [...formData.items];
    items[index][field] = field === 'qty_sent' ? Number(value) : value;
    setFormData({ ...formData, items });
  };

  const handleAddItem = () => {
    setFormData({
      ...formData,
      items: [...formData.items, { part_number: '', description: '', qty_sent: 1, unit: 'PCS', unit_price: 0, tax_code: '', notes: '' }],
    });
  };

  const handleRemoveItem = (index) => {
    setFormData({ ...formData, items: formData.items.filter((_, i) => i !== index) });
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

      const existing = JSON.parse(localStorage.getItem(DO_STORAGE_KEY) || '[]').filter(
        (d) => d.do_number !== createdDO.do_number
      );
      const updatedList = sortNewestDO([createdDO, ...existing]);
      localStorage.setItem(DO_STORAGE_KEY, JSON.stringify(updatedList));
      setDeliveryOrders(updatedList);

      // Sinkronkan status SO secara lokal agar langsung ter-filter di dropdown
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

  const statusBadge = (status) => {
    const map = {
      'Ready': 'bg-blue-50 text-blue-700 border-blue-200',
      'Shipped': 'bg-blue-50 text-blue-700 border-blue-200',
      'Waiting Production': 'bg-rose-50 text-rose-700 border-rose-200',
      'In Production': 'bg-amber-50 text-amber-700 border-amber-200',
      'Ready to Ship': 'bg-teal-50 text-teal-700 border-teal-200',
      'Approved': 'bg-emerald-50 text-emerald-700 border-emerald-200',
      'Delivered': 'bg-emerald-50 text-emerald-700 border-emerald-200',
      'Cancelled': 'bg-slate-800 text-slate-300 border-slate-700',
    };
    return map[status] || 'bg-slate-800 text-slate-300 border-slate-700';
  };

  const updateDoStatusLocally = (doNumber, newStatus) => {
    setDeliveryOrders((prev) =>
      prev.map((d) => (d.do_number === doNumber ? { ...d, status: newStatus } : d))
    );
    if (selectedDO && selectedDO.do_number === doNumber) {
      setSelectedDO((prev) => ({ ...prev, status: newStatus }));
    }
    const updatedLocal = JSON.parse(localStorage.getItem(DO_STORAGE_KEY) || '[]').map((d) =>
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

      const existingWO = JSON.parse(localStorage.getItem('aldigens_work_orders') || '[]');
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
        const foundInApi = (listRes.data?.data || listRes.data || []).find(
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

    const logoUrl = new URL(logoPerusahaan, window.location.origin).href;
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
    <div className="p-4 md:p-8 w-full max-w-full space-y-6">
      {!isCreating && !selectedDO && (
        <>
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-white p-6 rounded-2xl shadow-sm border border-slate-800">
            <div className="flex items-center gap-4">
              <div className="bg-orange-500 p-3 rounded-xl shadow">
                <Truck className="h-6 w-6 text-white" />
              </div>
              <div>
                <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">Delivery Order</h1>
                <p className="text-sm text-slate-500 mt-1">Terbitkan Surat Jalan dari SO untuk mengawal pengiriman fisik barang.</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => { fetchDOs(false); fetchSOs(); }}
                title="Refresh data dari server"
                className="p-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl transition cursor-pointer"
              >
                <RefreshCw className={`w-5 h-5 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => { resetForm(deliveryOrders); fetchDOs(true); fetchSOs(); setIsCreating(true); }}
                className="flex items-center gap-2 bg-orange-600 hover:bg-orange-700 text-white px-5 py-2.5 rounded-xl font-medium shadow-lg shadow-orange-500/20 transition-all cursor-pointer"
              >
                <Plus className="w-5 h-5" />
                <span>Buat Surat Jalan</span>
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
                    ? 'bg-orange-600 text-white shadow'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                <List className="h-4 w-4" />
                <span>Daftar Delivery Order</span>
                <span className={`px-2 py-0.5 text-xs rounded-full ${activeTab === 'list' ? 'bg-black/20' : 'bg-slate-200'}`}>
                  {deliveryOrders.length}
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
                  className="px-3 py-2 bg-slate-50 border border-slate-700 text-slate-700 rounded-xl text-sm outline-none focus:ring-2 focus:ring-orange-500"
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
        <div className="bg-red-50 border border-red-500/30 text-red-600 text-sm px-4 py-3 rounded-xl">{error}</div>
      )}

      {isCreating ? (
        <form onSubmit={handleSubmit} className="bg-white rounded-2xl shadow-sm border border-slate-800 p-8 space-y-8 w-full">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center border-b border-slate-800 pb-5 gap-4">
            <div className="flex items-center gap-4">
              <button type="button" onClick={() => setIsCreating(false)} className="p-2.5 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-600 transition cursor-pointer">
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div>
                <h2 className="text-xl font-bold text-slate-800">Formulir Delivery Order Baru</h2>
                <p className="text-sm text-slate-500">Isi sesuai format Surat Jalan (Pelanggan, Dikirim Ke, Reff PO, Gudang, dan Rincian Barang).</p>
              </div>
            </div>
            <button type="submit" disabled={saving} className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white px-6 py-2.5 rounded-xl font-medium shadow-lg shadow-emerald-500/20 transition cursor-pointer">
              {saving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>{saving ? 'Menyimpan...' : 'Simpan DO'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Referensi Sales Order <span className="text-red-500">*</span></label>
              <select
                required
                value={formData.sales_order_id}
                onChange={(e) => handleSelectSO(e.target.value)}
                className="w-full bg-slate-50 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-orange-500 transition cursor-pointer"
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
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">No. Delivery Order <span className="text-red-500">*</span></label>
              <input
                type="text"
                required
                placeholder="26120001"
                className="w-full bg-slate-50 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-orange-500 transition"
                value={formData.do_number}
                onChange={(e) => {
                  isDoNoEditedRef.current = true;
                  setFormData((prev) => ({ ...prev, do_number: e.target.value }));
                }}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Tanggal <span className="text-red-500">*</span></label>
              <input
                type="date"
                required
                className="w-full bg-slate-50 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-orange-500 transition"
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

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Reff PO No</label>
              <input
                type="text"
                placeholder="4600019767"
                className="w-full bg-slate-50 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-orange-500 transition"
                value={formData.ref_po}
                onChange={(e) => setFormData({ ...formData, ref_po: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Dikirim Oleh (No. Kendaraan / Kurir)</label>
              <input
                type="text"
                placeholder="B 1234 SZT"
                className="w-full bg-slate-50 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-orange-500 transition"
                value={formData.vehicle_number}
                onChange={(e) => setFormData({ ...formData, vehicle_number: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Gudang</label>
              <input
                type="text"
                list="warehouse-options"
                placeholder="GUDANG ELECTRICAL"
                className="w-full bg-slate-50 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-orange-500 transition"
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

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Pelanggan (Nama Perusahaan) <span className="text-red-500">*</span></label>
                <input
                  type="text"
                  required
                  placeholder="PT. UNITED TRACTORS Tbk"
                  className="w-full bg-slate-50 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-orange-500 transition"
                  value={formData.customer_name}
                  onChange={(e) => setFormData({ ...formData, customer_name: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Alamat Pelanggan</label>
                <textarea
                  rows={3}
                  placeholder={'Jl. Raya Bekasi Km.22\nCakung, Jakarta Timur\nJAKARTA 13910'}
                  className="w-full bg-slate-50 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-orange-500 transition"
                  value={formData.customer_address}
                  onChange={(e) => setFormData({ ...formData, customer_address: e.target.value })}
                />
              </div>
            </div>

            <div className="space-y-1.5 flex flex-col">
              <div className="flex justify-between items-center">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Dikirim Ke (Tujuan Pengiriman) <span className="text-red-500">*</span></label>
                <button
                  type="button"
                  onClick={() =>
                    setFormData((prev) => ({
                      ...prev,
                      delivery_address: [prev.customer_name, prev.customer_address].filter(Boolean).join('\n'),
                    }))
                  }
                  className="text-[11px] font-semibold text-orange-600 hover:underline cursor-pointer"
                >
                  Salin dari Pelanggan
                </button>
              </div>
              <textarea
                rows={6}
                required
                placeholder={'PT. UNITED TRACTORS Tbk\nJl. Raya Bekasi Km.22\nCakung, Jakarta Timur\nJAKARTA 13910 021-24579999'}
                className="w-full flex-1 bg-slate-50 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-orange-500 transition"
                value={formData.delivery_address}
                onChange={(e) => setFormData({ ...formData, delivery_address: e.target.value })}
              />
            </div>
          </div>

          <div className="space-y-4 pt-6 border-t border-slate-800">
            <div className="flex justify-between items-center">
              <h3 className="text-sm font-bold uppercase tracking-wider text-slate-700 flex items-center gap-2">
                <Package className="w-4 h-4 text-orange-500" /> Rincian Barang (Tanpa Harga)
              </h3>
              <button type="button" onClick={handleAddItem} className="flex items-center gap-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs px-4 py-2 rounded-xl transition cursor-pointer">
                <Plus className="w-4 h-4" /> Tambah Baris
              </button>
            </div>

            {formData.items.length === 0 ? (
              <p className="text-sm text-slate-400 bg-slate-50 border border-dashed border-slate-700 rounded-xl p-6 text-center">
                Pilih Sales Order di atas untuk memuat daftar barang secara otomatis.
              </p>
            ) : (
              <div className="space-y-3">
                {formData.items.map((item, index) => (
                  <div key={index} className="grid grid-cols-1 md:grid-cols-12 gap-3 bg-slate-50 p-4 rounded-2xl border border-slate-800 items-center">
                    <div className="md:col-span-3">
                      <label className="block text-[11px] font-bold text-slate-400 mb-1">KODE BARANG</label>
                      <input
                        type="text"
                        placeholder="A_FE6KG1PCE_KCME"
                        className="w-full bg-white border border-slate-700 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-orange-500"
                        value={item.part_number}
                        onChange={(e) => handleItemChange(index, 'part_number', e.target.value)}
                      />
                    </div>
                    <div className="md:col-span-4">
                      <label className="block text-[11px] font-bold text-slate-400 mb-1">NAMA BARANG <span className="text-red-500">*</span></label>
                      <input
                        type="text"
                        required
                        placeholder="FIRE EXTINGUISHER 6 KG 1 PCS"
                        className="w-full bg-white border border-slate-700 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-orange-500"
                        value={item.description}
                        onChange={(e) => handleItemChange(index, 'description', e.target.value)}
                      />
                    </div>
                    <div className="md:col-span-1">
                      <label className="block text-[11px] font-bold text-slate-400 mb-1">QTY</label>
                      <input
                        type="number"
                        min="1"
                        required
                        className="w-full bg-white border border-slate-700 rounded-xl px-2 py-2 text-sm outline-none focus:ring-2 focus:ring-orange-500 text-center"
                        value={item.qty_sent}
                        onChange={(e) => handleItemChange(index, 'qty_sent', e.target.value)}
                      />
                    </div>
                    <div className="md:col-span-1">
                      <label className="block text-[11px] font-bold text-slate-400 mb-1">SATUAN</label>
                      <input
                        type="text"
                        placeholder="SET"
                        className="w-full bg-white border border-slate-700 rounded-xl px-2 py-2 text-sm outline-none focus:ring-2 focus:ring-orange-500 text-center uppercase"
                        value={item.unit}
                        onChange={(e) => handleItemChange(index, 'unit', e.target.value)}
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block text-[11px] font-bold text-slate-400 mb-1">KETERANGAN ITEM</label>
                      <input
                        type="text"
                        placeholder="Opsional"
                        className="w-full bg-white border border-slate-700 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-orange-500"
                        value={item.notes || ''}
                        onChange={(e) => handleItemChange(index, 'notes', e.target.value)}
                      />
                    </div>
                    <div className="md:col-span-1 text-right">
                      {formData.items.length > 1 && (
                        <button type="button" onClick={() => handleRemoveItem(index)} className="p-2 text-rose-500 hover:bg-rose-500/10 rounded-xl transition cursor-pointer mt-4 md:mt-4">
                          <Trash2 className="w-5 h-5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-1.5 pt-4 border-t border-slate-800">
            <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Keterangan (Kotak Catatan Bawah Surat Jalan)</label>
            <textarea
              rows={2}
              placeholder="Contoh: SPK 1X GD535 SN J10450"
              className="w-full bg-slate-50 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-orange-500 transition"
              value={formData.notes}
              onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
            />
          </div>
        </form>
      ) : selectedDO ? (
        <div className="bg-white rounded-2xl shadow-sm border border-slate-800 p-8 space-y-8 w-full">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center border-b border-slate-800 pb-5 gap-4">
            <div className="flex items-center gap-4">
              <button type="button" onClick={() => setSelectedDO(null)} className="p-2.5 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-600 transition cursor-pointer">
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div>
                <h2 className="text-2xl font-black text-slate-800 tracking-tight">Delivery Order: {selectedDO.do_number}</h2>
                <p className="text-sm text-slate-500 flex items-center gap-1.5 mt-1">
                  <Calendar className="w-4 h-4" /> {formatDate(selectedDO.do_date)}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <span className={`px-4 py-2 rounded-xl text-sm font-bold border ${statusBadge(selectedDO.status)}`}>
                {selectedDO.status}
              </span>

              {selectedDO.status === 'Waiting Production' && (
                <button
                  type="button"
                  onClick={() => handleCreateWO(selectedDO)}
                  className="flex items-center gap-2 bg-rose-600 hover:bg-rose-700 text-white px-5 py-2.5 rounded-xl font-medium transition cursor-pointer shadow-lg shadow-rose-500/20"
                >
                  <Factory className="w-4 h-4" /> Buat Work Order (WO)
                </button>
              )}

              {selectedDO.status === 'In Production' && (
                <>
                  <button type="button" disabled className="flex items-center gap-2 bg-amber-100 text-amber-700 px-5 py-2.5 rounded-xl font-medium cursor-not-allowed">
                    <Wrench className="w-4 h-4" /> Sedang Dirakit...
                  </button>
                  <button
                    type="button"
                    onClick={() => simulateProductionFinish(selectedDO)}
                    className="flex items-center gap-2 bg-slate-800 hover:bg-slate-900 text-white px-3 py-2.5 rounded-xl text-xs font-medium transition cursor-pointer"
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
                  className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-5 py-2.5 rounded-xl font-medium transition cursor-pointer"
                >
                  <BadgeCheck className="w-4 h-4" /> {approving ? 'Memproses...' : 'Approve DO'}
                </button>
              )}

              <button
                type="button"
                onClick={() => printSuratJalan(selectedDO)}
                className="flex items-center gap-2 bg-slate-900 hover:bg-slate-800 text-white px-5 py-2.5 rounded-xl font-medium transition cursor-pointer"
              >
                <Printer className="w-4 h-4" /> Cetak Delivery Order
              </button>
            </div>
          </div>

          {selectedDO.status === 'Waiting Production' && (
            <div className="bg-rose-50 border border-rose-500/30 text-rose-800 p-4 rounded-xl flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-600 mt-0.5 flex-shrink-0" />
              <div>
                <h4 className="font-bold text-sm">Stok Gudang Tidak Mencukupi!</h4>
                <p className="text-xs mt-1 text-rose-700">Delivery Order ini ditahan sementara. Silakan terbitkan Work Order (WO) agar bagian pabrik segera memproduksi barang pesanan ini.</p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 bg-slate-50 p-6 rounded-2xl border border-slate-800">
            <div>
              <p className="text-[11px] font-bold text-slate-400 mb-1.5 uppercase tracking-wider">Pelanggan</p>
              <p className="font-bold text-slate-800">{selectedDO.customer_name}</p>
              <p className="text-xs text-slate-600 whitespace-pre-line mt-1">{selectedDO.customer_address || '-'}</p>
            </div>
            <div>
              <p className="text-[11px] font-bold text-slate-400 mb-1.5 uppercase tracking-wider">Dikirim Ke</p>
              <p className="text-xs font-medium text-slate-800 whitespace-pre-line">{selectedDO.delivery_address || '-'}</p>
            </div>
            <div className="space-y-2">
              <div>
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Reff PO No / Ref. SO</p>
                <p className="font-bold text-orange-600 text-sm">{selectedDO.ref_po || '-'} <span className="text-slate-400 font-normal">({selectedDO.so_number || '-'})</span></p>
              </div>
              <div>
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Dikirim Oleh / Gudang</p>
                <p className="font-semibold text-slate-800 text-sm">{selectedDO.vehicle_number || selectedDO.driver_name || '-'} — {selectedDO.warehouse || '-'}</p>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-800 rounded-2xl">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-800 text-slate-500 text-[11px] uppercase tracking-wider">
                  <th className="p-4 font-bold w-14 text-center">No.</th>
                  <th className="p-4 font-bold w-48">Kode Barang</th>
                  <th className="p-4 font-bold">Nama Barang</th>
                  <th className="p-4 font-bold text-center w-32">Qty</th>
                  <th className="p-4 font-bold w-56">Keterangan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {(selectedDO.items || []).length === 0 ? (
                  <tr><td colSpan="5" className="p-12 text-center text-sm text-slate-400">Tidak ada item pengiriman.</td></tr>
                ) : selectedDO.items.map((it, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/50 transition">
                    <td className="p-4 text-sm text-center font-semibold text-slate-500">{idx + 1}</td>
                    <td className="p-4 text-sm font-semibold text-slate-700">{it.part_number || '-'}</td>
                    <td className="p-4 text-sm font-medium text-slate-700">{it.description}</td>
                    <td className="p-4 text-sm text-center font-bold text-slate-800">{it.qty_sent} {it.unit || 'PCS'}</td>
                    <td className="p-4 text-sm text-slate-600">{it.notes || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {selectedDO.notes && (
            <div className="bg-slate-50 p-4 rounded-xl border border-slate-800">
              <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">Keterangan</p>
              <p className="text-sm font-medium text-slate-700 whitespace-pre-line">{selectedDO.notes}</p>
            </div>
          )}
        </div>
      ) : activeTab === 'list' ? (
        <div className="bg-white rounded-2xl shadow-sm border border-slate-800 overflow-hidden w-full">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 text-slate-500 text-[11px] uppercase tracking-wider border-b border-slate-800">
                  <th className="p-5 font-bold">No. DO</th>
                  <th className="p-5 font-bold">Pelanggan</th>
                  <th className="p-5 font-bold">Ref. SO</th>
                  <th className="p-5 font-bold text-orange-600">Reff PO No</th>
                  <th className="p-5 font-bold">Tanggal</th>
                  <th className="p-5 font-bold text-center">Status</th>
                  <th className="p-5 font-bold text-center">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {loading && deliveryOrders.length === 0 ? (
                  <tr><td colSpan="7" className="text-center p-12 text-slate-400 text-sm">
                    <RefreshCw className="h-5 w-5 animate-spin inline mr-2" /> Memuat data...
                  </td></tr>
                ) : filteredDeliveryOrders.length === 0 ? (
                  <tr><td colSpan="7" className="text-center p-16 text-slate-400 text-sm">
                    <div className="flex flex-col items-center justify-center space-y-3">
                      <Truck className="w-12 h-12 text-slate-500" />
                      <p className="font-medium">Belum ada Surat Jalan yang diterbitkan.</p>
                    </div>
                  </td></tr>
                ) : pagination.paginatedItems.map((d, index) => (
                  <tr key={d.id || index} className="hover:bg-slate-50/80 transition text-sm">
                    <td className="p-5 font-bold text-slate-800">{d.do_number}</td>
                    <td className="p-5 text-slate-700 font-medium">{d.customer_name}</td>
                    <td className="p-5 text-slate-500">{d.so_number || '-'}</td>
                    <td className="p-5 text-orange-600 font-medium">{d.ref_po || '-'}</td>
                    <td className="p-5 text-slate-500">{formatDate(d.do_date)}</td>
                    <td className="p-5 text-center">
                      <span className={`px-3 py-1 rounded-full text-[11px] font-bold border ${statusBadge(d.status)}`}>{d.status}</span>
                    </td>
                    <td className="p-5 text-center space-x-2 whitespace-nowrap">
                      <button type="button" onClick={() => setSelectedDO(d)} className="text-orange-600 hover:text-white font-semibold text-xs bg-orange-50 hover:bg-orange-600 px-4 py-2 rounded-xl transition-all cursor-pointer">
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
                Catatan History Delivery Order Per Bulan
              </h2>
              <p className="text-xs text-slate-500">
                Rekap surat jalan otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk langsung membuka rinciannya.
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
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-500 uppercase">Jumlah DO</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-500 uppercase">Approved / Delivered</th>
                  <th className="px-6 py-3 text-right text-xs font-semibold text-slate-500 uppercase">Total Qty Dikirim</th>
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
                            <Calendar className="h-4 w-4 text-orange-600" />
                            <span>{rec.label}</span>
                            {rec.isPastMonth ? (
                              <span className="px-2 py-0.5 text-[10px] rounded bg-slate-100 text-slate-600 border border-slate-700">
                                Arsip Bulan Lalu
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 text-[10px] rounded bg-orange-50 text-orange-700 border border-orange-500/30">
                                Bulan Berjalan
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-slate-700 font-semibold">
                          {rec.totalDO} DO
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-emerald-600 font-semibold">
                          {rec.approvedCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-right text-sm font-bold text-slate-800">
                          {rec.totalQtySent.toLocaleString('id-ID')} Unit/Pcs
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
                                    Rincian Delivery Order — {rec.label}
                                  </h3>
                                  <p className="text-xs text-slate-500">
                                    Total {rec.totalDO} surat jalan • Total Qty Dikirim: {rec.totalQtySent.toLocaleString('id-ID')} Unit/Pcs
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
                                  Tidak ada catatan Delivery Order pada bulan {rec.label}.
                                </p>
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="min-w-full divide-y divide-slate-800 text-sm">
                                    <thead>
                                      <tr className="text-left text-xs uppercase text-slate-400 border-b border-slate-800">
                                        <th className="py-2 px-3">Tanggal</th>
                                        <th className="py-2 px-3">No. DO</th>
                                        <th className="py-2 px-3">Pelanggan</th>
                                        <th className="py-2 px-3">Ref. SO / PO</th>
                                        <th className="py-2 px-3 text-center">Status</th>
                                        <th className="py-2 px-3 text-center">Aksi</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-800">
                                      {rec.items.map((dItem, i) => (
                                        <tr key={dItem.id || i} className="hover:bg-slate-50">
                                          <td className="py-2 px-3 text-slate-500 whitespace-nowrap">{extractCleanDate(dItem)}</td>
                                          <td className="py-2 px-3 font-bold text-slate-800 whitespace-nowrap">
                                            {dItem.do_number}
                                          </td>
                                          <td className="py-2 px-3 text-slate-700 font-medium">{dItem.customer_name}</td>
                                          <td className="py-2 px-3 text-slate-500 text-xs">
                                            {dItem.so_number || '-'} / {dItem.ref_po || '-'}
                                          </td>
                                          <td className="py-2 px-3 text-center whitespace-nowrap">
                                            <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${statusBadge(dItem.status)}`}>
                                              {dItem.status}
                                            </span>
                                          </td>
                                          <td className="py-2 px-3 text-center whitespace-nowrap space-x-2">
                                            <button
                                              type="button"
                                              onClick={() => setSelectedDO(dItem)}
                                              className="text-orange-600 hover:text-orange-800 inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                            >
                                              Detail
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => printSuratJalan(dItem)}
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