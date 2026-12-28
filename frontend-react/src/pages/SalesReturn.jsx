import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import * as XLSX from 'xlsx';
import {
  Search, Plus, PlusCircle, ArrowLeft, Save, Edit3, Trash2, Printer,
  RefreshCw, Eye, RotateCcw, Calendar, CheckCircle2, PackageCheck,
  List, History, ChevronRight, FileText, X, FileSpreadsheet,
} from 'lucide-react';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';
import api from '../services/api';
import logoPerusahaan from '../../LOGO ALDIGENS2.jpeg';
import { swalError, swalConfirm, swalSuccess, swalToast } from '../utils/swal';

const SALES_RETURN_STORAGE_KEY = 'aldigens_sales_returns';
const INVOICE_STORAGE_KEY = 'aldigens_invoices';
const CUSTOMER_STORAGE_KEY = 'aldigens_customers';

const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

const isValidDbId = (id) => {
  const num = Number(id);
  return Number.isInteger(num) && num > 0 && num < 2147483647;
};

const extractCleanDate = (item) => {
  const raw = String(item?.date || item?.return_date || item?.created_at || '');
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
const PRINT_SIGNER = { name: 'KHAFID YUSUF', title: 'Direktur' };

const pEsc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pFmt = (n) => Number(n || 0).toLocaleString('id-ID', { maximumFractionDigits: 0 });

const emptyItem = (seq = 0) => ({
  id: Date.now() + seq,
  part_number: '',
  description: '',
  qty: 1,
  unit_price: 0,
  reason: 'Barang Cacat / Rusak',
});

const normalizeReturnRecord = (r = {}) => {
  const rawItems = Array.isArray(r.items) ? r.items : [];
  const normalizedItems = rawItems.map((it, idx) => ({
    id: it.id ?? Date.now() + idx,
    part_number: it.part_number ?? it.partNumber ?? it.code ?? '',
    description: it.description ?? it.name ?? '',
    qty: Number(it.qty ?? it.quantity ?? 1),
    unit_price: Number(it.unit_price ?? it.unitPrice ?? it.price ?? 0),
    reason: it.reason ?? 'Barang Cacat / Rusak',
  }));

  const calcAmt = normalizedItems.reduce((sum, it) => sum + it.qty * it.unit_price, 0);

  return {
    ...r,
    id: r.id ?? `sret-${Date.now()}`,
    returnNo: r.returnNo ?? r.return_no ?? r.return_number ?? '-',
    date: extractCleanDate(r) || new Date().toISOString().split('T')[0],
    customerName: r.customerName ?? r.customer_name ?? r.customer?.customer_name ?? r.customer?.name ?? '-',
    invoiceNo: r.invoiceNo ?? r.invoice_no ?? r.invoice_number ?? '',
    settlementType: r.settlementType ?? r.settlement_type ?? 'Potong Piutang',
    status: r.status ?? 'Selesai',
    description: r.description ?? r.notes ?? '',
    amount: Number(r.amount ?? r.total_amount ?? r.total ?? calcAmt),
    items: normalizedItems,
  };
};

function buildSalesReturnHtml(item, { logoUrl = '' } = {}) {
  const rows = Array.isArray(item.items) ? item.items : [];
  const totalValue = Number(
    item.amount ?? rows.reduce((sum, r) => sum + Number(r.qty || 0) * Number(r.unit_price || 0), 0)
  );

  const logoTag = logoUrl
    ? `<img class="logo" src="${pEsc(logoUrl)}" alt="PT. Aldigens Putera Persada" onerror="this.style.display='none'" />`
    : '';

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Sales Return ${pEsc(item.returnNo)}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm 15mm; }
- { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #fff; }
    body {
      font-family: Arial, Helvetica, sans-serif;
      font-size: 11px;
      color: #000;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #000; padding-bottom: 10px; }
    .logo { width: 58mm; height: auto; display: block; margin-bottom: 4px; }
    .co-name { font-weight: 700; font-size: 12px; }
    .co-addr { line-height: 1.4; font-size: 10px; }
    .head-right { text-align: right; padding-top: 6mm; }
    .doc-title { font-size: 16px; font-weight: 700; text-decoration: underline; }
    .doc-no { font-size: 12px; font-weight: 700; margin-top: 3px; }
    .meta { margin-top: 12px; border: 1px solid #000; padding: 10px 12px; display: grid; grid-template-columns: 1fr 1fr; gap: 6px 20px; }
    .meta div { font-size: 11px; }
    table { width: 100%; border-collapse: collapse; margin-top: 14px; }
    th, td { border: 1px solid #000; padding: 6px 8px; font-size: 10.5px; }
    th { background: #f3f4f6; text-align: left; }
    .r { text-align: right; }
    .c { text-align: center; }
    .total-box { margin-top: 12px; border: 2px solid #000; background: #f3f4f6; padding: 9px 14px; display: flex; justify-content: space-between; font-size: 12.5px; font-weight: 700; }
    .sign-wrap { display: flex; justify-content: space-between; margin-top: 28px; text-align: center; page-break-inside: avoid; }
    .sign-col { width: 45%; }
    .space { height: 20mm; }
    .line { border-top: 1px dashed #000; width: 52mm; margin: 2px auto; }
  </style>
</head>
<body>
  <div class="head">
    <div>
      ${logoTag}
      <div class="co-name">${pEsc(PRINT_COMPANY.name)}</div>
      <div class="co-addr">${PRINT_COMPANY.address.map(pEsc).join('<br/>')}</div>
    </div>
    <div class="head-right">
      <div class="doc-title">NOTA RETUR PENJUALAN</div>
      <div class="doc-no">No. ${pEsc(item.returnNo)}</div>
    </div>
  </div>

  <div class="meta">
    <div><strong>Pelanggan (Customer):</strong> ${pEsc(item.customerName)}</div>
    <div><strong>Tanggal Retur:</strong> ${pEsc(item.date)}</div>
    <div><strong>Referensi Invoice:</strong> ${pEsc(item.invoiceNo || '-')}</div>
    <div><strong>Jenis Penyelesaian:</strong> ${pEsc(item.settlementType || 'Potong Piutang')}</div>
    <div style="grid-column: 1 / -1;"><strong>Keterangan:</strong> ${pEsc(item.description || '-')}</div>
  </div>

  <table>
    <thead>
      <tr>
        <th class="c" style="width: 34px;">No</th>
        <th style="width: 120px;">Part Number</th>
        <th>Deskripsi Barang</th>
        <th class="c" style="width: 55px;">Qty</th>
        <th class="r" style="width: 105px;">Harga Satuan</th>
        <th style="width: 125px;">Alasan Retur</th>
        <th class="r" style="width: 115px;">Subtotal</th>
      </tr>
    </thead>
    <tbody>
      ${rows
        .map(
          (r, idx) => `<tr>
            <td class="c">${idx + 1}</td>
            <td>${pEsc(r.part_number || '-')}</td>
            <td>${pEsc(r.description || '-')}</td>
            <td class="c">${pEsc(r.qty)}</td>
            <td class="r">Rp ${pFmt(r.unit_price)}</td>
            <td>${pEsc(r.reason || '-')}</td>
            <td class="r">Rp ${pFmt(Number(r.qty || 0) * Number(r.unit_price || 0))}</td>
          </tr>`
        )
        .join('')}
    </tbody>
  </table>

  <div class="total-box">
    <span>TOTAL NILAI RETUR PENJUALAN :</span>
    <span>Rp ${pFmt(totalValue)}</span>
  </div>

  <div class="sign-wrap">
    <div class="sign-col">
      <div>Pelanggan,</div>
      <div class="space"></div>
      <div class="line"></div>
      <div>${pEsc(item.customerName)}</div>
    </div>
    <div class="sign-col">
      <div>${pEsc(PRINT_COMPANY.name)}</div>
      <div class="space"></div>
      <div><strong>${pEsc(PRINT_SIGNER.name)}</strong></div>
      <div class="line"></div>
      <div>${pEsc(PRINT_SIGNER.title)}</div>
    </div>
  </div>
</body>
</html>`;
}

function exportSalesReturnExcelFile({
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
    { wch: 16 },
    { wch: 20 },
  ];
  XLSX.utils.book_append_sheet(wb, wsRecap, recapSheetName);

  const detailRows = monthRecords
    .flatMap((rec) =>
      (rec.items || []).map((retItem) => {
        const norm = normalizeReturnRecord(retItem);
        const units = Array.isArray(norm.items)
          ? norm.items.reduce((s, i) => s + Number(i.qty || 0), 0)
          : 0;
        const rowValue = Number(norm.amount ?? norm.items.reduce((sum, it) => sum + Number(it.qty || 0) * Number(it.unit_price || 0), 0));
        return {
          'Periode Bulan': rec.label,
          Tanggal: norm.date || '-',
          'No. Retur': norm.returnNo || '-',
          Customer: norm.customerName || '-',
          'Ref. Invoice': norm.invoiceNo || '-',
          Penyelesaian: norm.settlementType || 'Potong Piutang',
          'Barang Kembali (Unit)': units,
          'Nilai Retur': rowValue,
          Keterangan: norm.description || '-',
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
      { wch: 20 },
      { wch: 18 },
      { wch: 18 },
      { wch: 30 },
    ]
    : [{ wch: 48 }];
  XLSX.utils.book_append_sheet(wb, wsDetail, detailSheetName);

  const customerMap = new Map();
  monthRecords.forEach((rec) => {
    (rec.items || []).forEach((retItem) => {
      const norm = normalizeReturnRecord(retItem);
      const name = String(norm.customerName || 'Tanpa Nama Customer').trim();
      const key = name.toLowerCase();
      const prev = customerMap.get(key) || {
        customerName: name,
        totalReturns: 0,
        totalUnits: 0,
        totalAmount: 0,
        lastDate: '',
      };
      const units = Array.isArray(norm.items)
        ? norm.items.reduce((s, i) => s + Number(i.qty || 0), 0)
        : 0;
      const rowValue = Number(norm.amount ?? norm.items.reduce((sum, it) => sum + Number(it.qty || 0) * Number(it.unit_price || 0), 0));
      prev.totalReturns += 1;
      prev.totalUnits += units;
      prev.totalAmount += rowValue;
      if ((norm.date || '') >= prev.lastDate) prev.lastDate = norm.date || '';
      customerMap.set(key, prev);
    });
  });

  const customerRows = Array.from(customerMap.values())
    .sort((a, b) => b.totalAmount - a.totalAmount)
    .map((c, idx) => ({
      No: idx + 1,
      Customer: c.customerName,
      'Jumlah Retur': c.totalReturns,
      'Barang Kembali (Unit)': c.totalUnits,
      'Total Nilai Retur': c.totalAmount,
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
      { wch: 18 },
      { wch: 20 },
      { wch: 16 },
    ]
    : [{ wch: 48 }];
  XLSX.utils.book_append_sheet(wb, wsCustomer, customerSheetName);

  XLSX.writeFile(wb, fileName);
}

export default function SalesReturn() {
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  const [searchTerm, setSearchTerm] = useState('');
  const [viewMode, setViewMode] = useState('list');
  const [editingId, setEditingId] = useState(null);
  const [selectedReturn, setSelectedReturn] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [activeTab, setActiveTab] = useState('list');
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [selectedHistoryYear, setSelectedHistoryYear] = useState(currentYear);
  const [expandedHistoryMonthKey, setExpandedHistoryMonthKey] = useState(null);

  const [returns, setReturns] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(SALES_RETURN_STORAGE_KEY) || '[]');
      return Array.isArray(saved) ? saved.map(normalizeReturnRecord) : [];
    } catch {
      return [];
    }
  });
  const [invoices, setInvoices] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(INVOICE_STORAGE_KEY) || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const [customers, setCustomers] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(CUSTOMER_STORAGE_KEY) || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const rowSeq = useRef(1);

  const [formData, setFormData] = useState({
    returnNo: `SRET-${Math.floor(100000 + Math.random() * 900000)}`,
    date: new Date().toISOString().split('T')[0],
    customerName: '',
    invoiceNo: '',
    settlementType: 'Potong Piutang',
    status: 'Selesai',
    description: '',
    items: [emptyItem(0)],
  });

  const loadData = useCallback(async (isInitial = false) => {
    if (!isInitial) setLoading(true);
    try {
      const [retRes, invRes, custRes] = await Promise.allSettled([
        api.get('/sales-returns', { timeout: 8000 }),
        api.get('/invoices', { timeout: 8000 }),
        api.get('/customers', { timeout: 8000 }),
      ]);

      if (retRes.status === 'fulfilled') {
        const raw = retRes.value?.data?.data || retRes.value?.data || [];
        const apiReturns = Array.isArray(raw) ? raw.map(normalizeReturnRecord) : [];
        let localReturns = [];
        try {
          const parsed = JSON.parse(localStorage.getItem(SALES_RETURN_STORAGE_KEY) || '[]');
          localReturns = Array.isArray(parsed) ? parsed : [];
        } catch {
          localReturns = [];
        }
        const localMap = new Map(
          localReturns.map((r) => {
            const norm = normalizeReturnRecord(r);
            return [norm.returnNo, norm];
          })
        );

        const mergedList = apiReturns.map((norm) => {
          const prev = localMap.get(norm.returnNo);
          return {
            ...(prev || {}),
            ...norm,
            items: norm.items.length > 0 ? norm.items : (prev?.items || []),
          };
        });

        setReturns(mergedList);
        localStorage.setItem(SALES_RETURN_STORAGE_KEY, JSON.stringify(mergedList));
      }

      if (invRes.status === 'fulfilled') {
        const rawInv = invRes.value?.data?.data || invRes.value?.data || [];
        const apiInvoices = Array.isArray(rawInv) ? rawInv : [];
        setInvoices(apiInvoices);
        if (apiInvoices.length > 0) {
          localStorage.setItem(INVOICE_STORAGE_KEY, JSON.stringify(apiInvoices));
        }
      }

      if (custRes.status === 'fulfilled') {
        const rawCust = custRes.value?.data?.data || custRes.value?.data?.customers || custRes.value?.data || [];
        const custArr = Array.isArray(rawCust) ? rawCust : [];
        setCustomers(custArr);
        if (custArr.length > 0) {
          localStorage.setItem(CUSTOMER_STORAGE_KEY, JSON.stringify(custArr));
        }
      }
    } catch (err) {
      console.error('Gagal memuat data sales return:', err.response?.data || err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData(true);
  }, [loadData]);

  const calcTotalReturn = (items = []) =>
    items.reduce((sum, it) => sum + Number(it.qty || 0) * Number(it.unit_price || 0), 0);

  const availableMonthOptions = useMemo(() => {
    const set = new Set();
    returns.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) set.add(ym.key);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [returns]);

  const filteredReturns = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return returns.filter((item) => {
      if (monthFilter !== 'ALL') {
        const ym = extractYearMonth(extractCleanDate(item));
        if (ym?.key !== monthFilter) return false;
      }
      if (!q) return true;
      return (
        String(item.returnNo || item.return_no || '').toLowerCase().includes(q) ||
        String(item.customerName || item.customer_name || '').toLowerCase().includes(q) ||
        String(item.invoiceNo || item.invoice_no || '').toLowerCase().includes(q)
      );
    });
  }, [returns, searchTerm, monthFilter]);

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
      const totalUnits = list.reduce(
        (sum, r) => sum + (Array.isArray(r.items) ? r.items.reduce((s, i) => s + Number(i.qty || 0), 0) : 0),
        0
      );
      const totalAmount = list.reduce(
        (sum, r) => sum + Number(r.amount ?? calcTotalReturn(r.items)),
        0
      );

      records.push({
        key,
        month: m,
        year: selectedHistoryYear,
        label: `${MONTHS_ID[m - 1]} ${selectedHistoryYear}`,
        isPastMonth: selectedHistoryYear < currentYear || m < currentMonth,
        items: list,
        totalReturns: list.length,
        totalUnits,
        totalAmount,
      });
    }
    return records;
  }, [returns, selectedHistoryYear, currentYear, currentMonth]);

  const handleExportYearlyExcel = () => {
    if (exporting) return;
    setExporting(true);
    try {
      const recapRows = monthlyHistoryRecords.map((rec) => ({
        'Periode Bulan': rec.label,
        'Status Periode': rec.isPastMonth ? 'Arsip Bulan Lalu' : 'Bulan Berjalan',
        'Jumlah Retur': rec.totalReturns,
        'Barang Kembali (Unit)': rec.totalUnits,
        'Total Nilai Retur': rec.totalAmount,
      }));

      recapRows.push({
        'Periode Bulan': `TOTAL ${selectedHistoryYear}`,
        'Status Periode': '-',
        'Jumlah Retur': monthlyHistoryRecords.reduce((s, r) => s + r.totalReturns, 0),
        'Barang Kembali (Unit)': monthlyHistoryRecords.reduce((s, r) => s + r.totalUnits, 0),
        'Total Nilai Retur': monthlyHistoryRecords.reduce((s, r) => s + r.totalAmount, 0),
      });

      exportSalesReturnExcelFile({
        fileName: `Rekap_Sales_Return_${selectedHistoryYear}.xlsx`,
        recapSheetName: `Rekap ${selectedHistoryYear}`,
        detailSheetName: `Rincian Retur ${selectedHistoryYear}`,
        customerSheetName: `Per Customer ${selectedHistoryYear}`,
        recapRows,
        monthRecords: monthlyHistoryRecords,
        emptyText: `Belum ada data Sales Return di tahun ${selectedHistoryYear}.`,
      });

      swalSuccess('Berhasil', `Rekap Excel tahun ${selectedHistoryYear} berhasil diunduh!`);
    } catch (err) {
      console.error('Gagal export Excel Sales Return:', err);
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
        'Jumlah Retur': rec.totalReturns,
        'Barang Kembali (Unit)': rec.totalUnits,
        'Total Nilai Retur': rec.totalAmount,
      }];

      const safeLabel = String(rec.label).replace(/\s+/g, '_');
      exportSalesReturnExcelFile({
        fileName: `Sales_Return_${safeLabel}.xlsx`,
        recapSheetName: 'Rekap',
        detailSheetName: 'Rincian Retur',
        customerSheetName: 'Per Customer',
        recapRows,
        monthRecords: [rec],
        emptyText: `Belum ada data Sales Return pada bulan ${rec.label}.`,
      });

      swalSuccess('Berhasil', `Excel ${rec.label} berhasil diunduh!`);
    } catch (err) {
      console.error('Gagal export Excel bulanan Sales Return:', err);
      swalError('Gagal Export Excel', err.message || 'Terjadi kesalahan saat membuat file Excel.');
    } finally {
      setExporting(false);
    }
  };

  const handleSelectInvoice = (invoiceNumber) => {
    if (!invoiceNumber) {
      setFormData((prev) => ({ ...prev, invoiceNo: '' }));
      return;
    }

    const found = invoices.find((inv) => (inv.invoice_number || inv.invoiceNo) === invoiceNumber);
    if (!found) return;

    const custName = found.customer?.customer_name || found.customer_name || found.customerName || '';
    const invItems = Array.isArray(found.items) ? found.items : [];

    const mappedItems =
      invItems.length > 0
        ? invItems.map((it) => {
            const rawPrice = Number(it.unit_price ?? it.price ?? 0);
            const disc = Number(it.discount ?? it.discount_percent ?? 0);
            const netPrice = disc > 0 ? Math.round(rawPrice * (1 - disc / 100)) : rawPrice;
            return {
              id: Date.now() + rowSeq.current++,
              part_number: it.part_number || it.product?.part_number || it.code || '',
              description: it.description || it.product_name || it.product?.name || it.name || '',
              qty: Number(it.qty ?? it.quantity ?? 1),
              unit_price: netPrice,
              reason: 'Barang Cacat / Rusak',
            };
          })
        : [emptyItem(rowSeq.current++)];

    setFormData((prev) => ({
      ...prev,
      invoiceNo: invoiceNumber,
      customerName: custName || prev.customerName,
      description: `Retur penjualan atas Invoice ${invoiceNumber}`,
      items: mappedItems,
    }));
  };

  const handleItemChange = (id, field, value) => {
    setFormData((prev) => ({
      ...prev,
      items: prev.items.map((i) => (i.id === id ? { ...i, [field]: value } : i)),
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

  const handleOpenAddForm = () => {
    setEditingId(null);
    setFormData({
      returnNo: `SRET-${Math.floor(100000 + Math.random() * 900000)}`,
      date: new Date().toISOString().split('T')[0],
      customerName: '',
      invoiceNo: '',
      settlementType: 'Potong Piutang',
      status: 'Selesai',
      description: '',
      items: [emptyItem(rowSeq.current++)],
    });
    setViewMode('form');
  };

  const handleOpenEditForm = (item) => {
    const norm = normalizeReturnRecord(item);
    setEditingId(norm.id);
    const existingItems =
      norm.items.length > 0
        ? norm.items
        : [
            {
              id: Date.now(),
              part_number: '-',
              description: norm.description || 'Retur Barang',
              qty: 1,
              unit_price: Number(norm.amount || 0),
              reason: norm.description || 'Barang Cacat / Rusak',
            },
          ];

    setFormData({
      returnNo: norm.returnNo || '',
      date: norm.date || new Date().toISOString().split('T')[0],
      customerName: norm.customerName === '-' ? '' : norm.customerName,
      invoiceNo: norm.invoiceNo || '',
      settlementType: norm.settlementType || 'Potong Piutang',
      status: norm.status || 'Selesai',
      description: norm.description || '',
      items: existingItems,
    });
    setViewMode('form');
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!formData.customerName.trim()) {
      swalError('Data Belum Lengkap', 'Nama pelanggan wajib diisi.');
      return;
    }

    setSaving(true);

    const sanitizedItems = formData.items.map((it) => ({
      part_number: it.part_number || '',
      description: it.description || 'Retur Barang',
      qty: Math.max(1, Math.round(Number(it.qty || 1))),
      unit_price: Number(it.unit_price || 0),
      reason: it.reason || 'Barang Cacat / Rusak',
    }));

    const totalAmount = calcTotalReturn(sanitizedItems);
    const matchedInvoice = invoices.find(
      (inv) => (inv.invoice_number || inv.invoiceNo) === formData.invoiceNo
    );
    const matchedCustomer = customers.find(
      (c) => (c.customer_name || c.name || '').toLowerCase().trim() === formData.customerName.toLowerCase().trim()
    );

    const apiPayload = {
      return_no: formData.returnNo,
      return_date: formData.date,
      date: formData.date,
      customer_id: isValidDbId(matchedCustomer?.id) ? Number(matchedCustomer.id) : null,
      customer_name: formData.customerName.trim(),
      invoice_id: isValidDbId(matchedInvoice?.id) ? Number(matchedInvoice.id) : null,
      invoice_no: formData.invoiceNo || null,
      settlement_type: formData.settlementType,
      status: formData.status || 'Selesai',
      description: formData.description || '',
      amount: totalAmount,
      items: sanitizedItems,
    };

    try {
      const isUpdateOnServer = editingId && isValidDbId(editingId);
      const res = isUpdateOnServer
        ? await api.put(`/sales-returns/${editingId}`, apiPayload, { timeout: 10000 })
        : await api.post('/sales-returns', apiPayload, { timeout: 10000 });

      const savedFromServer = res.data?.data || {};
      const normalizedSaved = normalizeReturnRecord({
        ...apiPayload,
        ...savedFromServer,
        items: savedFromServer.items?.length ? savedFromServer.items : sanitizedItems,
      });

      const updatedList = editingId
        ? returns.map((x) => (x.id === editingId ? normalizedSaved : x))
        : [normalizedSaved, ...returns.filter((x) => x.returnNo !== normalizedSaved.returnNo)];

      setReturns(updatedList);
      localStorage.setItem(SALES_RETURN_STORAGE_KEY, JSON.stringify(updatedList));

      swalToast(
        res.data?.message || (editingId ? 'Sales Return berhasil diperbarui!' : 'Sales Return berhasil disimpan!'),
        'success'
      );
      setViewMode('list');
      setEditingId(null);
      loadData(true);
    } catch (err) {
      console.error('GAGAL SIMPAN SALES RETURN:', err.response?.data || err.message);
      const serverMsg =
        err.response?.data?.message ||
        (err.response?.data?.errors ? Object.values(err.response.data.errors).flat().join(', ') : null) ||
        err.message;
      swalError('Gagal Menyimpan Sales Return', serverMsg);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    const ok = await swalConfirm(
      'Hapus Sales Return?',
      'Data retur penjualan ini akan dihapus dan stok pengembalian barang akan disesuaikan kembali.'
    );
    if (!ok) return;

    try {
      if (isValidDbId(id)) {
        await api.delete(`/sales-returns/${id}`, { timeout: 8000 });
      }
      const updated = returns.filter((item) => item.id !== id);
      setReturns(updated);
      localStorage.setItem(SALES_RETURN_STORAGE_KEY, JSON.stringify(updated));
      if (selectedReturn?.id === id) setSelectedReturn(null);
      swalToast('Data retur penjualan berhasil dihapus.', 'success');
    } catch (err) {
      swalError('Gagal Menghapus', err.response?.data?.message || err.message);
    }
  };

  const handlePrint = (item) => {
    if (!item) return;
    const logoUrl = new URL(logoPerusahaan, window.location.href).href;
    const htmlContent = buildSalesReturnHtml(normalizeReturnRecord(item), { logoUrl });

    const oldFrame = document.getElementById('print-sales-return-frame');
    if (oldFrame) oldFrame.remove();

    const iframe = document.createElement('iframe');
    iframe.id = 'print-sales-return-frame';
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

  const formatRupiah = (n) =>
    new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n || 0);

  const totalReturnAll = returns.reduce(
    (sum, r) => sum + Number(r.amount ?? calcTotalReturn(r.items)),
    0
  );
  const totalUnitsAll = returns.reduce(
    (sum, r) => sum + (Array.isArray(r.items) ? r.items.reduce((s, i) => s + Number(i.qty || 0), 0) : 0),
    0
  );

  return (
    <div className="p-6 bg-white dark:bg-slate-800 rounded-lg shadow space-y-5">
      {viewMode === 'list' && !selectedReturn && (
        <>
          {/* KPI Summary Cards & Search Bar */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Total Nilai Retur Penjualan
                </span>
                <RotateCcw className="h-5 w-5 text-blue-500 dark:text-blue-400" />
              </div>
              <div className="mt-2">
                <p className="text-2xl font-bold text-blue-600 dark:text-blue-400">
                  {formatRupiah(totalReturnAll)}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {returns.length} nota retur pelanggan
                </p>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Dokumen &amp; Barang Kembali
                </span>
                <PackageCheck className="h-5 w-5 text-emerald-500 dark:text-emerald-400" />
              </div>
              <div className="mt-2">
                <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                  {returns.length} Dokumen ({totalUnitsAll} Unit)
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Masuk kembali ke stok / credit note
                </p>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-center">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                Cari Retur / Pelanggan / Invoice
              </label>
              <div className="relative">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  placeholder="No. Retur, No. Invoice, atau Customer..."
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    pagination.setCurrentPage(1);
                    if (activeTab !== 'list') setActiveTab('list');
                  }}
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
                <span>Daftar Sales Return</span>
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
                    className="px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-lg text-sm cursor-pointer"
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
                onClick={() => loadData(false)}
                className="p-2 rounded-lg bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
                title="Muat ulang data dari server"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>

              <button
                type="button"
                onClick={handleOpenAddForm}
                className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-medium flex items-center space-x-2 transition cursor-pointer"
              >
                <PlusCircle className="h-4 w-4" />
                <span>Buat Sales Return</span>
              </button>
            </div>
          </div>
        </>
      )}

      {/* ---------- FORM INPUT / EDIT ---------- */}
      {viewMode === 'form' ? (
        <form onSubmit={handleSave} className="space-y-6">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-gray-200 dark:border-slate-700 pb-4">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className="p-2 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg transition cursor-pointer"
              >
                <ArrowLeft className="h-5 w-5 text-slate-500 dark:text-slate-300" />
              </button>
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  {editingId ? 'Edit Sales Return' : 'Formulir Sales Return (Retur Penjualan)'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Pilih Invoice pelanggan untuk menarik item otomatis atau input barang yang diretur secara manual.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <span className="px-3 py-1 bg-blue-500/15 border border-blue-500/30 text-blue-600 dark:text-blue-400 rounded-full text-xs font-mono font-bold">
                {formData.returnNo}
              </span>
              <button
                type="submit"
                disabled={saving}
                className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white px-5 py-2 rounded-lg text-sm font-medium transition cursor-pointer"
              >
                {saving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                <span>{saving ? 'Menyimpan...' : 'Simpan Sales Return'}</span>
              </button>
            </div>
          </div>

          <div className="space-y-5 bg-slate-50 dark:bg-slate-900/70 p-5 rounded-xl border border-slate-200 dark:border-slate-700">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  No. Sales Return <span className="text-rose-500">*</span>
                </label>
                <input
                  required
                  type="text"
                  value={formData.returnNo ?? ''}
                  onChange={(e) => setFormData({ ...formData, returnNo: e.target.value })}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm font-mono font-semibold text-blue-600 dark:text-blue-400 outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Tanggal Retur <span className="text-rose-500">*</span>
                </label>
                <input
                  required
                  type="date"
                  value={formData.date ?? ''}
                  onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Tarik dari Invoice Pelanggan (Opsional)
                </label>
                <select
                  value={formData.invoiceNo ?? ''}
                  onChange={(e) => handleSelectInvoice(e.target.value)}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
                >
                  <option value="">-- Pilih No. Invoice ({invoices.length}) --</option>
                  {invoices.map((inv, idx) => {
                    const invNo = inv.invoice_number || inv.invoiceNo;
                    const cust = inv.customer?.customer_name || inv.customer_name || inv.customerName || 'Pelanggan';
                    return (
                      <option key={inv.id || idx} value={invNo}>
                        {invNo} - {cust}
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Nama Pelanggan <span className="text-rose-500">*</span>
                </label>
                <input
                  required
                  type="text"
                  list="sales-return-customers"
                  placeholder="Nama Pelanggan..."
                  value={formData.customerName ?? ''}
                  onChange={(e) => setFormData({ ...formData, customerName: e.target.value })}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                />
                <datalist id="sales-return-customers">
                  {customers.map((c, i) => (
                    <option key={c.id || i} value={c.customer_name || c.name || ''} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Ref. No. Invoice Manual
                </label>
                <input
                  type="text"
                  placeholder="Contoh: INV-2085"
                  value={formData.invoiceNo ?? ''}
                  onChange={(e) => setFormData({ ...formData, invoiceNo: e.target.value })}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Jenis Penyelesaian
                </label>
                <select
                  value={formData.settlementType ?? 'Potong Piutang'}
                  onChange={(e) => setFormData({ ...formData, settlementType: e.target.value })}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
                >
                  <option value="Potong Piutang">Potong Piutang (Credit Note)</option>
                  <option value="Tukar Barang Baru">Tukar Barang Baru (Replacement)</option>
                  <option value="Refund Dana">Refund Dana ke Pelanggan</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                Keterangan / Alasan Retur
              </label>
              <input
                type="text"
                placeholder="Catatan alasan pengembalian barang oleh pelanggan..."
                value={formData.description ?? ''}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
              />
            </div>
          </div>

          {/* Tabel Barang Diretur */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-2">
                <RotateCcw className="w-4 h-4 text-blue-500 dark:text-blue-400" />
                Daftar Barang yang Dikembalikan Pelanggan
              </h3>
              <button
                type="button"
                onClick={handleAddItemRow}
                className="flex items-center gap-1.5 bg-slate-800 dark:bg-slate-700 hover:bg-slate-700 dark:hover:bg-slate-600 text-white text-xs font-semibold px-3.5 py-2 rounded-lg transition cursor-pointer"
              >
                <Plus className="h-4 w-4" /> Tambah Baris Retur
              </button>
            </div>

            <div className="border border-gray-200 dark:border-slate-700 rounded-xl overflow-x-auto">
              <table className="w-full text-left text-sm whitespace-nowrap">
                <thead className="bg-gray-50 dark:bg-slate-900 text-gray-500 dark:text-slate-400 text-xs uppercase font-medium">
                  <tr>
                    <th className="px-4 py-3 w-12 text-center">#</th>
                    <th className="px-4 py-3 min-w-[150px]">Part Number</th>
                    <th className="px-4 py-3 min-w-[240px]">Deskripsi Barang</th>
                    <th className="px-4 py-3 w-24 text-center">Qty</th>
                    <th className="px-4 py-3 min-w-[160px] text-right">Harga Satuan (Rp)</th>
                    <th className="px-4 py-3 min-w-[180px]">Alasan Retur</th>
                    <th className="px-4 py-3 min-w-[140px] text-right">Subtotal</th>
                    <th className="px-4 py-3 w-16 text-center">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-slate-700 bg-white dark:bg-slate-800">
                  {formData.items.map((item, index) => {
                    const sub = Number(item.qty || 0) * Number(item.unit_price || 0);
                    return (
                      <tr key={item.id} className="hover:bg-slate-50 dark:hover:bg-slate-700/30">
                        <td className="px-4 py-3 text-center text-slate-400 font-medium text-xs">{index + 1}</td>
                        <td className="px-4 py-3">
                          <input
                            type="text"
                            placeholder="Part No..."
                            value={item.part_number ?? ''}
                            onChange={(e) => handleItemChange(item.id, 'part_number', e.target.value)}
                            className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg text-sm font-mono text-slate-900 dark:text-white outline-none focus:border-blue-500"
                          />
                        </td>
                        <td className="px-4 py-3">
                          <input
                            required
                            type="text"
                            placeholder="Nama / deskripsi barang..."
                            value={item.description ?? ''}
                            onChange={(e) => handleItemChange(item.id, 'description', e.target.value)}
                            className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                          />
                        </td>
                        <td className="px-4 py-3">
                          <input
                            required
                            type="number"
                            min="1"
                            value={item.qty ?? 1}
                            onChange={(e) => handleItemChange(item.id, 'qty', Number(e.target.value))}
                            className="w-full px-2 py-1.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-center font-semibold text-slate-900 dark:text-white outline-none focus:border-blue-500"
                          />
                        </td>
                        <td className="px-4 py-3">
                          <input
                            type="number"
                            min="0"
                            value={item.unit_price ?? 0}
                            onChange={(e) => handleItemChange(item.id, 'unit_price', Number(e.target.value))}
                            className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-right text-slate-900 dark:text-white outline-none focus:border-blue-500"
                          />
                        </td>
                        <td className="px-4 py-3">
                          <select
                            value={item.reason ?? 'Barang Cacat / Rusak'}
                            onChange={(e) => handleItemChange(item.id, 'reason', e.target.value)}
                            className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
                          >
                            <option value="Barang Cacat / Rusak">Barang Cacat / Rusak</option>
                            <option value="Salah Kirim Tipe">Salah Kirim Tipe</option>
                            <option value="Tidak Sesuai Spesifikasi">Tidak Sesuai Spesifikasi</option>
                            <option value="Lainnya">Lainnya</option>
                          </select>
                        </td>
                        <td className="px-4 py-3 text-right font-semibold text-slate-800 dark:text-slate-100">
                          {formatRupiah(sub)}
                        </td>
                        <td className="px-4 py-3 text-center">
                          <button
                            type="button"
                            onClick={() => handleRemoveItemRow(item.id)}
                            disabled={formData.items.length === 1}
                            className="p-1.5 text-rose-500 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/20 disabled:opacity-30 rounded-lg transition cursor-pointer"
                            title="Hapus Baris"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="rounded-xl p-5 border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/80 flex justify-between items-center text-base font-bold">
              <span className="text-slate-900 dark:text-white">Total Nilai Retur:</span>
              <span className="text-blue-600 dark:text-blue-400 text-lg">
                {formatRupiah(calcTotalReturn(formData.items))}
              </span>
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-gray-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setViewMode('list')}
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
              <span>{saving ? 'Menyimpan...' : 'Simpan Sales Return'}</span>
            </button>
          </div>
        </form>
      ) : selectedReturn ? (
        /* ---------- DETAIL SALES RETURN ---------- */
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
                  Detail Sales Return —{' '}
                  <span className="font-mono text-blue-600 dark:text-blue-400">
                    {selectedReturn.returnNo}
                  </span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                  <Calendar className="w-3.5 h-3.5" /> Tanggal: {selectedReturn.date} | Ref. Invoice: {selectedReturn.invoiceNo || '-'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5" /> {selectedReturn.status || 'Selesai'}
              </span>
              <button
                type="button"
                onClick={() => {
                  const target = selectedReturn;
                  setSelectedReturn(null);
                  handleOpenEditForm(target);
                }}
                className="flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" /> Edit
              </button>
              <button
                type="button"
                onClick={() => handlePrint(selectedReturn)}
                className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-600 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" /> Cetak Nota Retur
              </button>
            </div>
          </div>

          <div className="bg-slate-50 dark:bg-slate-900/70 p-5 rounded-xl border border-slate-200 dark:border-slate-700 space-y-4 text-sm">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              <div>
                <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase mb-1">
                  Pelanggan (Customer)
                </p>
                <p className="font-bold text-slate-900 dark:text-white text-base">
                  {selectedReturn.customerName}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase mb-1">
                  Ref. Invoice &amp; Penyelesaian
                </p>
                <p className="font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                  {selectedReturn.invoiceNo || '-'} &bull; {selectedReturn.settlementType || 'Potong Piutang'}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase mb-1">
                  Total Nilai Retur
                </p>
                <p className="text-lg font-extrabold text-blue-600 dark:text-blue-400">
                  {formatRupiah(selectedReturn.amount ?? calcTotalReturn(selectedReturn.items))}
                </p>
              </div>
            </div>

            {selectedReturn.description && (
              <div className="pt-4 border-t border-slate-200 dark:border-slate-700">
                <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase mb-1">
                  Keterangan
                </p>
                <p className="text-slate-700 dark:text-slate-300">{selectedReturn.description}</p>
              </div>
            )}
          </div>

          <div className="overflow-x-auto border border-gray-200 dark:border-slate-700 rounded-xl">
            <table className="min-w-full divide-y divide-gray-200 dark:divide-slate-700">
              <thead className="bg-gray-50 dark:bg-slate-900">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Part Number</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Deskripsi Barang</th>
                  <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider w-24">Qty</th>
                  <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider w-40">Harga Satuan</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Alasan</th>
                  <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider w-40">Subtotal</th>
                </tr>
              </thead>
              <tbody className="bg-white dark:bg-slate-800 divide-y divide-gray-200 dark:divide-slate-700 text-sm">
                {(selectedReturn.items || []).length === 0 ? (
                  <tr>
                    <td colSpan="6" className="px-6 py-10 text-center text-slate-500 dark:text-slate-400">
                      Tidak ada rincian barang retur.
                    </td>
                  </tr>
                ) : (
                  selectedReturn.items.map((it, idx) => (
                    <tr key={it.id || idx} className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition">
                      <td className="px-4 py-3 font-mono text-xs text-blue-600 dark:text-blue-400">{it.part_number || '-'}</td>
                      <td className="px-4 py-3 font-medium text-slate-800 dark:text-slate-100">{it.description}</td>
                      <td className="px-4 py-3 text-center font-bold text-slate-900 dark:text-white">{it.qty}</td>
                      <td className="px-4 py-3 text-right text-slate-600 dark:text-slate-300">{formatRupiah(it.unit_price)}</td>
                      <td className="px-4 py-3 text-slate-500 dark:text-slate-400">{it.reason}</td>
                      <td className="px-4 py-3 text-right font-bold text-slate-900 dark:text-white">
                        {formatRupiah(Number(it.qty || 0) * Number(it.unit_price || 0))}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>

            {Array.isArray(selectedReturn.items) && selectedReturn.items.length > 0 && (
              <div className="bg-slate-50 dark:bg-slate-900/80 border-t border-gray-200 dark:border-slate-700 p-5 flex justify-end items-center gap-6 text-sm">
                <span className="font-bold text-slate-900 dark:text-white text-base">Total Nilai Retur:</span>
                <span className="font-extrabold text-blue-600 dark:text-blue-400 text-base w-40 text-right">
                  {formatRupiah(selectedReturn.amount ?? calcTotalReturn(selectedReturn.items))}
                </span>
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
                ? 'Semua Sales Return'
                : `Sales Return Bulan ${formatMonthLabel(monthFilter)}`}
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
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">No. Retur</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Tanggal</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Customer</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Ref. Invoice</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Penyelesaian</th>
                  <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Nilai Retur</th>
                  <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Aksi</th>
                </tr>
              </thead>
              <tbody className="bg-white dark:bg-slate-800 divide-y divide-gray-200 dark:divide-slate-700">
                {loading && returns.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="px-6 py-8 text-center text-sm text-slate-400">
                      <RefreshCw className="h-4 w-4 animate-spin inline mr-2" /> Memuat data retur penjualan...
                    </td>
                  </tr>
                ) : filteredReturns.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                      <div className="flex flex-col items-center justify-center space-y-2">
                        <RotateCcw className="w-10 h-10 text-slate-400 dark:text-slate-500" />
                        <p className="font-medium">
                          {searchTerm
                            ? `Tidak ada Sales Return yang cocok dengan "${searchTerm}".`
                            : 'Belum ada dokumen Retur Penjualan (Sales Return).'}
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  pagination.paginatedItems.map((item) => {
                    const rowValue = Number(item.amount ?? calcTotalReturn(item.items));
                    return (
                      <tr key={item.id} className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition">
                        <td className="px-6 py-4 whitespace-nowrap text-sm font-mono font-bold text-blue-600 dark:text-blue-400">
                          {item.returnNo}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500 dark:text-slate-300">
                          {item.date}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm font-semibold text-slate-900 dark:text-white">
                          {item.customerName}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm font-mono text-indigo-600 dark:text-indigo-400">
                          {item.invoiceNo || '-'}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm">
                          <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-100 dark:bg-slate-700/60 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-600 inline-flex items-center w-max">
                            {item.settlementType || 'Potong Piutang'}
                          </span>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-bold text-slate-900 dark:text-white">
                          {formatRupiah(rowValue)}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-center text-xs font-medium">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSelectedReturn(item)}
                              className="text-indigo-700 dark:text-indigo-200 bg-indigo-100 dark:bg-indigo-600/30 hover:bg-indigo-200 dark:hover:bg-indigo-600/50 border border-indigo-200 dark:border-indigo-500/40 px-2.5 py-1.5 rounded-md transition cursor-pointer inline-flex items-center gap-1"
                              title="Lihat Detail Retur"
                            >
                              <Eye className="h-3.5 w-3.5" /> Detail
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePrint(item)}
                              title="Cetak Nota Retur"
                              className="p-1.5 rounded-md text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 transition cursor-pointer"
                            >
                              <Printer className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenEditForm(item)}
                              title="Edit Retur"
                              className="p-1.5 rounded-md text-blue-600 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/15 hover:bg-blue-100 dark:hover:bg-blue-500/30 border border-blue-200 dark:border-blue-500/30 transition cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(item.id)}
                              title="Hapus Retur"
                              className="p-1.5 rounded-md text-rose-600 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/15 hover:bg-rose-100 dark:hover:bg-rose-500/30 border border-rose-200 dark:border-rose-500/30 transition cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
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
                Catatan History Sales Return Per Bulan
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Rekap retur penjualan otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk membuka rinciannya.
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
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Jumlah Retur</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Barang Kembali</th>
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
                          {rec.totalReturns} Nota Retur
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                          {rec.totalUnits} Unit
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-right text-sm font-bold text-blue-600 dark:text-blue-400">
                          {formatRupiah(rec.totalAmount)}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              disabled={rec.totalReturns === 0 || exporting}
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
                                    Rincian Sales Return — {rec.label}
                                  </h3>
                                  <p className="text-xs text-slate-500 dark:text-slate-400">
                                    Total {rec.totalReturns} nota retur ({rec.totalUnits} unit) • Total Nilai: {formatRupiah(rec.totalAmount)}
                                  </p>
                                </div>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={rec.totalReturns === 0 || exporting}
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
                                  Tidak ada catatan Sales Return pada bulan {rec.label}.
                                </p>
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                                    <thead>
                                      <tr className="text-left text-xs uppercase text-slate-500 dark:text-slate-400">
                                        <th className="py-2 px-3">Tanggal</th>
                                        <th className="py-2 px-3">No. Retur</th>
                                        <th className="py-2 px-3">Customer</th>
                                        <th className="py-2 px-3">Ref. Invoice</th>
                                        <th className="py-2 px-3">Penyelesaian</th>
                                        <th className="py-2 px-3 text-right">Nilai Retur</th>
                                        <th className="py-2 px-3 text-center">Aksi</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                      {rec.items.map((retItem, i) => {
                                        const rowValue = Number(retItem.amount ?? calcTotalReturn(retItem.items));
                                        return (
                                          <tr
                                            key={retItem.id || retItem.returnNo || i}
                                            className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                                          >
                                            <td className="py-2 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                              {extractCleanDate(retItem)}
                                            </td>
                                            <td className="py-2 px-3 font-mono font-bold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                                              {retItem.returnNo}
                                            </td>
                                            <td className="py-2 px-3 text-slate-800 dark:text-white font-medium">
                                              {retItem.customerName}
                                            </td>
                                            <td className="py-2 px-3 font-mono text-indigo-600 dark:text-indigo-400 text-xs">
                                              {retItem.invoiceNo || '-'}
                                            </td>
                                            <td className="py-2 px-3 text-slate-600 dark:text-slate-300 text-xs">
                                              {retItem.settlementType || 'Potong Piutang'}
                                            </td>
                                            <td className="py-2 px-3 text-right font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                                              {formatRupiah(rowValue)}
                                            </td>
                                            <td className="py-2 px-3 text-center whitespace-nowrap space-x-2">
                                              <button
                                                type="button"
                                                onClick={() => setSelectedReturn(retItem)}
                                                className="text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                              >
                                                <Eye className="h-3.5 w-3.5" /> Detail
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => handlePrint(retItem)}
                                                className="text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                              >
                                                <Printer className="h-3.5 w-3.5" /> Cetak
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => handleOpenEditForm(retItem)}
                                                className="text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                              >
                                                <Edit3 className="h-3.5 w-3.5" /> Edit
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => handleDelete(retItem.id)}
                                                className="text-rose-600 dark:text-rose-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                              >
                                                <Trash2 className="h-3.5 w-3.5" /> Hapus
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