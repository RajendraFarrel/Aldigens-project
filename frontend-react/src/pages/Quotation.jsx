import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  FileSignature, Plus, ArrowLeft, Save, Trash2, Printer, CheckCircle2, RefreshCw, Calendar, Package, ArrowRightCircle, XCircle,
  List, History, ChevronRight, FileText
} from 'lucide-react';
import api, { getProducts, getCustomers, getCustomerPartNumbers } from '../services/api';
import { swalError, swalToast } from '../utils/swal';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';
import logoAldigens from '../../LOGO ALDIGENS2.jpeg';

const QUOTATION_STORAGE_KEY = 'aldigens_quotations';

const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

const isValidDbId = (id) => {
  const num = Number(id);
  return Number.isInteger(num) && num > 0 && num < 2147483647;
};

const extractCleanDate = (item) => {
  const raw = String(item?.date || item?.quotation_date || item?.created_at || '');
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

const calcQuotationGrandTotal = (q) => {
  if (q.grand_total != null && Number(q.grand_total) > 0) return Number(q.grand_total);
  const sub = (q.items || []).reduce((acc, curr) => acc + (Number(curr.qty || 0) * Number(curr.unit_price || 0)), 0);
  const taxPct = q.tax_percentage ?? 11;
  return sub * (1 + taxPct / 100);
};

const normalizeQuotationRecord = (q = {}) => {
  const cleanDate = extractCleanDate(q) || new Date().toISOString().split('T')[0];
  const rawItems = Array.isArray(q.items) ? q.items : [];
  const items = rawItems.map((it, idx) => {
    const qty = Number(it.qty ?? 1);
    const unitPrice = Number(it.unit_price ?? it.price ?? 0);
    return {
      ...it,
      id: it.id ?? Date.now() + idx,
      part_number: it.part_number ?? it.code ?? '-',
      description: it.description ?? it.name ?? '-',
      qty,
      unit: it.unit ?? 'SET',
      unit_price: unitPrice,
      amount: Number(it.amount ?? qty * unitPrice),
    };
  });

  return {
    ...q,
    id: q.id ?? `qt-${Date.now()}`,
    quotation_number: q.quotation_number ?? '-',
    date: cleanDate,
    valid_until: q.valid_until ? extractCleanDate({ date: q.valid_until }) : '',
    customer_name: q.customer_name ?? '-',
    customer_address: q.customer_address ?? '-',
    attention_person: q.attention_person ?? '-',
    subject: q.subject ?? 'FABRICATION',
    model_unit: q.model_unit ?? 'SY215H',
    admin_sales: q.admin_sales ?? 'Diah Ayu Komala',
    status: q.status ?? 'Pending',
    tax_percentage: Number(q.tax_percentage ?? 11),
    sub_total: Number(q.sub_total ?? 0),
    tax_amount: Number(q.tax_amount ?? 0),
    grand_total: calcQuotationGrandTotal({ ...q, items }),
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
    font-family: Arial, Helvetica, sans-serif;
    font-size: 11px;
    color: #000;
    padding: 15mm;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .header-table { width: 100%; border-bottom: 2px solid #000; padding-bottom: 8px; margin-bottom: 12px; }
  .logo-area { width: 60%; vertical-align: top; }
  .company-address { font-size: 9px; line-height: 1.3; color: #333; margin-top: 4px; }
  .title-area { width: 40%; text-align: right; vertical-align: top; }
  .doc-title { font-size: 18px; font-weight: bold; margin: 0 0 4px 0; letter-spacing: 0.5px; }
  .info-box-table { width: 100%; margin-bottom: 12px; border: 1px solid #000; border-collapse: collapse; }
  .info-box-table td { padding: 6px 8px; vertical-align: top; width: 50%; border: 1px solid #000; font-size: 10px; }
  .items-table { width: 100%; border-collapse: collapse; margin-bottom: 15px; border: 1px solid #000; }
  .items-table th,
  .items-table td { border: 1px solid #000; padding: 6px; font-size: 10px; }
  .items-table th { background-color: #e2e8f0; text-align: center; font-weight: bold; }
  .summary-table { width: 40%; float: right; font-size: 10px; border-collapse: collapse; border: 1px solid #000; }
  .summary-table td { padding: 5px; border: 1px solid #000; }
  .summary-table .total-row { background-color: #e2e8f0; font-size: 12px; font-weight: bold; }
  .sign-container { margin-top: 70px; clear: both; page-break-inside: avoid; }
  .sign-table { width: 100%; text-align: center; font-size: 10px; }
  .sign-box { height: 60px; }
`;

function buildQuotationHtml(qData, logoUrl = '') {
  const itemsList = qData.items || [];
  const printSubTotal = itemsList.reduce((acc, curr) => acc + (Number(curr.qty) * Number(curr.unit_price || 0)), 0);
  const printTaxRate = qData.tax_percentage !== undefined ? (qData.tax_percentage / 100) : 0.11;
  const printTaxAmount = printSubTotal * printTaxRate;
  const printGrandTotal = printSubTotal + printTaxAmount;
  const printTaxLabel = qData.tax_percentage !== undefined ? qData.tax_percentage : 11;

  const rows = itemsList.map((it, i) => `
    <tr>
      <td align="center">${i + 1}</td>
      <td align="center">${escapeHtml(it.part_number || '-')}</td>
      <td>${escapeHtml(it.description || '-')}</td>
      <td align="center">${it.qty}</td>
      <td align="center">${escapeHtml(it.unit || 'SET')}</td>
      <td align="right">${Number(it.unit_price || 0).toLocaleString('id-ID')}</td>
      <td align="right">${(Number(it.qty) * Number(it.unit_price || 0)).toLocaleString('id-ID')}</td>
    </tr>`).join('');

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Quotation - ${escapeHtml(qData.quotation_number || '-')}</title>
  <style>${QUOTATION_PRINT_STYLE}</style>
</head>
<body>
  <table class="header-table">
    <tr>
      <td class="logo-area">
        <div style="margin-bottom: 3px;">
          <img class="logo" src="${escapeHtml(logoUrl)}" alt="Logo" style="height: 45px; border-radius: 4px;" onerror="this.style.display='none'" />
        </div>
        <div class="company-address">
          Ruko Bekasi Mas Blok C No. 25, Jl. Jend. A. Yani, Margajaya, Bekasi Selatan<br/>
          Phone : (021) 89459445 | Email : aldigensppersada@gmail.com
        </div>
      </td>
      <td class="title-area">
        <div class="doc-title">QUOTATION</div>
        <div><strong>Reff :</strong> ${escapeHtml(qData.quotation_number || '-')}</div>
      </td>
    </tr>
  </table>

  <table class="info-box-table">
    <tr>
      <td>
        <strong>To :</strong><br/>
        <span style="font-size: 12px; font-weight: bold;">${escapeHtml(qData.customer_name || '-')}</span><br/>
        <span>${escapeHtml(qData.customer_address || '-')}</span><br/><br/>
        <span style="display:inline-block;"><strong>Up :</strong> ${escapeHtml(qData.attention_person || '-')}</span>
      </td>
      <td style="vertical-align: middle; padding: 0;">
        <table style="width: 100%; font-size: 10px; border-collapse: collapse;">
          <tr><td style="width: 35%; padding: 4px 8px; border-bottom: 1px solid #000; border-right: 1px solid #000;"><strong>Date</strong></td><td style="padding: 4px 8px; border-bottom: 1px solid #000;">${escapeHtml(qData.date || '-')}</td></tr>
          <tr><td style="width: 35%; padding: 4px 8px; border-bottom: 1px solid #000; border-right: 1px solid #000;"><strong>Valid Until</strong></td><td style="padding: 4px 8px; border-bottom: 1px solid #000;">${escapeHtml(qData.valid_until || '-')}</td></tr>
          <tr><td style="width: 35%; padding: 4px 8px; border-bottom: 1px solid #000; border-right: 1px solid #000;"><strong>Model Unit</strong></td><td style="padding: 4px 8px; border-bottom: 1px solid #000;">${escapeHtml(qData.model_unit || 'SY215H')}</td></tr>
          <tr><td style="width: 35%; padding: 4px 8px; border-bottom: 1px solid #000; border-right: 1px solid #000;"><strong>Admin Sales</strong></td><td style="padding: 4px 8px; border-bottom: 1px solid #000;">${escapeHtml(qData.admin_sales || 'Diah Ayu Komala')}</td></tr>
          <tr><td style="width: 35%; padding: 4px 8px; border-right: 1px solid #000;"><strong>Currency</strong></td><td style="padding: 4px 8px;">IDR (Rupiah)</td></tr>
        </table>
      </td>
    </tr>
  </table>

  <div style="font-size: 10px; margin-bottom: 8px;">
    <strong>Subject :</strong> ${escapeHtml(qData.subject || 'FABRICATION')}
  </div>

  <table class="items-table">
    <thead>
      <tr>
        <th style="width: 5%;">NO.</th>
        <th style="width: 20%;">PART NUMBER</th>
        <th style="width: 35%;">DESCRIPTION</th>
        <th style="width: 8%;">QTY</th>
        <th style="width: 7%;">UNIT</th>
        <th style="width: 12%;">UNIT PRICE</th>
        <th style="width: 13%;">AMOUNT</th>
      </tr>
    </thead>
    <tbody>
      ${rows || '<tr><td colspan="7" align="center">Tidak ada item</td></tr>'}
    </tbody>
  </table>

  <div style="display: flex; justify-content: space-between; width: 100%;">
    <div style="width: 55%; font-size: 9px; line-height: 1.4; padding-right: 15px;">
      <strong>GENERAL SALES TERMS & CONDITION:</strong><br/>
      - Place of Delivery: Franco Jakarta<br/>
      - Terms of Delivery: Indent 3-5 days<br/>
      - Terms of Payment: Full payment 30 days after invoice received<br/>
      - Terms of Warranty: 1 Year<br/>
      <em>* Harga di atas sudah termasuk PPN ${printTaxLabel}%.<br/>* Pembayaran ditransfer ke rekening PT. Aldigens Putera Persada.</em>
    </div>

    <table class="summary-table">
      <tr>
        <td><strong>Total</strong></td>
        <td align="right">${printSubTotal.toLocaleString('id-ID')}</td>
      </tr>
      <tr>
        <td><strong>PPN ${printTaxLabel}%</strong></td>
        <td align="right">${printTaxAmount.toLocaleString('id-ID')}</td>
      </tr>
      <tr class="total-row">
        <td>Grand Total</td>
        <td align="right">IDR ${printGrandTotal.toLocaleString('id-ID')}</td>
      </tr>
    </table>
  </div>

  <div class="sign-container">
    <table class="sign-table">
      <tr>
        <td style="width: 50%;">
          Disetujui Oleh,<br/>
          <div class="sign-box"></div>
          <strong>( ${escapeHtml(qData.customer_name || 'CUSTOMER')} )</strong><br/>
          <span style="font-size: 8px; color: #666;">Tanda Tangan & Cap Perusahaan</span>
        </td>
        <td style="width: 50%;">
          Hormat Kami,<br/>
          <div class="sign-box"></div>
          <strong>PT. ALDIGENS PUTERA PERSADA</strong><br/><br/>
          <strong>( ${escapeHtml(qData.admin_sales || 'Diah Ayu Komala')} )</strong><br/>
          <span style="font-size: 8px; color: #666;">Admin Sales</span>
        </td>
      </tr>
    </table>
  </div>
</body>
</html>`;
}

export default function Quotation() {
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  const [quotations, setQuotations] = useState(() =>
    readCache([QUOTATION_STORAGE_KEY]).map(normalizeQuotationRecord)
  );
  const [masterProducts, setMasterProducts] = useState(() => readCache(['aldigens_products_cache']));
  const [masterCustomers, setMasterCustomers] = useState(() => readCache(['aldigens_master_customers', 'customers']));
  const [customerParts, setCustomerParts] = useState(() => readCache(['aldigens_customer_parts', 'customer_part_numbers']));
  const [isCreating, setIsCreating] = useState(false);
  const [selectedQuotation, setSelectedQuotation] = useState(null);
  const [saving, setSaving] = useState(false);
  const [loadingQuotations, setLoadingQuotations] = useState(false);
  const [processingId, setProcessingId] = useState(null);
  const [successMsg, setSuccessMsg] = useState('');
  const [loadingProducts, setLoadingProducts] = useState(false);

  // Tab & Filter Bulan
  const [activeTab, setActiveTab] = useState('list'); // 'list' | 'history'
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [selectedHistoryYear, setSelectedHistoryYear] = useState(currentYear);
  const [expandedHistoryMonthKey, setExpandedHistoryMonthKey] = useState(null);

  // State PPN
  const [taxPercentage, setTaxPercentage] = useState(11);

  const fetchQuotations = useCallback(async (silent = false) => {
    if (!silent) setLoadingQuotations(true);
    try {
      const res = await api.get('/quotations', { timeout: 8000 });
      const rawData = res.data?.data?.data || res.data?.data || res.data || [];
      const apiList = Array.isArray(rawData) ? rawData.map(normalizeQuotationRecord) : [];

      setQuotations((prevLocal) => {
        const map = new Map();
        apiList.forEach((q) => {
          const key = q.quotation_number || q.id;
          if (key) map.set(key, q);
        });
        prevLocal.forEach((localQ) => {
          const key = localQ.quotation_number || localQ.id;
          if (key && !map.has(key) && !isValidDbId(localQ.id)) {
            map.set(key, localQ);
          }
        });
        const merged = Array.from(map.values());
        localStorage.setItem(QUOTATION_STORAGE_KEY, JSON.stringify(merged));
        return merged;
      });
    } catch (err) {
      console.error('Gagal memuat Quotation dari server:', err.response?.data || err.message);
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
    if (monthFilter === 'ALL') return quotations;
    return quotations.filter((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      return ym?.key === monthFilter;
    });
  }, [quotations, monthFilter]);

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

  const [formData, setFormData] = useState({
    quotation_number: `AQ-${Math.floor(10000000 + Math.random() * 90000000)}`,
    date: new Date().toISOString().split('T')[0],
    valid_until: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
    customer_name: '',
    customer_address: '',
    attention_person: '',
    subject: 'FABRICATION',
    model_unit: 'SY215H',
    admin_sales: 'Diah Ayu Komala',
    items: [],
  });

  // Kalkulasi Real-time
  const subTotal = formData.items.reduce((acc, curr) => acc + (Number(curr.qty || 1) * Number(curr.unit_price || 0)), 0);
  const taxAmount = subTotal * (taxPercentage / 100);
  const grandTotal = subTotal + taxAmount;

  useEffect(() => {
    let active = true;
    fetchQuotations();

    const syncMasterData = async () => {
      try {
        const res = await getCustomers();
        let dataCust = res.data?.data || res.data || [];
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
        let parts = res.data?.data || res.data || [];
        if (!Array.isArray(parts)) parts = Object.values(parts);
        if (active && parts.length > 0) {
          setCustomerParts(parts);
          localStorage.setItem('aldigens_customer_parts', JSON.stringify(parts));
        }
      } catch {
        // gunakan cache yang sudah dimuat di state
      }

      if (masterProducts.length === 0 && active) setLoadingProducts(true);
      try {
        const res = await getProducts('');
        const dataProducts = res.data?.data || res.data || [];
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
  }, [fetchQuotations]);

  const handleCustomerChange = (customerName) => {
    const selectedCust = masterCustomers.find(c => (c.customer_name || c.name) === customerName);

    setFormData({
      ...formData,
      customer_name: customerName,
      customer_address: selectedCust?.customer_address || selectedCust?.address || formData.customer_address,
      attention_person: selectedCust?.attention_person || selectedCust?.pic || selectedCust?.contact_person || selectedCust?.phone || formData.attention_person,
      items: []
    });
  };

  const getFilteredProductsForCustomer = () => {
    if (!formData.customer_name) return [];

    let filteredParts = customerParts.filter(cp => {
      const cpName = cp.customer_name || (cp.customer && cp.customer.customer_name) || cp.customer || '';
      return String(cpName).toLowerCase() === String(formData.customer_name).toLowerCase();
    });

    if (filteredParts.length === 0) {
      const selectedCust = masterCustomers.find(c => (c.customer_name || c.name) === formData.customer_name);
      if (selectedCust) {
        filteredParts = selectedCust.part_numbers || selectedCust.customer_part_numbers || selectedCust.items || [];
      }
    }

    const sourceList = filteredParts.length > 0 ? filteredParts : masterProducts;

    return sourceList.map(p => ({
      ...p,
      _part_number: p.part_number || p.part_no || p.product_code || p.code || p.item_code || '',
      _description: p.item_description || p.description || p.part_name || p.name || '',
      _price: p.harga_jual || p.price || p.unit_price || p.selling_price || 0,
      _unit: p.unit || 'SET'
    }));
  };

  const handleItemChange = (index, field, value) => {
    const items = [...formData.items];
    items[index][field] = value;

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

    setFormData({ ...formData, items });
  };

  const handleAddItem = () => {
    if (!formData.customer_name) {
      swalError('Peringatan', 'Silakan pilih Customer terlebih dahulu sebelum menambah barang.');
      return;
    }
    setFormData({
      ...formData,
      items: [...formData.items, { part_number: '', description: '', qty: 1, unit: 'SET', unit_price: 0 }],
    });
  };

  const handleRemoveItem = (index) => {
    setFormData({ ...formData, items: formData.items.filter((_, i) => i !== index) });
  };

  const resetForm = () => {
    setFormData({
      quotation_number: `AQ-${Math.floor(10000000 + Math.random() * 90000000)}`,
      date: new Date().toISOString().split('T')[0],
      valid_until: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
      customer_name: '',
      customer_address: '',
      attention_person: '',
      subject: 'FABRICATION',
      model_unit: 'SY215H',
      admin_sales: 'Diah Ayu Komala',
      items: [],
    });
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
      currency: 'IDR',
      place_of_delivery: 'Franco Jakarta',
      terms_of_delivery: 'Indent 3-5 days',
      terms_of_warranty: '1 Year',
      status: 'Pending',
      tax_percentage: taxPercentage,
      sub_total: subTotal,
      tax_amount: taxAmount,
      grand_total: grandTotal,
      items: itemsPayload,
    };

    try {
      const res = await api.post('/quotations', apiPayload, { timeout: 10000 });
      const savedData = res.data?.data || res.data || { id: Date.now(), ...apiPayload };
      const normSaved = normalizeQuotationRecord({
        ...apiPayload,
        ...savedData,
        valid_until: savedData.valid_until || formData.valid_until,
        items: Array.isArray(savedData.items) && savedData.items.length > 0 ? savedData.items : itemsPayload,
      });

      const updatedList = [normSaved, ...quotations.filter((q) => q.quotation_number !== normSaved.quotation_number)];
      setQuotations(updatedList);
      localStorage.setItem(QUOTATION_STORAGE_KEY, JSON.stringify(updatedList));

      setSuccessMsg('Quotation berhasil disimpan ke database!');
      swalToast('Quotation berhasil disimpan', 'success');
      fetchQuotations(true);
      setIsCreating(false);
      resetForm();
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
    e.stopPropagation();
    const uniqueKey = q.id || q.quotation_number;
    setProcessingId(uniqueKey);

    try {
      // 1. Update status Quotation di database backend
      if (isValidDbId(q.id)) {
        await api.put(`/quotations/${q.id}`, { status: newStatus }, { timeout: 8000 });
      }

      // 2. Jika Deal, langsung buat Sales Order di backend /sales-orders
      if (newStatus === 'Deal') {
        let existingSOs = [];
        try {
          const soRes = await api.get('/sales-orders', { timeout: 8000 });
          const rawSO = soRes.data?.data?.data || soRes.data?.data || soRes.data || [];
          if (Array.isArray(rawSO)) existingSOs = rawSO;
        } catch {
          existingSOs = JSON.parse(localStorage.getItem('aldigens_sales_orders') || '[]');
        }

        const newSoNumber = generateNextSoNumber(existingSOs);
        const todayStr = new Date().toISOString().split('T')[0];
        const hasTax = Number(q.tax_amount || 0) > 0;
        const taxCodeDefault = hasTax ? 'T' : '';

        const soPayload = {
          quotation_id: isValidDbId(q.id) ? Number(q.id) : null,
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
          sub_total: Number(q.sub_total || 0),
          tax_percentage: hasTax ? Number(q.tax_percentage ?? 11) : 0,
          tax_amount: Number(q.tax_amount || 0),
          grand_total: calcQuotationGrandTotal(q),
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

        const createdSoRes = await api.post('/sales-orders', soPayload, { timeout: 10000 });
        const createdSO = createdSoRes.data?.data || createdSoRes.data || { id: Date.now(), ...soPayload };

        const localSOs = JSON.parse(localStorage.getItem('aldigens_sales_orders') || '[]');
        localStorage.setItem('aldigens_sales_orders', JSON.stringify([createdSO, ...localSOs]));

        setSuccessMsg(`Penawaran ${q.quotation_number} berstatus Deal dan berhasil masuk ke Sales Order (${newSoNumber})!`);
        swalToast(`Berhasil dibuatkan Sales Order ${newSoNumber}`, 'success');
      } else {
        setSuccessMsg(`Penawaran ${q.quotation_number} ditandai Not Deal.`);
        swalToast(`Quotation ${q.quotation_number} ditandai Not Deal`, 'info');
      }

      const updated = quotations.map((item) => {
        if ((item.id && item.id === q.id) || item.quotation_number === q.quotation_number) {
          return { ...item, status: newStatus };
        }
        return item;
      });

      setQuotations(updated);
      localStorage.setItem(QUOTATION_STORAGE_KEY, JSON.stringify(updated));
      if (selectedQuotation && selectedQuotation.quotation_number === q.quotation_number) {
        setSelectedQuotation({ ...selectedQuotation, status: newStatus });
      }

      setTimeout(() => setSuccessMsg(''), 4000);
    } catch (error) {
      console.error('GAGAL PROSES STATUS QUOTATION:', error.response?.data || error.message);
      const serverMsg = error.response?.data?.message || error.message;
      swalError('Gagal Memproses Status', `Pesan dari Server: ${serverMsg}`);
    } finally {
      setProcessingId(null);
    }
  };

  const formatRupiah = (n) =>
    new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n || 0);

  const statusBadge = (status) => {
    const map = {
      Pending: 'bg-amber-50 text-amber-700 border-amber-500/30',
      Deal: 'bg-emerald-50 text-emerald-700 border-emerald-500/30',
      'Not Deal': 'bg-rose-50 text-rose-700 border-rose-500/30',
    };
    return map[status] || 'bg-slate-800 text-slate-300 border-slate-700';
  };

  const printQuotation = (qData) => {
    if (!qData) return;

    const logoUrl = new URL(logoAldigens, window.location.origin).href;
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

  return (
    <div className="p-4 md:p-8 w-full max-w-full space-y-6">
      {!isCreating && !selectedQuotation && (
        <>
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-white p-6 rounded-2xl shadow-sm border border-slate-800">
            <div className="flex items-center gap-4">
              <div className="bg-teal-500 p-3 rounded-xl shadow">
                <FileSignature className="h-6 w-6 text-white" />
              </div>
              <div>
                <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">Quotation</h1>
                <p className="text-sm text-slate-500 mt-1">Buat dan cetak surat penawaran harga resmi untuk calon pelanggan.</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => fetchQuotations(false)}
                title="Refresh data dari server"
                className="p-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl transition cursor-pointer"
              >
                <RefreshCw className={`w-5 h-5 ${loadingQuotations ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => { resetForm(); setIsCreating(true); }}
                className="flex items-center gap-2 bg-teal-600 hover:bg-teal-700 text-white px-5 py-2.5 rounded-xl font-medium shadow-lg shadow-teal-500/20 transition-all cursor-pointer"
              >
                <Plus className="w-5 h-5" />
                <span>Buat Penawaran</span>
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
                    ? 'bg-teal-600 text-white shadow'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                <List className="h-4 w-4" />
                <span>Daftar Quotation</span>
                <span className={`px-2 py-0.5 text-xs rounded-full ${activeTab === 'list' ? 'bg-black/20' : 'bg-slate-200'}`}>
                  {quotations.length}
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
                  className="px-3 py-2 bg-slate-50 border border-slate-700 text-slate-700 rounded-xl text-sm outline-none focus:ring-2 focus:ring-teal-500"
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

      {/* ---------- FORM BUAT QUOTATION ---------- */}
      {isCreating ? (
        <form onSubmit={handleSubmit} className="bg-white rounded-2xl shadow-sm border border-slate-800 p-8 space-y-8 w-full">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center border-b border-slate-800 pb-5 gap-4">
            <div className="flex items-center gap-4">
              <button type="button" onClick={() => setIsCreating(false)} className="p-2.5 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-600 transition cursor-pointer">
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div>
                <h2 className="text-xl font-bold text-slate-800">Formulir Penawaran Harga</h2>
                <p className="text-sm text-slate-500">Sesuaikan dengan standar format penawaran.</p>
              </div>
            </div>
            <button type="submit" disabled={saving} className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white px-6 py-2.5 rounded-xl font-medium shadow-lg shadow-emerald-500/20 transition cursor-pointer">
              {saving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>{saving ? 'Menyimpan...' : 'Simpan Quotation'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">No. Penawaran (Reff)</label>
              <input type="text" required className="w-full bg-slate-50 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-teal-500 transition" value={formData.quotation_number} onChange={(e) => setFormData({ ...formData, quotation_number: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Tanggal</label>
              <input type="date" required className="w-full bg-slate-50 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-teal-500 transition" value={formData.date} onChange={(e) => setFormData({ ...formData, date: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Berlaku Sampai (Valid Until)</label>
              <input type="date" required className="w-full bg-slate-50 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-teal-500 transition" value={formData.valid_until} onChange={(e) => setFormData({ ...formData, valid_until: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Model Unit</label>
              <input type="text" required placeholder="SY215H" className="w-full bg-slate-50 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-teal-500 transition" value={formData.model_unit} onChange={(e) => setFormData({ ...formData, model_unit: e.target.value })} />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Nama Customer / Perusahaan <span className="text-red-500">*</span></label>
              <select
                required
                className="w-full bg-slate-50 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-teal-500 transition cursor-pointer"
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
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Nama Kontak (Up) <span className="text-red-500">*</span></label>
              <input type="text" required placeholder="Bapak Yanuar" className="w-full bg-slate-50 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-teal-500 transition" value={formData.attention_person} onChange={(e) => setFormData({ ...formData, attention_person: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Admin Sales</label>
              <input type="text" required className="w-full bg-slate-50 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-teal-500 transition" value={formData.admin_sales} onChange={(e) => setFormData({ ...formData, admin_sales: e.target.value })} />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Alamat Customer <span className="text-red-500">*</span></label>
              <input type="text" required placeholder="Jl. Angkasa 1-3 Gunung Sahari Utara..." className="w-full bg-slate-50 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-teal-500 transition" value={formData.customer_address} onChange={(e) => setFormData({ ...formData, customer_address: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Perihal / Subject</label>
              <input type="text" required placeholder="FABRICATION" className="w-full bg-slate-50 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-teal-500 transition" value={formData.subject} onChange={(e) => setFormData({ ...formData, subject: e.target.value })} />
            </div>
          </div>

          <div className="space-y-4 pt-6 border-t border-slate-800">
            <div className="flex justify-between items-center">
              <h3 className="text-sm font-bold uppercase tracking-wider text-slate-700 flex items-center gap-2">
                <Package className="w-4 h-4 text-teal-500" /> Rincian Barang / Jasa (Part Number & Deskripsi)
              </h3>
              <button type="button" onClick={handleAddItem} className="flex items-center gap-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs px-4 py-2 rounded-xl transition cursor-pointer">
                <Plus className="w-4 h-4" /> Tambah Baris
              </button>
            </div>

            {formData.items.length === 0 ? (
              <p className="text-sm text-slate-400 bg-slate-50 border border-dashed border-slate-700 rounded-xl p-6 text-center">
                Belum ada item yang ditambahkan. Silakan klik tombol "Tambah Baris".
              </p>
            ) : (
              <div className="space-y-3">
                {formData.items.map((item, index) => (
                  <div key={index} className="grid grid-cols-1 md:grid-cols-12 gap-3 bg-slate-50 p-4 rounded-2xl border border-slate-800 items-center">
                    <div className="md:col-span-3">
                      <label className="block text-[10px] font-bold text-slate-400 mb-1">PART NUMBER (Ketik / Pilih)</label>
                      <input
                        type="text"
                        list={`master-parts-${index}`}
                        placeholder={loadingProducts ? "Memuat produk..." : "Ketik atau pilih Part No..."}
                        value={item.part_number}
                        onChange={(e) => handleItemChange(index, 'part_number', e.target.value)}
                        className="w-full bg-white border border-slate-700 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-teal-500"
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
                      <label className="block text-[10px] font-bold text-slate-400 mb-1">DESCRIPTION (Auto-filled)</label>
                      <input type="text" required placeholder="REINFORCE MODIFICATION..." className="w-full bg-white border border-slate-700 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-teal-500" value={item.description} onChange={(e) => handleItemChange(index, 'description', e.target.value)} />
                    </div>
                    <div className="md:col-span-1">
                      <label className="block text-[10px] font-bold text-slate-400 mb-1">QTY</label>
                      <input type="number" min="1" required className="w-full bg-white border border-slate-700 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-teal-500 text-center" value={item.qty} onChange={(e) => handleItemChange(index, 'qty', e.target.value)} />
                    </div>
                    <div className="md:col-span-1">
                      <label className="block text-[10px] font-bold text-slate-400 mb-1">UNIT</label>
                      <input type="text" required className="w-full bg-white border border-slate-700 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-teal-500 text-center" value={item.unit} onChange={(e) => handleItemChange(index, 'unit', e.target.value)} />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block text-[10px] font-bold text-slate-400 mb-1">HARGA SATUAN (Rp)</label>
                      <input type="number" min="0" required className="w-full bg-white border border-slate-700 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-teal-500 text-right" value={item.unit_price} onChange={(e) => handleItemChange(index, 'unit_price', e.target.value)} />
                    </div>
                    <div className="md:col-span-1 text-right">
                      <button type="button" onClick={() => handleRemoveItem(index)} className="p-2 text-rose-500 hover:bg-rose-500/10 rounded-xl transition cursor-pointer mt-4">
                        <Trash2 className="w-5 h-5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Bagian Perhitungan Sub Total, PPN, dan Grand Total */}
            {formData.items.length > 0 && (
              <div className="bg-slate-50 rounded-xl p-5 border border-slate-800 space-y-4 mt-6 shadow-sm">
                <div className="flex justify-between items-center text-sm font-semibold text-slate-500">
                  <span>Sub Total:</span>
                  <span className="text-slate-700">
                    Rp {subTotal.toLocaleString('id-ID')}
                  </span>
                </div>

                <div className="flex justify-between items-center text-sm">
                  <div className="flex items-center gap-3">
                    <span className="font-bold text-slate-700">PPN (%):</span>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => setTaxPercentage(11)}
                        className={`px-3 py-1 rounded text-xs font-semibold border transition ${taxPercentage === 11 ? 'bg-teal-600 text-white border-teal-600' : 'bg-slate-100 text-slate-600 border-slate-700 hover:bg-slate-200'}`}
                      >
                        11%
                      </button>
                      <button
                        type="button"
                        onClick={() => setTaxPercentage(0)}
                        className={`px-3 py-1 rounded text-xs font-semibold border transition ${taxPercentage === 0 ? 'bg-slate-700 text-white border-slate-600' : 'bg-slate-100 text-slate-600 border-slate-700 hover:bg-slate-200'}`}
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
                      onChange={(e) => setTaxPercentage(Number(e.target.value))}
                      className="w-16 px-2 py-1 bg-white border border-slate-700 rounded text-center text-sm font-medium outline-none focus:ring-2 focus:ring-teal-500"
                    />
                    <span className="text-slate-500 font-medium">
                      (+ Rp {taxAmount.toLocaleString('id-ID')})
                    </span>
                  </div>
                </div>

                <div className="border-t border-slate-800 pt-4 flex justify-between items-center text-lg font-bold">
                  <span className="text-slate-800">Grand Total:</span>
                  <span className="text-teal-600">
                    Rp {grandTotal.toLocaleString('id-ID')}
                  </span>
                </div>
              </div>
            )}

          </div>
        </form>
      ) : selectedQuotation ? (

        /* ---------- DETAIL QUOTATION ---------- */
        <div className="bg-white rounded-2xl shadow-sm border border-slate-800 p-8 space-y-8 w-full">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center border-b border-slate-800 pb-5 gap-4">
            <div className="flex items-center gap-4">
              <button type="button" onClick={() => setSelectedQuotation(null)} className="p-2.5 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-600 transition cursor-pointer">
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div>
                <h2 className="text-2xl font-black text-slate-800 tracking-tight">Penawaran: {selectedQuotation.quotation_number}</h2>
                <p className="text-sm text-slate-500 flex items-center gap-1.5 mt-1">
                  <Calendar className="w-4 h-4" /> Dibuat: {selectedQuotation.date} | Model Unit: {selectedQuotation.model_unit || 'SY215H'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className={`px-4 py-2 rounded-xl text-sm font-bold border ${statusBadge(selectedQuotation.status || 'Pending')}`}>
                {selectedQuotation.status || 'Pending'}
              </span>
              <button
                type="button"
                onClick={() => printQuotation(selectedQuotation)}
                className="flex items-center gap-2 bg-slate-900 hover:bg-slate-800 text-white px-5 py-2.5 rounded-xl font-medium transition cursor-pointer"
              >
                <Printer className="w-4 h-4" /> Cetak Penawaran
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-6 bg-slate-50 p-6 rounded-2xl border border-slate-800">
            <div className="col-span-2">
              <p className="text-[11px] font-bold text-slate-400 mb-1.5 uppercase tracking-wider">To (Customer)</p>
              <p className="font-bold text-slate-800 text-base">{selectedQuotation.customer_name}</p>
              <p className="font-medium text-slate-600 text-sm mt-1">Up: {selectedQuotation.attention_person}</p>
              <p className="font-medium text-slate-600 text-sm">{selectedQuotation.customer_address}</p>
            </div>
            <div className="col-span-2">
              <p className="text-[11px] font-bold text-slate-400 mb-1.5 uppercase tracking-wider">Masa Berlaku, Unit & Admin</p>
              <p className="font-semibold text-rose-600">Berlaku s/d: {selectedQuotation.valid_until || '-'}</p>
              <p className="font-medium text-slate-800 text-sm mt-1">Subject: {selectedQuotation.subject} | Admin: {selectedQuotation.admin_sales}</p>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-800 rounded-2xl">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-800 text-slate-500 text-[11px] uppercase tracking-wider">
                  <th className="p-4 font-bold w-12 text-center">No</th>
                  <th className="p-4 font-bold">Part Number</th>
                  <th className="p-4 font-bold">Description</th>
                  <th className="p-4 font-bold text-center w-24">Qty / Unit</th>
                  <th className="p-4 font-bold text-right w-40">Harga Satuan</th>
                  <th className="p-4 font-bold text-right w-40">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {(selectedQuotation.items || []).length === 0 ? (
                  <tr><td colSpan="6" className="p-12 text-center text-sm text-slate-400">Tidak ada rincian.</td></tr>
                ) : selectedQuotation.items.map((it, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/50 transition">
                    <td className="p-4 text-sm font-semibold text-slate-500 text-center">{idx + 1}</td>
                    <td className="p-4 text-sm font-mono text-slate-600">{it.part_number}</td>
                    <td className="p-4 text-sm font-medium text-slate-700">{it.description}</td>
                    <td className="p-4 text-sm text-center font-bold text-slate-800">{it.qty} {it.unit}</td>
                    <td className="p-4 text-sm text-right text-slate-600">{formatRupiah(it.unit_price)}</td>
                    <td className="p-4 text-sm text-right font-bold text-slate-800">{formatRupiah(Number(it.qty) * Number(it.unit_price))}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Bagian Perhitungan di Halaman Lihat Detail */}
            <div className="bg-slate-100 border-t border-slate-800 p-5 space-y-2 text-sm">
              <div className="flex justify-end items-center gap-6">
                <span className="font-semibold text-slate-500">Sub Total:</span>
                <span className="font-bold text-slate-700 w-32 text-right">
                  {formatRupiah(selectedQuotation.sub_total || selectedQuotation.items?.reduce((acc, curr) => acc + (Number(curr.qty) * Number(curr.unit_price || 0)), 0))}
                </span>
              </div>
              <div className="flex justify-end items-center gap-6">
                <span className="font-semibold text-slate-500">PPN ({selectedQuotation.tax_percentage ?? 11}%):</span>
                <span className="font-bold text-slate-700 w-32 text-right">
                  {formatRupiah(selectedQuotation.tax_amount || (selectedQuotation.items?.reduce((acc, curr) => acc + (Number(curr.qty) * Number(curr.unit_price || 0)), 0) * ((selectedQuotation.tax_percentage ?? 11) / 100)))}
                </span>
              </div>
              <div className="flex justify-end items-center gap-6 pt-3 mt-3 border-t border-slate-800">
                <span className="font-bold text-slate-800 text-base">Grand Total:</span>
                <span className="font-black text-teal-600 text-base w-32 text-right">
                  {formatRupiah(selectedQuotation.grand_total || (selectedQuotation.items?.reduce((acc, curr) => acc + (Number(curr.qty) * Number(curr.unit_price || 0)), 0) * (1 + ((selectedQuotation.tax_percentage ?? 11) / 100))))}
                </span>
              </div>
            </div>
          </div>
        </div>
      ) : activeTab === 'list' ? (

        /* ---------- LIST QUOTATION ---------- */
        <div className="bg-white rounded-2xl shadow-sm border border-slate-800 overflow-hidden w-full">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 text-slate-500 text-[11px] uppercase tracking-wider border-b border-slate-800">
                  <th className="p-5 font-bold">No. Reff</th>
                  <th className="p-5 font-bold">Customer</th>
                  <th className="p-5 font-bold">Subject / Unit</th>
                  <th className="p-5 font-bold">Tanggal</th>
                  <th className="p-5 font-bold text-center">Status</th>
                  <th className="p-5 font-bold text-center">Aksi / Keputusan</th>
                  <th className="p-5 font-bold text-center">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {loadingQuotations && quotations.length === 0 ? (
                  <tr><td colSpan="7" className="text-center p-16 text-slate-400 text-sm">
                    <RefreshCw className="w-6 h-6 animate-spin inline mr-2" /> Memuat data Quotation...
                  </td></tr>
                ) : filteredQuotations.length === 0 ? (
                  <tr><td colSpan="7" className="text-center p-16 text-slate-400 text-sm">
                    <div className="flex flex-col items-center justify-center space-y-3">
                      <FileSignature className="w-12 h-12 text-slate-500" />
                      <p className="font-medium">Belum ada Penawaran yang diterbitkan.</p>
                    </div>
                  </td></tr>
                ) : pagination.paginatedItems.map((q) => {
                  const uniqueKey = q.id || q.quotation_number;
                  const isFinished = q.status === 'Deal' || q.status === 'Not Deal';
                  const isProcessing = processingId === uniqueKey;
                  return (
                    <tr key={uniqueKey} className="hover:bg-slate-50/80 transition text-sm">
                      <td className="p-5 font-bold text-slate-800">{q.quotation_number}</td>
                      <td className="p-5 text-slate-700 font-medium">{q.customer_name}</td>
                      <td className="p-5 text-slate-600">{q.subject} ({q.model_unit || 'SY215H'})</td>
                      <td className="p-5 text-slate-500">{q.date}</td>
                      <td className="p-5 text-center">
                        <span className={`px-3 py-1 rounded-full text-xs font-bold border ${statusBadge(q.status || 'Pending')}`}>{q.status || 'Pending'}</span>
                      </td>
                      <td className="p-5 text-center">
                        {isFinished ? (
                          <span className="text-xs font-semibold text-slate-400 italic">
                            {q.status === 'Deal' ? 'Dialihkan ke Sales Order' : 'Tidak dilanjutkan'}
                          </span>
                        ) : (
                          <div className="flex items-center justify-center gap-2">
                            <button
                              type="button"
                              disabled={isProcessing}
                              onClick={(e) => handleActionStatus(q, 'Deal', e)}
                              className="flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 shadow transition cursor-pointer"
                            >
                              <ArrowRightCircle className="w-3.5 h-3.5" /> {isProcessing ? 'Memproses...' : 'Deal (ke SO)'}
                            </button>
                            <button
                              type="button"
                              disabled={isProcessing}
                              onClick={(e) => handleActionStatus(q, 'Not Deal', e)}
                              className="flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg font-semibold bg-rose-50 text-rose-700 hover:bg-rose-100 disabled:opacity-50 border border-rose-500/30 transition cursor-pointer"
                            >
                              <XCircle className="w-3.5 h-3.5" /> Not Deal
                            </button>
                          </div>
                        )}
                      </td>
                      <td className="p-5 text-center">
                        <button type="button" onClick={() => setSelectedQuotation(q)} className="text-teal-600 hover:text-white font-semibold text-xs bg-teal-50 hover:bg-teal-600 px-4 py-2 rounded-xl transition-all cursor-pointer">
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
                Catatan History Quotation Per Bulan
              </h2>
              <p className="text-xs text-slate-500">
                Rekap surat penawaran otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk langsung membuka rinciannya.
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
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-500 uppercase">Total Penawaran</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-500 uppercase">Deal</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-500 uppercase">Pending</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-500 uppercase">Not Deal</th>
                  <th className="px-6 py-3 text-right text-xs font-semibold text-slate-500 uppercase">Total Nilai</th>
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
                            <Calendar className="h-4 w-4 text-teal-600" />
                            <span>{rec.label}</span>
                            {rec.isPastMonth ? (
                              <span className="px-2 py-0.5 text-[10px] rounded bg-slate-100 text-slate-600 border border-slate-700">
                                Arsip Bulan Lalu
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 text-[10px] rounded bg-teal-50 text-teal-700 border border-teal-500/30">
                                Bulan Berjalan
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-bold text-slate-800">
                          {rec.totalQuote} Penawaran
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-emerald-600 font-semibold">
                          {rec.dealCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-amber-600 font-semibold">
                          {rec.pendingCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-rose-600 font-semibold">
                          {rec.notDealCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-right text-sm font-bold text-teal-700">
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
                          <td colSpan={7} className="p-4 bg-slate-50 border-t border-slate-800">
                            <div className="p-4 rounded-xl bg-white border border-slate-800 space-y-3 shadow-xs">
                              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-800 pb-2.5">
                                <div>
                                  <h3 className="text-sm font-bold text-slate-900">
                                    Rincian Quotation — {rec.label}
                                  </h3>
                                  <p className="text-xs text-slate-500">
                                    Total {rec.totalQuote} surat penawaran • Nilai Keseluruhan: {formatRupiah(rec.totalAmount)}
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
                                  Tidak ada catatan penawaran pada bulan {rec.label}.
                                </p>
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="min-w-full divide-y divide-slate-800 text-sm">
                                    <thead>
                                      <tr className="text-left text-xs uppercase text-slate-400 border-b border-slate-800">
                                        <th className="py-2 px-3">Tanggal</th>
                                        <th className="py-2 px-3">No. Reff</th>
                                        <th className="py-2 px-3">Customer</th>
                                        <th className="py-2 px-3">Subject / Unit</th>
                                        <th className="py-2 px-3 text-right">Grand Total</th>
                                        <th className="py-2 px-3 text-center">Status</th>
                                        <th className="py-2 px-3 text-center">Aksi</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-800">
                                      {rec.items.map((qItem, i) => (
                                        <tr key={qItem.id || i} className="hover:bg-slate-50">
                                          <td className="py-2 px-3 text-slate-500 whitespace-nowrap">{extractCleanDate(qItem)}</td>
                                          <td className="py-2 px-3 font-mono font-bold text-slate-800 whitespace-nowrap">
                                            {qItem.quotation_number}
                                          </td>
                                          <td className="py-2 px-3 text-slate-700 font-medium">{qItem.customer_name}</td>
                                          <td className="py-2 px-3 text-slate-500 text-xs">{qItem.subject} ({qItem.model_unit || 'SY215H'})</td>
                                          <td className="py-2 px-3 text-right font-semibold text-teal-700 whitespace-nowrap">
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
                                              className="text-teal-600 hover:text-teal-800 inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                            >
                                              Detail
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => printQuotation(qItem)}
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

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}