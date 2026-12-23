import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Receipt, Plus, ArrowLeft, Save, Printer, CheckCircle2,
  RefreshCw, Calendar, Wallet, Search, Eye, Trash2,
  List, History, ChevronRight, FileText, XCircle,
} from 'lucide-react';
import api from '../services/api';
import logoPerusahaan from '../../LOGO ALDIGENS2.jpeg';
import { swalError, swalConfirm, swalToast } from '../utils/swal';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';

const RECEIPT_STORAGE_KEY = 'aldigens_sales_receipts';
const INVOICE_STORAGE_KEY = 'aldigens_invoices';

const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

const extractCleanDate = (item) => {
  const raw = String(item?.date || item?.payment_date || item?.created_at || '');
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

const isValidDbId = (id) => {
  const num = Number(id);
  return Number.isInteger(num) && num > 0 && num < 2147483647;
};

const normalizeReceiptRecord = (r = {}) => ({
  ...r,
  id: r.id ?? null,
  receipt_number: r.receipt_number ?? r.form_no ?? '-',
  date: extractCleanDate(r) || new Date().toISOString().split('T')[0],
  invoice_number: r.invoice_number ?? r.bill_to_no ?? '-',
  customer_name: r.customer_name ?? r.name ?? '-',
  amount_received: Number(r.amount_received ?? r.amount ?? 0),
  payment_method: r.payment_method ?? 'Transfer Bank',
  bank_account: r.bank_account ?? 'Bank Permata (070.224.339-4)',
  notes: r.notes ?? r.description ?? '',
});

const calcInvoiceGrandTotal = (inv) => {
  if (!inv) return 0;
  const direct = Number(inv.grand_total ?? inv.total_amount ?? 0);
  if (direct > 0) return direct;
  const sub = (inv.items || []).reduce((acc, it) => {
    const qty = Number(it.qty ?? it.quantity ?? 0);
    const price = Number(it.unit_price ?? it.price ?? 0);
    const disc = Number(it.discount ?? it.discount_percent ?? 0);
    return acc + qty * price * (1 - disc / 100);
  }, 0);
  const taxPct = Number(inv.tax_percentage ?? 0);
  return Math.round(sub * (1 + taxPct / 100));
};

function buildReceiptHtml(rec, { logoUrl = '' } = {}) {
  const logoTag = logoUrl
    ? `<img class="logo" src="${pEsc(logoUrl)}" alt="PT. Aldigens Putera Persada" onerror="this.style.display='none'" />`
    : '';

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Sales Receipt ${pEsc(rec.receipt_number)}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm 15mm; }
    * { box-sizing: border-box; }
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
    .box { margin-top: 14px; border: 1px solid #000; padding: 12px; }
    .row { display: flex; padding: 5px 0; border-bottom: 1px dashed #ccc; }
    .row:last-child { border-bottom: none; }
    .lbl { width: 170px; font-weight: 700; }
    .val { flex: 1; }
    .amount-box { margin-top: 14px; border: 2px solid #000; background: #f3f4f6; padding: 10px 14px; display: flex; justify-content: space-between; align-items: center; font-size: 13px; font-weight: 700; }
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
      <div class="doc-title">BUKTI PENERIMAAN PEMBAYARAN</div>
      <div class="doc-no">No. ${pEsc(rec.receipt_number)}</div>
    </div>
  </div>

  <div class="box">
    <div class="row"><div class="lbl">Tanggal Terima</div><div class="val">: ${pEsc(rec.date)}</div></div>
    <div class="row"><div class="lbl">Diterima Dari (Customer)</div><div class="val">: <strong>${pEsc(rec.customer_name)}</strong></div></div>
    <div class="row"><div class="lbl">Referensi No. Invoice</div><div class="val">: ${pEsc(rec.invoice_number)}</div></div>
    <div class="row"><div class="lbl">Metode Pembayaran</div><div class="val">: ${pEsc(rec.payment_method)}</div></div>
    <div class="row"><div class="lbl">Masuk Ke Akun</div><div class="val">: ${pEsc(rec.bank_account)}</div></div>
    <div class="row"><div class="lbl">Keterangan</div><div class="val">: ${pEsc(rec.notes || '-')}</div></div>
  </div>

  <div class="amount-box">
    <span>JUMLAH DITERIMA :</span>
    <span>Rp ${pFmt(rec.amount_received)}</span>
  </div>

  <div class="sign-wrap">
    <div class="sign-col">
      <div>Penyetor / Pelanggan,</div>
      <div class="space"></div>
      <div class="line"></div>
      <div>${pEsc(rec.customer_name)}</div>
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

export default function SalesReceipt() {
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  // Data transaksi wajib bersumber dari API server agar sinkron di semua perangkat LAN
  const [receipts, setReceipts] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [receiptsLoadFailed, setReceiptsLoadFailed] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [selectedReceipt, setSelectedReceipt] = useState(null);
  const [saving, setSaving] = useState(false);
  const [deletingKey, setDeletingKey] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [error, setError] = useState('');

  // Tab & Filter Bulan
  const [activeTab, setActiveTab] = useState('list');
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [selectedHistoryYear, setSelectedHistoryYear] = useState(currentYear);
  const [expandedHistoryMonthKey, setExpandedHistoryMonthKey] = useState(null);

  const [formData, setFormData] = useState({
    receipt_number: `SR-${Math.floor(100000 + Math.random() * 900000)}`,
    date: new Date().toISOString().split('T')[0],
    invoice_id: '',
    invoice_number: '',
    customer_name: '',
    invoice_total: 0,
    already_paid: 0,
    remaining_balance: 0,
    amount_received: '',
    payment_method: 'Transfer Bank',
    bank_account: 'Bank Permata (070.224.339-4)',
    notes: '',
  });

  const fetchAllData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setLoadError('');
    const errors = [];

    try {
      const [recRes, invRes] = await Promise.allSettled([
        api.get('/sales-receipts', { timeout: 15000 }),
        api.get('/invoices', { timeout: 15000 }),
      ]);

      if (recRes.status === 'fulfilled') {
        const raw = recRes.value.data?.data?.data ?? recRes.value.data?.data ?? recRes.value.data;
        if (!Array.isArray(raw)) {
          const msg = 'Format respons /sales-receipts tidak berupa array.';
          console.error(msg, recRes.value.data);
          errors.push(`Gagal memuat Sales Receipt: ${msg}`);
          setReceipts([]);
          setReceiptsLoadFailed(true);
        } else {
          const apiReceipts = raw.map(normalizeReceiptRecord);
          setReceipts(apiReceipts);
          setReceiptsLoadFailed(false);
          try {
            localStorage.setItem(RECEIPT_STORAGE_KEY, JSON.stringify(apiReceipts));
          } catch {
            // abaikan jika kuota storage penuh
          }
          setSelectedReceipt((prev) => {
            if (!prev) return null;
            return apiReceipts.find(
              (r) => (r.id && prev.id && r.id === prev.id) || r.receipt_number === prev.receipt_number
            ) || null;
          });
        }
      } else {
        const status = recRes.reason?.response?.status;
        const msg = recRes.reason?.response?.data?.message || recRes.reason?.message;
        const fullMsg = `Gagal memuat Sales Receipt${status ? ` [HTTP ${status}]` : ''}: ${msg}`;
        console.error(fullMsg, recRes.reason?.response?.data || recRes.reason);
        errors.push(fullMsg);
        setReceipts([]);
        setReceiptsLoadFailed(true);
      }

      if (invRes.status === 'fulfilled') {
        const rawInv = invRes.value.data?.data?.data ?? invRes.value.data?.data ?? invRes.value.data;
        if (!Array.isArray(rawInv)) {
          const msg = 'Format respons /invoices tidak berupa array.';
          console.error(msg, invRes.value.data);
          errors.push(`Gagal memuat Invoice: ${msg}`);
          setInvoices([]);
        } else {
          setInvoices(rawInv);
          try {
            localStorage.setItem(INVOICE_STORAGE_KEY, JSON.stringify(rawInv));
          } catch {
            // abaikan jika kuota storage penuh
          }
        }
      } else {
        const status = invRes.reason?.response?.status;
        const msg = invRes.reason?.response?.data?.message || invRes.reason?.message;
        const fullMsg = `Gagal memuat Invoice${status ? ` [HTTP ${status}]` : ''}: ${msg}`;
        console.error(fullMsg, invRes.reason?.response?.data || invRes.reason);
        errors.push(fullMsg);
        setInvoices([]);
      }

      if (errors.length > 0) {
        setLoadError(errors.join(' | '));
        if (!silent) {
          swalError('Gagal Memuat Data', errors.join('\n'));
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAllData(false);
  }, [fetchAllData]);

  // Hitung total terbayar per nomor invoice dari riwayat Sales Receipt
  const paidByInvoiceMap = useMemo(() => {
    const map = {};
    receipts.forEach((r) => {
      const key = String(r.invoice_number || '').trim();
      if (!key || key === '-') return;
      map[key] = (map[key] || 0) + Number(r.amount_received || r.amount || 0);
    });
    return map;
  }, [receipts]);

  // Hanya tampilkan Invoice belum lunas jika riwayat Sales Receipt sukses dimuat
  const unpaidInvoices = useMemo(() => {
    if (receiptsLoadFailed) return [];
    return invoices
      .map((inv) => {
        const invKey = String(inv.invoice_number || '').trim();
        const total = calcInvoiceGrandTotal(inv);
        const hasMappedReceipt = invKey && Object.prototype.hasOwnProperty.call(paidByInvoiceMap, invKey);
        const paid = hasMappedReceipt ? paidByInvoiceMap[invKey] : Number(inv.paid_amount || 0);
        const remaining = Math.max(0, total - paid);
        return { ...inv, _total: total, _paid: paid, _remaining: remaining };
      })
      .filter((inv) => !['Paid', 'Cancelled'].includes(inv.status) && inv._remaining > 0);
  }, [invoices, paidByInvoiceMap, receiptsLoadFailed]);

  const availableMonthOptions = useMemo(() => {
    const set = new Set();
    receipts.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) set.add(ym.key);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [receipts]);

  const filteredReceipts = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return receipts.filter((r) => {
      if (monthFilter !== 'ALL') {
        const ym = extractYearMonth(extractCleanDate(r));
        if (ym?.key !== monthFilter) return false;
      }
      if (!q) return true;
      return (
        String(r.receipt_number || '').toLowerCase().includes(q) ||
        String(r.invoice_number || '').toLowerCase().includes(q) ||
        String(r.customer_name || '').toLowerCase().includes(q)
      );
    });
  }, [receipts, searchTerm, monthFilter]);

  const pagination = usePagination(filteredReceipts, 10);

  // Rekap History Per Bulan (Januari s/d Bulan Berjalan)
  const availableYears = useMemo(() => {
    const years = new Set([currentYear]);
    receipts.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) years.add(ym.year);
    });
    return Array.from(years).sort((a, b) => b - a);
  }, [receipts, currentYear]);

  const monthlyHistoryRecords = useMemo(() => {
    const maxMonth = selectedHistoryYear === currentYear ? currentMonth : 12;
    const grouped = new Map();

    receipts.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (!ym || ym.year !== selectedHistoryYear) return;
      if (!grouped.has(ym.key)) grouped.set(ym.key, []);
      grouped.get(ym.key).push(item);
    });

    const records = [];
    for (let m = maxMonth; m >= 1; m -= 1) {
      const key = `${selectedHistoryYear}-${String(m).padStart(2, '0')}`;
      const list = grouped.get(key) || [];
      const totalAmount = list.reduce(
        (sum, r) => sum + Number(r.amount_received ?? r.amount ?? 0),
        0
      );

      records.push({
        key,
        month: m,
        year: selectedHistoryYear,
        label: `${MONTHS_ID[m - 1]} ${selectedHistoryYear}`,
        isPastMonth: selectedHistoryYear < currentYear || m < currentMonth,
        items: list,
        totalReceipts: list.length,
        totalAmount,
      });
    }
    return records;
  }, [receipts, selectedHistoryYear, currentYear, currentMonth]);

  const resetForm = () => {
    setFormData({
      receipt_number: `SR-${Math.floor(100000 + Math.random() * 900000)}`,
      date: new Date().toISOString().split('T')[0],
      invoice_id: '',
      invoice_number: '',
      customer_name: '',
      invoice_total: 0,
      already_paid: 0,
      remaining_balance: 0,
      amount_received: '',
      payment_method: 'Transfer Bank',
      bank_account: 'Bank Permata (070.224.339-4)',
      notes: '',
    });
    setError('');
  };

  const handleSelectInvoice = (invoiceNumber) => {
    const target = String(invoiceNumber || '').trim();
    if (!target) {
      resetForm();
      return;
    }
    const found = unpaidInvoices.find((inv) => String(inv.invoice_number || '').trim() === target);
    if (!found) return;

    setFormData((prev) => ({
      ...prev,
      invoice_id: found.id || '',
      invoice_number: found.invoice_number,
      customer_name: found.customer_name || '',
      invoice_total: found._total,
      already_paid: found._paid,
      remaining_balance: found._remaining,
      amount_received: found._remaining,
      notes: `Pelunasan Invoice ${found.invoice_number} - ${found.customer_name}`,
    }));
    setError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const received = Number(formData.amount_received || 0);

    if (!formData.invoice_number && !formData.customer_name.trim()) {
      setError('Pilih nomor Invoice atau isi nama customer terlebih dahulu.');
      return;
    }
    if (received <= 0) {
      setError('Nominal pembayaran diterima harus lebih besar dari 0.');
      return;
    }
    if (formData.invoice_number && received > formData.remaining_balance + 1) {
      setError(`Nominal diterima melebihi sisa tagihan (${formatRupiah(formData.remaining_balance)}).`);
      return;
    }

    setSaving(true);
    setError('');

    const apiPayload = {
      receipt_number: formData.receipt_number.trim(),
      form_no: formData.receipt_number.trim(),
      date: formData.date,
      payment_date: formData.date,
      invoice_id: isValidDbId(formData.invoice_id) ? Number(formData.invoice_id) : null,
      invoice_number: formData.invoice_number || null,
      bill_to_no: formData.invoice_number || null,
      customer_name: formData.customer_name.trim(),
      name: formData.customer_name.trim(),
      amount_received: received,
      amount: received,
      payment_method: formData.payment_method,
      bank_account: formData.bank_account,
      notes: formData.notes,
      description: formData.notes,
    };

    try {
      const res = await api.post('/sales-receipts', apiPayload, { timeout: 15000 });
      const rawCreated = res.data?.data ?? res.data;
      const apiCreated = rawCreated && typeof rawCreated === 'object' && !Array.isArray(rawCreated) ? rawCreated : {};
      const savedRecord = normalizeReceiptRecord({
        ...apiPayload,
        ...apiCreated,
      });

      const updatedReceipts = [
        savedRecord,
        ...receipts.filter((r) => r.receipt_number !== savedRecord.receipt_number),
      ];
      setReceipts(updatedReceipts);
      try {
        localStorage.setItem(RECEIPT_STORAGE_KEY, JSON.stringify(updatedReceipts));
      } catch {
        // abaikan jika kuota storage penuh
      }

      swalToast(
        res.data?.message || `${formData.receipt_number} berhasil disimpan & saldo piutang diperbarui.`,
        'success'
      );
      setIsCreating(false);
      resetForm();
      await fetchAllData(true);
    } catch (err) {
      const status = err.response?.status;
      const serverMsg =
        err.response?.data?.message ||
        (err.response?.data?.errors ? Object.values(err.response.data.errors).flat().join(', ') : null) ||
        err.message;
      const prefix = status ? `[HTTP ${status}] ` : '';
      setError(`Gagal menyimpan: ${prefix}${serverMsg}`);
      swalError('Gagal Menyimpan Sales Receipt', `${prefix}${serverMsg}`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (rec) => {
    if (!rec) return;
    if (!isValidDbId(rec.id)) {
      swalError(
        'Data Belum Tersinkron',
        'ID Sales Receipt tidak valid di database. Silakan refresh halaman terlebih dahulu.'
      );
      return;
    }

    const ok = await swalConfirm(
      'Hapus Sales Receipt?',
      `Kwitansi ${rec.receipt_number} senilai ${formatRupiah(rec.amount_received || rec.amount)} akan dihapus dan saldo piutang Invoice akan disesuaikan kembali.`
    );
    if (!ok) return;

    setDeletingKey(rec.id);
    try {
      await api.delete(`/sales-receipts/${rec.id}`, { timeout: 15000 });
      const updated = receipts.filter((x) => x.id !== rec.id && x.receipt_number !== rec.receipt_number);
      setReceipts(updated);
      try {
        localStorage.setItem(RECEIPT_STORAGE_KEY, JSON.stringify(updated));
      } catch {
        // abaikan jika kuota storage penuh
      }
      if (selectedReceipt?.receipt_number === rec.receipt_number) setSelectedReceipt(null);
      swalToast('Sales Receipt berhasil dihapus.', 'success');
      await fetchAllData(true);
    } catch (err) {
      const status = err.response?.status;
      const msg = err.response?.data?.message || err.message;
      swalError('Gagal Menghapus', `${status ? `[HTTP ${status}] ` : ''}${msg}`);
    } finally {
      setDeletingKey(null);
    }
  };

  const formatRupiah = (n) =>
    new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n || 0);

  const printReceipt = (rec) => {
    if (!rec) return;
    const logoUrl = new URL(logoPerusahaan, window.location.origin).href;
    const htmlContent = buildReceiptHtml(normalizeReceiptRecord(rec), { logoUrl });

    const oldFrame = document.getElementById('print-sales-receipt-frame');
    if (oldFrame) oldFrame.remove();

    const iframe = document.createElement('iframe');
    iframe.id = 'print-sales-receipt-frame';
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

  const totalReceivedAll = receipts.reduce((sum, r) => sum + Number(r.amount_received || r.amount || 0), 0);
  const totalOutstandingAll = unpaidInvoices.reduce((sum, inv) => sum + Number(inv._remaining || 0), 0);

  return (
    <div className="p-4 md:p-8 w-full max-w-full space-y-6">
      {!isCreating && !selectedReceipt && (
        <>
          {/* Header */}
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-slate-900 p-6 rounded-2xl border border-slate-800 shadow-sm">
            <div className="flex items-center gap-4">
              <div className="bg-emerald-600 p-3 rounded-xl shadow">
                <Receipt className="h-6 w-6 text-white" />
              </div>
              <div>
                <h1 className="text-2xl font-extrabold text-white tracking-tight">Sales Receipt</h1>
                <p className="text-sm text-slate-400 mt-1">
                  Catat pelunasan &amp; termin pembayaran Invoice dari pelanggan ke Kas / Bank.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => fetchAllData(false)}
                className="p-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 transition cursor-pointer"
                title="Muat ulang data dari server"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => { resetForm(); fetchAllData(true); setIsCreating(true); }}
                className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white px-5 py-2.5 rounded-xl font-semibold shadow-lg shadow-emerald-600/20 transition cursor-pointer"
              >
                <Plus className="w-5 h-5" />
                <span>Input Penerimaan</span>
              </button>
            </div>
          </div>

          {/* Ringkasan Piutang & Penerimaan */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex items-center justify-between">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-slate-400">Total Pembayaran Diterima</p>
                <p className="text-xl font-extrabold text-emerald-400 mt-1">{formatRupiah(totalReceivedAll)}</p>
                <p className="text-xs text-slate-500 mt-1">{receipts.length} transaksi kwitansi</p>
              </div>
              <div className="p-3 bg-emerald-500/15 text-emerald-400 rounded-xl">
                <Wallet className="w-6 h-6" />
              </div>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex items-center justify-between">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-slate-400">Sisa Piutang Belum Lunas</p>
                <p className="text-xl font-extrabold text-amber-400 mt-1">
                  {receiptsLoadFailed ? '-' : formatRupiah(totalOutstandingAll)}
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  {receiptsLoadFailed ? 'Menunggu sinkronisasi kwitansi' : `${unpaidInvoices.length} invoice menunggu pelunasan`}
                </p>
              </div>
              <div className="p-3 bg-amber-500/15 text-amber-400 rounded-xl">
                <Receipt className="w-6 h-6" />
              </div>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col justify-center">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">Cari Kwitansi / Invoice</label>
              <div className="relative">
                <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                <input
                  type="text"
                  placeholder="No. Receipt, No. Invoice, atau Customer..."
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    pagination.setCurrentPage(1);
                  }}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-10 pr-4 py-2.5 text-sm text-slate-100 outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>
          </div>

          {/* Switcher Tab Daftar & History Per Bulan */}
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 bg-slate-900 p-4 rounded-2xl border border-slate-800 shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveTab('list')}
                className={`px-4 py-2 rounded-xl text-sm font-semibold flex items-center gap-2 transition cursor-pointer ${
                  activeTab === 'list'
                    ? 'bg-emerald-600 text-white shadow'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                <List className="h-4 w-4" />
                <span>Daftar Sales Receipt</span>
                <span className={`px-2 py-0.5 text-xs rounded-full ${activeTab === 'list' ? 'bg-black/25' : 'bg-slate-950'}`}>
                  {receipts.length}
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
                    ? 'bg-emerald-600 text-white shadow'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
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
                  className="px-3 py-2 bg-slate-950 border border-slate-800 text-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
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

      {loadError && (
        <div className="bg-rose-500/15 border border-rose-500/30 text-rose-300 text-sm px-4 py-3 rounded-xl flex items-center gap-2">
          <XCircle className="h-4 w-4 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {isCreating ? (
        <form onSubmit={handleSubmit} className="bg-slate-900 rounded-2xl border border-slate-800 p-8 space-y-6 w-full">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center border-b border-slate-800 pb-5 gap-4">
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => setIsCreating(false)}
                className="p-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition cursor-pointer"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div>
                <h2 className="text-xl font-bold text-white">Formulir Sales Receipt (Penerimaan Pembayaran)</h2>
                <p className="text-sm text-slate-400">Pilih nomor Invoice aktif untuk pelunasan penuh atau pembayaran bertahap.</p>
              </div>
            </div>

            <button
              type="submit"
              disabled={saving}
              className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white px-6 py-2.5 rounded-xl font-semibold shadow-lg shadow-emerald-600/20 transition cursor-pointer"
            >
              {saving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>{saving ? 'Menyimpan...' : 'Simpan & Update Piutang'}</span>
            </button>
          </div>

          {error && (
            <div className="bg-rose-500/15 border border-rose-500/30 text-rose-300 text-sm px-4 py-3 rounded-xl">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">No. Sales Receipt</label>
              <input
                type="text"
                required
                value={formData.receipt_number}
                onChange={(e) => setFormData({ ...formData, receipt_number: e.target.value })}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm font-mono text-white outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Tanggal Terima *</label>
              <input
                type="date"
                required
                value={formData.date}
                onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm text-white outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Pilih Invoice Belum Lunas</label>
              <select
                value={formData.invoice_number}
                onChange={(e) => handleSelectInvoice(e.target.value)}
                disabled={receiptsLoadFailed}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm text-white outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer disabled:opacity-60"
              >
                <option value="">
                  {receiptsLoadFailed
                    ? '-- Gagal memuat riwayat kwitansi, silakan refresh --'
                    : `-- Pilih No. Invoice (${unpaidInvoices.length} aktif) --`}
                </option>
                {unpaidInvoices.map((inv) => (
                  <option key={inv.id || inv.invoice_number} value={inv.invoice_number}>
                    {inv.invoice_number} - {inv.customer_name} (Sisa: {formatRupiah(inv._remaining)})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Nama Customer *</label>
              <input
                type="text"
                required
                value={formData.customer_name}
                onChange={(e) => setFormData({ ...formData, customer_name: e.target.value })}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm text-white outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Metode Pembayaran</label>
              <select
                value={formData.payment_method}
                onChange={(e) => setFormData({ ...formData, payment_method: e.target.value })}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm text-white outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
              >
                <option value="Transfer Bank">Transfer Bank</option>
                <option value="Tunai / Cash">Tunai / Cash</option>
                <option value="Cek / Giro">Cek / Giro</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Akun Penerima (Kas &amp; Bank)</label>
              <select
                value={formData.bank_account}
                onChange={(e) => setFormData({ ...formData, bank_account: e.target.value })}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm text-white outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
              >
                <option value="Bank Permata (070.224.339-4)">Bank Permata (070.224.339-4)</option>
                <option value="Kas Kecil (Petty Cash)">Kas Kecil (Petty Cash)</option>
              </select>
            </div>
          </div>

          {/* Kartu Ringkasan Tagihan vs Pembayaran */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-slate-950 border border-slate-800 rounded-2xl p-5">
            <div>
              <p className="text-xs text-slate-400">Total Tagihan Invoice</p>
              <p className="text-lg font-bold text-slate-200 mt-0.5">{formatRupiah(formData.invoice_total)}</p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Sudah Dibayar Sebelumnya</p>
              <p className="text-lg font-bold text-sky-400 mt-0.5">{formatRupiah(formData.already_paid)}</p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Sisa Piutang Invoice</p>
              <p className="text-lg font-extrabold text-amber-400 mt-0.5">{formatRupiah(formData.remaining_balance)}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                Jumlah Pembayaran Diterima (Rp) *
              </label>
              <input
                type="number"
                min="1"
                required
                placeholder="Masukkan nominal yang diterima..."
                value={formData.amount_received}
                onChange={(e) => setFormData({ ...formData, amount_received: e.target.value })}
                className="w-full bg-slate-950 border border-emerald-500/50 rounded-xl px-4 py-3 text-base font-extrabold text-emerald-400 outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Keterangan / Catatan</label>
              <input
                type="text"
                placeholder="Contoh: Pelunasan Invoice / Termin 1..."
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm text-white outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>
        </form>
      ) : selectedReceipt ? (
        <div className="bg-slate-900 rounded-2xl border border-slate-800 p-8 space-y-6 w-full">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center border-b border-slate-800 pb-5 gap-4">
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => setSelectedReceipt(null)}
                className="p-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition cursor-pointer"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div>
                <h2 className="text-2xl font-black text-white tracking-tight">
                  Receipt: {selectedReceipt.receipt_number}
                </h2>
                <p className="text-sm text-slate-400 flex items-center gap-1.5 mt-1">
                  <Calendar className="w-4 h-4" /> {selectedReceipt.date}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <span className="px-4 py-2 rounded-xl text-xs font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" /> Diterima
              </span>
              <button
                type="button"
                onClick={() => printReceipt(selectedReceipt)}
                className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2.5 rounded-xl font-medium transition cursor-pointer"
              >
                <Printer className="w-4 h-4" /> Cetak Kwitansi
              </button>
              <button
                type="button"
                disabled={deletingKey !== null && deletingKey === selectedReceipt.id}
                onClick={() => handleDelete(selectedReceipt)}
                className="flex items-center gap-1.5 bg-rose-600/20 hover:bg-rose-600 disabled:opacity-60 text-rose-300 hover:text-white border border-rose-500/30 px-4 py-2.5 rounded-xl text-sm font-medium transition cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                <span>{deletingKey !== null && deletingKey === selectedReceipt.id ? 'Menghapus...' : 'Hapus'}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 bg-slate-950 p-6 rounded-2xl border border-slate-800 text-sm">
            <div className="space-y-3">
              <div>
                <p className="text-xs text-slate-500 uppercase font-bold">Diterima Dari</p>
                <p className="text-base font-bold text-white mt-0.5">{selectedReceipt.customer_name}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500 uppercase font-bold">Referensi Invoice</p>
                <p className="font-mono font-semibold text-indigo-400 mt-0.5">{selectedReceipt.invoice_number}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500 uppercase font-bold">Keterangan</p>
                <p className="text-slate-300 mt-0.5">{selectedReceipt.notes || '-'}</p>
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <p className="text-xs text-slate-500 uppercase font-bold">Metode &amp; Akun Penerima</p>
                <p className="text-slate-200 font-semibold mt-0.5">
                  {selectedReceipt.payment_method} &bull; {selectedReceipt.bank_account}
                </p>
              </div>
              <div className="pt-3 border-t border-slate-800">
                <p className="text-xs text-slate-500 uppercase font-bold">Jumlah Diterima</p>
                <p className="text-2xl font-black text-emerald-400 mt-1">
                  {formatRupiah(selectedReceipt.amount_received || selectedReceipt.amount)}
                </p>
              </div>
            </div>
          </div>
        </div>
      ) : activeTab === 'list' ? (
        /* ---------- TAB 1: TABEL DAFTAR UTAMA ---------- */
        <div className="bg-slate-900 rounded-2xl border border-slate-800 overflow-hidden w-full">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-950 text-slate-400 text-[11px] uppercase tracking-wider border-b border-slate-800">
                  <th className="p-5 font-bold">No. Receipt</th>
                  <th className="p-5 font-bold">Tanggal</th>
                  <th className="p-5 font-bold">Customer</th>
                  <th className="p-5 font-bold">Ref. Invoice</th>
                  <th className="p-5 font-bold">Akun Masuk</th>
                  <th className="p-5 font-bold text-right">Nominal Diterima</th>
                  <th className="p-5 font-bold text-center">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800 text-sm">
                {loading && receipts.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="text-center p-12 text-slate-400">
                      <RefreshCw className="h-5 w-5 animate-spin inline mr-2" /> Memuat data...
                    </td>
                  </tr>
                ) : filteredReceipts.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="text-center p-16 text-slate-500">
                      {loadError ? 'Gagal mengambil data dari server.' : 'Belum ada bukti penerimaan pembayaran (Sales Receipt).'}
                    </td>
                  </tr>
                ) : (
                  pagination.paginatedItems.map((rec) => {
                    const isDeleting = deletingKey !== null && deletingKey === rec.id;
                    return (
                      <tr key={rec.id || rec.receipt_number} className="hover:bg-slate-800/50 transition">
                        <td className="p-5 font-mono font-bold text-emerald-400">{rec.receipt_number}</td>
                        <td className="p-5 text-slate-300">{rec.date}</td>
                        <td className="p-5 font-semibold text-white">{rec.customer_name}</td>
                        <td className="p-5 font-mono text-indigo-400">{rec.invoice_number}</td>
                        <td className="p-5 text-slate-400 text-xs">{rec.bank_account}</td>
                        <td className="p-5 text-right font-bold text-emerald-400">
                          {formatRupiah(rec.amount_received || rec.amount)}
                        </td>
                        <td className="p-5 text-center">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setSelectedReceipt(rec)}
                              className="inline-flex items-center gap-1 text-indigo-300 hover:text-white text-xs font-semibold bg-indigo-500/15 hover:bg-indigo-600 px-3 py-1.5 rounded-lg transition cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" /> Detail
                            </button>
                            <button
                              type="button"
                              onClick={() => printReceipt(rec)}
                              title="Cetak Kwitansi"
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition cursor-pointer"
                            >
                              <Printer className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => handleDelete(rec)}
                              title="Hapus Kwitansi"
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-600 disabled:opacity-50 text-rose-400 hover:text-white transition cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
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
        <div className="bg-slate-900 rounded-2xl border border-slate-800 p-6 space-y-4">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
            <div>
              <h2 className="text-lg font-bold text-white">
                Catatan History Sales Receipt Per Bulan
              </h2>
              <p className="text-xs text-slate-400">
                Rekap penerimaan pembayaran otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk membuka rinciannya.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-400 uppercase">Tahun:</span>
              <select
                value={selectedHistoryYear}
                onChange={(e) => {
                  setSelectedHistoryYear(Number(e.target.value));
                  setExpandedHistoryMonthKey(null);
                }}
                className="px-3 py-1.5 bg-slate-950 border border-slate-800 text-slate-200 rounded-xl text-sm font-semibold cursor-pointer"
              >
                {availableYears.map((yr) => (
                  <option key={yr} value={yr}>{yr}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-800 rounded-xl">
            <table className="min-w-full divide-y divide-slate-800">
              <thead className="bg-slate-950">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-slate-400 uppercase">Periode Bulan</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-400 uppercase">Jumlah Kwitansi</th>
                  <th className="px-6 py-3 text-right text-xs font-semibold text-slate-400 uppercase">Total Pembayaran Diterima</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-400 uppercase">Catatan / Detail</th>
                </tr>
              </thead>
              <tbody className="bg-slate-900 divide-y divide-slate-800">
                {monthlyHistoryRecords.map((rec) => {
                  const isSelected = expandedHistoryMonthKey === rec.key;
                  return (
                    <React.Fragment key={rec.key}>
                      <tr
                        onClick={() => setExpandedHistoryMonthKey(isSelected ? null : rec.key)}
                        className={`transition cursor-pointer ${
                          isSelected
                            ? 'bg-emerald-500/10'
                            : 'hover:bg-slate-800/50'
                        }`}
                      >
                        <td className="px-6 py-3.5 whitespace-nowrap text-sm font-semibold text-white">
                          <div className="flex items-center gap-2">
                            <Calendar className="h-4 w-4 text-emerald-400" />
                            <span>{rec.label}</span>
                            {rec.isPastMonth ? (
                              <span className="px-2 py-0.5 text-[10px] rounded bg-slate-800 text-slate-300 border border-slate-700">
                                Arsip Bulan Lalu
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 text-[10px] rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                Bulan Berjalan
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-slate-200 font-semibold">
                          {rec.totalReceipts} Kwitansi
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-right text-sm font-bold text-emerald-400">
                          {formatRupiah(rec.totalAmount)}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedHistoryMonthKey(isSelected ? null : rec.key);
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 transition cursor-pointer"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            <span>{isSelected ? 'Tutup Rincian' : 'Lihat Rincian'}</span>
                            <ChevronRight className={`h-3.5 w-3.5 transition-transform ${isSelected ? 'rotate-90' : ''}`} />
                          </button>
                        </td>
                      </tr>

                      {isSelected && (
                        <tr>
                          <td colSpan={4} className="p-4 bg-slate-950 border-t border-emerald-500/30">
                            <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 space-y-3">
                              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-800 pb-2.5">
                                <div>
                                  <h3 className="text-sm font-bold text-white">
                                    Rincian Sales Receipt — {rec.label}
                                  </h3>
                                  <p className="text-xs text-slate-400">
                                    Total {rec.totalReceipts} transaksi kwitansi • Total Diterima: {formatRupiah(rec.totalAmount)}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setExpandedHistoryMonthKey(null)}
                                  className="text-xs text-slate-300 hover:text-white px-2.5 py-1 rounded bg-slate-800 cursor-pointer"
                                >
                                  Tutup
                                </button>
                              </div>

                              {rec.items.length === 0 ? (
                                <p className="text-sm text-slate-500 py-4 text-center">
                                  Tidak ada catatan Sales Receipt pada bulan {rec.label}.
                                </p>
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="min-w-full divide-y divide-slate-800 text-sm">
                                    <thead>
                                      <tr className="text-left text-xs uppercase text-slate-400">
                                        <th className="py-2 px-3">Tanggal</th>
                                        <th className="py-2 px-3">No. Receipt</th>
                                        <th className="py-2 px-3">Customer</th>
                                        <th className="py-2 px-3">Ref. Invoice</th>
                                        <th className="py-2 px-3">Metode &amp; Akun</th>
                                        <th className="py-2 px-3 text-right">Nominal Diterima</th>
                                        <th className="py-2 px-3 text-center">Aksi</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-800">
                                      {rec.items.map((item, i) => {
                                        const isDeleting = deletingKey !== null && deletingKey === item.id;
                                        return (
                                          <tr key={item.id || item.receipt_number || i} className="hover:bg-slate-800/40">
                                            <td className="py-2 px-3 text-slate-300 whitespace-nowrap">{extractCleanDate(item)}</td>
                                            <td className="py-2 px-3 font-mono font-bold text-emerald-400 whitespace-nowrap">
                                              {item.receipt_number}
                                            </td>
                                            <td className="py-2 px-3 text-white font-medium">{item.customer_name}</td>
                                            <td className="py-2 px-3 font-mono text-indigo-400 text-xs">{item.invoice_number}</td>
                                            <td className="py-2 px-3 text-slate-300 text-xs">
                                              {item.payment_method} &bull; {item.bank_account}
                                            </td>
                                            <td className="py-2 px-3 text-right font-bold text-emerald-400 whitespace-nowrap">
                                              {formatRupiah(item.amount_received || item.amount)}
                                            </td>
                                            <td className="py-2 px-3 text-center whitespace-nowrap">
                                              <div className="inline-flex items-center gap-2">
                                                <button
                                                  type="button"
                                                  onClick={() => setSelectedReceipt(item)}
                                                  className="text-indigo-300 hover:text-white inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                                >
                                                  <Eye className="h-3.5 w-3.5" /> Detail
                                                </button>
                                                <button
                                                  type="button"
                                                  onClick={() => printReceipt(item)}
                                                  className="text-slate-300 hover:text-white inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                                >
                                                  <Printer className="h-3.5 w-3.5" /> Cetak
                                                </button>
                                                <button
                                                  type="button"
                                                  disabled={isDeleting}
                                                  onClick={() => handleDelete(item)}
                                                  className="text-rose-400 hover:text-rose-300 disabled:opacity-50 inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                                >
                                                  <Trash2 className="h-3.5 w-3.5" /> Hapus
                                                </button>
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