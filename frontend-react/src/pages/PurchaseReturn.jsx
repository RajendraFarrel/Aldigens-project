import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import {
  Search, Plus, PlusCircle, ArrowLeft, Save, Trash2, Printer,
  CheckCircle2, RotateCcw, RefreshCw, Eye, PackageX, Calendar,
  List, History, ChevronRight, FileText, X,
} from 'lucide-react';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';
import api, { getPurchaseInvoices } from '../services/api';
import logoPerusahaan from '../../LOGO ALDIGENS2.jpeg';
import { swalConfirm, swalSuccess, swalError } from '../utils/swal';

const RETURN_STORAGE_KEY = 'aldigens_purchase_returns';
const PI_STORAGE_KEY = 'aldigens_purchase_invoices';

const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

const isValidDbId = (id) => {
  const num = Number(id);
  return Number.isInteger(num) && num > 0 && num < 2147483647;
};

const calcTotalReturn = (items = []) =>
  (Array.isArray(items) ? items : []).reduce(
    (sum, it) => sum + Number(it.qty || 0) * Number(it.unit_price || 0),
    0
  );

const normalizeReturnRecord = (item = {}) => {
  const items = Array.isArray(item.items) ? item.items : [];
  const totalAmount = Number(item.total_amount ?? item.amount ?? calcTotalReturn(items));
  return {
    ...item,
    return_number: item.return_number || item.return_no || '',
    supplier_name: item.supplier_name || item.vendor_name || '',
    ref_document: item.ref_document || item.invoice_ref || '',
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
  reason: 'Rusak / Cacat',
});

function buildReturnHtml(rawItem, { autoPrint = false, logoUrl = '' } = {}) {
  const item = normalizeReturnRecord(rawItem);
  const rows = Array.isArray(item.items) ? item.items : [];
  const totalValue = rows.reduce((sum, r) => sum + Number(r.qty || 0) * Number(r.unit_price || 0), 0);

  const logoTag = logoUrl
    ? `<img class="logo" src="${pEsc(logoUrl)}" alt="PT. Aldigens Putera Persada" onerror="this.style.display='none'" />`
    : '';

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Purchase Return ${pEsc(item.return_number)}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm 15mm; }
    * { box-sizing: border-box; }
    body { font-family: Arial, Helvetica, sans-serif; font-size: 11px; color: #000; margin: 0; }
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
    .sign-wrap { display: flex; justify-content: space-between; margin-top: 28px; text-align: center; }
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
      <div class="doc-title">NOTA RETUR PEMBELIAN</div>
      <div class="doc-no">No. ${pEsc(item.return_number)}</div>
    </div>
  </div>

  <div class="meta">
    <div><strong>Supplier:</strong> ${pEsc(item.supplier_name)}</div>
    <div><strong>Tanggal Retur:</strong> ${pEsc(extractCleanDate(item))}</div>
    <div><strong>Ref. Dokumen (PO/Invoice):</strong> ${pEsc(item.ref_document || '-')}</div>
    <div><strong>Jenis Penyelesaian:</strong> ${pEsc(item.settlement_type || 'Potong Tagihan')}</div>
    <div style="grid-column: 1 / -1;"><strong>Catatan:</strong> ${pEsc(item.notes || '-')}</div>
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
    <span>TOTAL NILAI RETUR PEMBELIAN :</span>
    <span>Rp ${pFmt(item.total_amount ?? totalValue)}</span>
  </div>

  <div class="sign-wrap">
    <div class="sign-col">
      <div>Penerima Barang Retur (Supplier),</div>
      <div class="space"></div>
      <div class="line"></div>
      <div>${pEsc(item.supplier_name)}</div>
    </div>
    <div class="sign-col">
      <div>${pEsc(PRINT_COMPANY.name)}</div>
      <div class="space"></div>
      <div><strong>${pEsc(PRINT_SIGNER.name)}</strong></div>
      <div class="line"></div>
      <div>${pEsc(PRINT_SIGNER.title)}</div>
    </div>
  </div>
  ${autoPrint ? '<script>window.onload = function () { window.focus(); setTimeout(function () { window.print(); }, 400); };</script>' : ''}
</body>
</html>`;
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
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [viewMode, setViewMode] = useState('list');
  const [activeTab, setActiveTab] = useState('list');
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [selectedHistoryYear, setSelectedHistoryYear] = useState(currentYear);
  const [expandedHistoryMonthKey, setExpandedHistoryMonthKey] = useState(null);

  const [selectedReturn, setSelectedReturn] = useState(null);
  const rowSeq = useRef(1);

  const [formData, setFormData] = useState({
    return_number: `PRET-${Math.floor(100000 + Math.random() * 900000)}`,
    date: new Date().toISOString().split('T')[0],
    supplier_name: '',
    ref_document: '',
    settlement_type: 'Potong Tagihan',
    status: 'Diproses',
    notes: '',
    items: [emptyItem(0)],
  });

  const fetchAllData = useCallback(async (isInitial = false) => {
    if (!isInitial) setLoading(true);
    try {
      const [retRes, invRes] = await Promise.allSettled([
        api.get('/purchase-returns', { timeout: 5000 }),
        getPurchaseInvoices(),
      ]);

      let apiReturns = [];
      if (retRes.status === 'fulfilled') {
        const raw = retRes.value?.data?.data || retRes.value?.data || [];
        apiReturns = Array.isArray(raw) ? raw.map(normalizeReturnRecord) : [];
      }
      const localRaw = JSON.parse(localStorage.getItem(RETURN_STORAGE_KEY) || '[]');
      const localReturns = Array.isArray(localRaw) ? localRaw.map(normalizeReturnRecord) : [];

      const mergedMap = new Map();
      localReturns.forEach((r) => {
        const key = String(r.return_number || r.id || '').trim().toLowerCase();
        if (key) mergedMap.set(key, r);
      });
      apiReturns.forEach((r) => {
        const key = String(r.return_number || r.id || '').trim().toLowerCase();
        if (key) {
          const existingLocal = mergedMap.get(key) || {};
          mergedMap.set(key, { ...existingLocal, ...r });
        }
      });
      const uniqueReturns = sortReturnsLatest(Array.from(mergedMap.values()));
      setReturns(uniqueReturns);
      localStorage.setItem(RETURN_STORAGE_KEY, JSON.stringify(uniqueReturns));

      const localInv = JSON.parse(localStorage.getItem(PI_STORAGE_KEY) || '[]');
      if (invRes.status === 'fulfilled') {
        const rawInv = invRes.value?.data?.data ?? invRes.value?.data ?? invRes.value ?? [];
        const apiInvList = Array.isArray(rawInv) ? rawInv : [];
        const mergedInvMap = new Map();
        (Array.isArray(localInv) ? localInv : []).forEach((inv) => {
          const key = inv.invoice_number || inv.supplier_invoice_number || inv.id;
          if (key) mergedInvMap.set(key, inv);
        });
        apiInvList.forEach((inv) => {
          const key = inv.invoice_number || inv.supplier_invoice_number || inv.id;
          if (key) mergedInvMap.set(key, inv);
        });
        const uniqueInv = Array.from(mergedInvMap.values());
        setPurchaseInvoices(uniqueInv);
        localStorage.setItem(PI_STORAGE_KEY, JSON.stringify(uniqueInv));
      } else {
        setPurchaseInvoices(Array.isArray(localInv) ? localInv : []);
      }
    } catch {
      const localReturns = JSON.parse(localStorage.getItem(RETURN_STORAGE_KEY) || '[]');
      setReturns(Array.isArray(localReturns) ? sortReturnsLatest(localReturns.map(normalizeReturnRecord)) : []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAllData(true);
  }, [fetchAllData]);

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
        String(item.return_number || '').toLowerCase().includes(q) ||
        String(item.supplier_name || '').toLowerCase().includes(q) ||
        String(item.ref_document || '').toLowerCase().includes(q)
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
      const doneCount = list.filter((r) => r.status === 'Selesai').length;
      const totalAmount = list.reduce(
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
        doneCount,
        processingCount: list.length - doneCount,
        totalAmount,
      });
    }
    return records;
  }, [returns, selectedHistoryYear, currentYear, currentMonth]);

  const handleOpenAddForm = () => {
    setFormData({
      return_number: `PRET-${Math.floor(100000 + Math.random() * 900000)}`,
      date: new Date().toISOString().split('T')[0],
      supplier_name: '',
      ref_document: '',
      settlement_type: 'Potong Tagihan',
      status: 'Diproses',
      notes: '',
      items: [emptyItem(rowSeq.current++)],
    });
    setViewMode('form');
  };

  const handleSelectReferenceInvoice = (invoiceNumber) => {
    if (!invoiceNumber) {
      setFormData((prev) => ({ ...prev, ref_document: '' }));
      return;
    }

    const found = purchaseInvoices.find(
      (inv) => (inv.invoice_number || inv.supplier_invoice_number) === invoiceNumber
    );
    if (!found) return;

    const supplierName = found.supplier?.supplier_name || found.supplier_name || '';
    const invItems = Array.isArray(found.items) ? found.items : [];
    const invNo = found.invoice_number || found.supplier_invoice_number;

    const mappedItems =
      invItems.length > 0
        ? invItems.map((it) => {
            const rawPrice = Number(it.unit_price ?? it.price ?? 0);
            const discPct = Number(it.discount ?? it.discount_percent ?? 0);
            const effectivePrice = discPct > 0 ? Math.round(rawPrice * (1 - discPct / 100)) : rawPrice;
            return {
              id: Date.now() + rowSeq.current++,
              part_number: it.part_number || it.product?.part_number || it.code || '',
              description: it.description || it.product_name || it.product?.name || it.name || '',
              qty: Number(it.qty ?? it.quantity ?? 1),
              unit_price: effectivePrice,
              reason: 'Rusak / Cacat',
            };
          })
        : [emptyItem(rowSeq.current++)];

    setFormData((prev) => ({
      ...prev,
      ref_document: invNo,
      supplier_name: supplierName || prev.supplier_name,
      notes: `Retur barang dari faktur ${invNo}`,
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

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);

    const totalAmount = calcTotalReturn(formData.items);
    const payload = {
      id: `pret-${Date.now()}`,
      ...formData,
      total_amount: totalAmount,
    };

    try {
      let savedRecord = normalizeReturnRecord(payload);

      try {
        const res = await api.post('/purchase-returns', payload);
        if (res?.data?.data) {
          savedRecord = normalizeReturnRecord({ ...payload, ...res.data.data });
        }
      } catch (apiErr) {
        if (apiErr?.response) {
          throw apiErr;
        }
      }

      const existing = JSON.parse(localStorage.getItem(RETURN_STORAGE_KEY) || '[]');
      const updatedList = sortReturnsLatest([
        savedRecord,
        ...(Array.isArray(existing) ? existing : [])
          .map(normalizeReturnRecord)
          .filter((x) => x.return_number !== savedRecord.return_number),
      ]);
      localStorage.setItem(RETURN_STORAGE_KEY, JSON.stringify(updatedList));
      setReturns(updatedList);

      swalSuccess('Retur Tersimpan', `${savedRecord.return_number} berhasil dicatat.`);
      fetchAllData(true);
      setViewMode('list');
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
    const nextStatus = item.status === 'Selesai' ? 'Diproses' : 'Selesai';
    try {
      if (isValidDbId(item.id)) {
        await api.put(`/purchase-returns/${item.id}`, { status: nextStatus });
      }
      const updated = returns.map((r) => (r.id === item.id ? { ...r, status: nextStatus } : r));
      setReturns(updated);
      localStorage.setItem(RETURN_STORAGE_KEY, JSON.stringify(updated));
      if (selectedReturn?.id === item.id) {
        setSelectedReturn({ ...item, status: nextStatus });
      }
      swalSuccess('Status Diperbarui', `Status retur diubah menjadi ${nextStatus}.`);
    } catch (err) {
      swalError('Gagal Memperbarui', err?.response?.data?.message || 'Gagal memperbarui status retur.');
    }
  };

  const handleDelete = async (id) => {
    const ok = await swalConfirm({
      title: 'Hapus Dokumen Retur?',
      text: 'Dokumen retur pembelian ini akan dihapus secara permanen.',
      confirmText: 'Ya, Hapus',
      cancelText: 'Batal',
      icon: 'warning',
    });
    if (!ok) return;

    try {
      if (isValidDbId(id)) {
        await api.delete(`/purchase-returns/${id}`);
      }
      const updated = returns.filter((item) => item.id !== id);
      setReturns(updated);
      localStorage.setItem(RETURN_STORAGE_KEY, JSON.stringify(updated));
      if (selectedReturn?.id === id) setSelectedReturn(null);
      swalSuccess('Terhapus', 'Dokumen retur pembelian berhasil dihapus.');
    } catch (err) {
      swalError('Gagal Menghapus', err?.response?.data?.message || 'Dokumen retur gagal dihapus.');
    }
  };

  const handlePrint = (item) => {
    if (!item) return;
    const logoUrl = new URL(logoPerusahaan, window.location.href).href;
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      swalError('Pop-up Diblokir', 'Izinkan pop-up pada browser untuk mencetak nota retur.');
      return;
    }
    printWindow.document.write(buildReturnHtml(item, { autoPrint: true, logoUrl }));
    printWindow.document.close();
  };

  const formatRupiah = (n) =>
    new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n || 0);

  const totalReturnAll = returns.reduce(
    (sum, r) => sum + Number(r.total_amount ?? calcTotalReturn(r.items)),
    0
  );
  const totalReturnedUnits = returns.reduce(
    (sum, r) => sum + (Array.isArray(r.items) ? r.items.reduce((s, i) => s + Number(i.qty || 0), 0) : 0),
    0
  );

  return (
    <div className="p-6 bg-white dark:bg-slate-800 rounded-lg shadow space-y-5">
      {viewMode === 'list' && !selectedReturn && (
        <>
          {/* KPI Summary Cards & Search Bar (seragam dengan Purchase Invoice) */}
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
                  {formatRupiah(totalReturnAll)}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {returns.length} dokumen nota retur
                </p>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Dokumen &amp; Item Diretur
                </span>
                <PackageX className="h-5 w-5 text-sky-400" />
              </div>
              <div className="mt-2">
                <p className="text-2xl font-bold text-sky-600 dark:text-sky-400">
                  {returns.length} Nota Retur ({totalReturnedUnits} Unit)
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {returns.filter((r) => r.status !== 'Selesai').length} nota dalam proses penyelesaian
                </p>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-center">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                Cari No. Retur / PO / Supplier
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

      {/* Mode Form Input Retur */}
      {viewMode === 'form' ? (
        <div className="space-y-6">
          <div className="flex items-center justify-between pb-4 border-b border-gray-200 dark:border-slate-700">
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
                  Buat Retur Pembelian (Purchase Return)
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
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  No. Retur *
                </label>
                <input
                  type="text"
                  required
                  value={formData.return_number}
                  onChange={(e) => setFormData({ ...formData, return_number: e.target.value })}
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
                  onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Tarik dari Purchase Invoice (Opsional)
                </label>
                <select
                  value={formData.ref_document}
                  onChange={(e) => handleSelectReferenceInvoice(e.target.value)}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
                >
                  <option value="">-- Pilih No. Purchase Invoice ({purchaseInvoices.length}) --</option>
                  {purchaseInvoices.map((inv, idx) => {
                    const invNo = inv.invoice_number || inv.supplier_invoice_number;
                    return (
                      <option key={inv.id || idx} value={invNo}>
                        {invNo} - {inv.supplier?.supplier_name || inv.supplier_name || 'Supplier'}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Nama Supplier *
                </label>
                <input
                  required
                  type="text"
                  placeholder="Contoh: PT. Garda Teknik Mandiri"
                  value={formData.supplier_name}
                  onChange={(e) => setFormData({ ...formData, supplier_name: e.target.value })}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Ref. PO / Invoice Manual
                </label>
                <input
                  type="text"
                  placeholder="Contoh: PI-1042 / PO-2026-001"
                  value={formData.ref_document}
                  onChange={(e) => setFormData({ ...formData, ref_document: e.target.value })}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Jenis Penyelesaian Retur
                </label>
                <select
                  value={formData.settlement_type}
                  onChange={(e) => setFormData({ ...formData, settlement_type: e.target.value })}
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
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                />
              </div>
            </div>

            {/* Tabel Item Diretur */}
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

              <div className="border border-gray-200 dark:border-slate-700 rounded-xl overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-gray-50 dark:bg-slate-900 text-gray-500 dark:text-slate-400 text-xs uppercase font-semibold">
                    <tr>
                      <th className="px-4 py-3 w-12 text-center">#</th>
                      <th className="px-4 py-3 w-40">Part Number</th>
                      <th className="px-4 py-3 min-w-[200px]">Deskripsi Barang *</th>
                      <th className="px-4 py-3 w-24 text-center">Qty *</th>
                      <th className="px-4 py-3 w-40 text-right">Harga Satuan (Rp)</th>
                      <th className="px-4 py-3 w-44">Alasan Retur</th>
                      <th className="px-4 py-3 w-36 text-right">Subtotal</th>
                      <th className="px-4 py-3 w-14 text-center">Aksi</th>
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
                              required
                              type="text"
                              placeholder="Part No..."
                              value={item.part_number}
                              onChange={(e) => handleItemChange(item.id, 'part_number', e.target.value)}
                              className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg text-sm font-mono text-slate-900 dark:text-white outline-none focus:border-blue-500"
                            />
                          </td>
                          <td className="px-4 py-3">
                            <input
                              required
                              type="text"
                              placeholder="Nama / deskripsi barang..."
                              value={item.description}
                              onChange={(e) => handleItemChange(item.id, 'description', e.target.value)}
                              className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                            />
                          </td>
                          <td className="px-4 py-3">
                            <input
                              required
                              type="number"
                              min="1"
                              value={item.qty}
                              onChange={(e) => handleItemChange(item.id, 'qty', Number(e.target.value))}
                              className="w-full px-2 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-center font-bold text-slate-900 dark:text-white outline-none focus:border-blue-500"
                            />
                          </td>
                          <td className="px-4 py-3">
                            <input
                              type="number"
                              min="0"
                              value={item.unit_price}
                              onChange={(e) => handleItemChange(item.id, 'unit_price', Number(e.target.value))}
                              className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-right text-slate-900 dark:text-white outline-none focus:border-blue-500"
                            />
                          </td>
                          <td className="px-4 py-3">
                            <select
                              value={item.reason}
                              onChange={(e) => handleItemChange(item.id, 'reason', e.target.value)}
                              className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
                            >
                              <option value="Rusak / Cacat">Rusak / Cacat</option>
                              <option value="Salah Spesifikasi">Salah Spesifikasi</option>
                              <option value="Kelebihan Kirim">Kelebihan Kirim</option>
                              <option value="Lainnya">Lainnya</option>
                            </select>
                          </td>
                          <td className="px-4 py-3 text-right font-bold text-amber-600 dark:text-amber-400 whitespace-nowrap">
                            {formatRupiah(sub)}
                          </td>
                          <td className="px-4 py-3 text-center">
                            <button
                              type="button"
                              onClick={() => handleRemoveItemRow(item.id)}
                              disabled={formData.items.length === 1}
                              className="p-1.5 hover:bg-rose-500/20 text-rose-500 dark:text-rose-400 disabled:opacity-30 rounded-lg transition cursor-pointer"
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

              <div className="flex justify-end mt-4">
                <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 rounded-xl px-5 py-3 flex items-center gap-6">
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
                {saving ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                <span>{saving ? 'Menyimpan...' : 'Simpan Retur Pembelian'}</span>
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
                  Detail Purchase Return — <span className="font-mono text-amber-600 dark:text-amber-400">{selectedReturn.return_number}</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                  <Calendar className="w-3.5 h-3.5" /> {extractCleanDate(selectedReturn)}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleToggleStatus(selectedReturn)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition ${
                  selectedReturn.status === 'Selesai'
                    ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                    : 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/30'
                }`}
                title="Klik untuk ubah status"
              >
                {selectedReturn.status === 'Selesai' ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : (
                  <RotateCcw className="w-3.5 h-3.5" />
                )}
                {selectedReturn.status || 'Diproses'}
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

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-slate-50 dark:bg-slate-900/70 p-5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm">
            <div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 uppercase font-semibold">Supplier Tujuan Retur</p>
              <p className="font-bold text-slate-900 dark:text-white mt-0.5">{selectedReturn.supplier_name}</p>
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
          </div>

          <div className="border border-gray-200 dark:border-slate-700 rounded-xl overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-gray-50 dark:bg-slate-900 text-gray-500 dark:text-slate-400 text-xs uppercase border-b border-gray-200 dark:border-slate-700">
                <tr>
                  <th className="px-4 py-3">Part Number</th>
                  <th className="px-4 py-3">Deskripsi Barang</th>
                  <th className="px-4 py-3 text-center">Qty</th>
                  <th className="px-4 py-3 text-right">Harga Satuan</th>
                  <th className="px-4 py-3">Alasan</th>
                  <th className="px-4 py-3 text-right">Subtotal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-slate-700">
                {(selectedReturn.items || []).map((it, idx) => (
                  <tr key={it.id || idx}>
                    <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-300">{it.part_number || '-'}</td>
                    <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">{it.description}</td>
                    <td className="px-4 py-3 text-center font-bold text-slate-700 dark:text-slate-200">{it.qty}</td>
                    <td className="px-4 py-3 text-right text-slate-600 dark:text-slate-300">{formatRupiah(it.unit_price)}</td>
                    <td className="px-4 py-3 text-slate-500 dark:text-slate-400">{it.reason}</td>
                    <td className="px-4 py-3 text-right font-bold text-amber-600 dark:text-amber-400">
                      {formatRupiah(Number(it.qty || 0) * Number(it.unit_price || 0))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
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
                    const isDone = item.status === 'Selesai';
                    return (
                      <tr key={item.id} className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition">
                        <td className="px-6 py-4 whitespace-nowrap text-sm">
                          <div className="font-mono font-bold text-amber-600 dark:text-amber-400">
                            {item.return_number}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {item.supplier_name}
                          </div>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500 dark:text-slate-300">
                          {extractCleanDate(item)}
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
                              onClick={() => setSelectedReturn(item)}
                              className="text-indigo-700 dark:text-indigo-200 bg-indigo-100 dark:bg-indigo-600/30 hover:bg-indigo-200 dark:hover:bg-indigo-600/50 border border-indigo-200 dark:border-indigo-500/40 px-2.5 py-1.5 rounded-md transition cursor-pointer inline-flex items-center gap-1"
                              title="Lihat Detail Retur"
                            >
                              <Eye className="h-3.5 w-3.5" /> Detail
                            </button>

                            <button
                              type="button"
                              onClick={() => handlePrint(item)}
                              className="text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 px-2.5 py-1.5 rounded-md transition cursor-pointer inline-flex items-center gap-1"
                              title="Cetak Nota Retur"
                            >
                              <Printer className="h-3.5 w-3.5" /> Cetak
                            </button>

                            <button
                              type="button"
                              onClick={() => handleDelete(item.id)}
                              className="text-rose-600 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/20 hover:bg-rose-100 dark:hover:bg-rose-500/35 border border-rose-200 dark:border-rose-500/30 p-1.5 rounded-md transition cursor-pointer inline-flex items-center"
                              title="Hapus Retur"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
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
                Catatan History Purchase Return Per Bulan
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Rekap retur pembelian otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk langsung membuka rinciannya.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase">Tahun:</span>
              <select
                value={selectedHistoryYear}
                onChange={(e) => {
                  setSelectedHistoryYear(Number(e.target.value));
                  setExpandedHistoryMonthKey(null);
                }}
                className="px-3 py-1.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-white rounded-lg text-sm font-semibold"
              >
                {availableYears.map((yr) => (
                  <option key={yr} value={yr}>{yr}</option>
                ))}
              </select>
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
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedHistoryMonthKey(isSelected ? null : rec.key);
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30 transition cursor-pointer"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            <span>{isSelected ? 'Tutup Rincian' : 'Lihat Rincian'}</span>
                            <ChevronRight className={`h-3.5 w-3.5 transition-transform ${isSelected ? 'rotate-90' : ''}`} />
                          </button>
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
                                    Total {rec.totalRetur} nota retur • Nilai Keseluruhan: {formatRupiah(rec.totalAmount)}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setExpandedHistoryMonthKey(null)}
                                  className="text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white px-2.5 py-1 rounded bg-slate-200 dark:bg-slate-800 cursor-pointer"
                                >
                                  Tutup
                                </button>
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
                                        return (
                                          <tr key={ret.id || i} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                            <td className="py-2 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">{extractCleanDate(ret)}</td>
                                            <td className="py-2 px-3 font-mono font-bold text-amber-600 dark:text-amber-400 whitespace-nowrap">
                                              {ret.return_number}
                                            </td>
                                            <td className="py-2 px-3 text-slate-800 dark:text-white font-medium">{ret.supplier_name}</td>
                                            <td className="py-2 px-3 font-mono text-blue-600 dark:text-blue-400 text-xs">{ret.ref_document || '-'}</td>
                                            <td className="py-2 px-3 text-right font-semibold text-amber-600 dark:text-amber-400 whitespace-nowrap">
                                              {formatRupiah(val)}
                                            </td>
                                            <td className="py-2 px-3 text-center whitespace-nowrap">
                                              <span
                                                className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                                                  ret.status === 'Selesai'
                                                    ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                                                    : 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                                                }`}
                                              >
                                                {ret.status || 'Diproses'}
                                              </span>
                                            </td>
                                            <td className="py-2 px-3 text-center whitespace-nowrap space-x-2">
                                              <button
                                                type="button"
                                                onClick={() => setSelectedReturn(ret)}
                                                className="text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                              >
                                                <Eye className="h-3.5 w-3.5" /> Detail
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => handlePrint(ret)}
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