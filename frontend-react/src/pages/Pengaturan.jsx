import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Settings, Plus, RefreshCw, Search, Pencil, Trash2,
  CreditCard, Truck, Ship, User, Landmark, X,
  DollarSign, MapPin, ShieldCheck, Clock, Info, Tag
} from 'lucide-react';
import {
  getMasterSettings,
  createMasterSetting,
  updateMasterSetting,
  deleteMasterSetting,
  toggleMasterSettingStatus,
  syncMasterSettings,
} from '../services/api';
import { swalError, swalConfirm, swalToast } from '../utils/swal';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';

const DEFAULT_ACCOUNT_NAME = 'PT. ALDIGENS PUTERA PERSADA';
const CUSTOM_TABS_STORAGE_KEY = 'aldigens_custom_setting_categories';
const SETTINGS_STORAGE_KEY = 'aldigens_master_settings';

const BASE_TABS = [
  {
    key: 'terms',
    label: 'Terms',
    singular: 'Term Pembayaran',
    icon: CreditCard,
    searchPlaceholder: 'Cari terms...',
    codeLabel: 'Kode',
    codePlaceholder: 'Contoh: FP-30',
    nameLabel: 'Nama Term',
    namePlaceholder: 'Contoh: Full payment 30 days after invoice received',
    descPlaceholder: 'Contoh: Tempo pembayaran 30 hari',
  },
  {
    key: 'shipments',
    label: 'Ekspedisi & Armada',
    singular: 'Ekspedisi / Armada',
    icon: Truck,
    searchPlaceholder: 'Cari ekspedisi atau plat...',
    codeLabel: 'Kode',
    codePlaceholder: 'Contoh: ARM-01',
    nameLabel: 'Nama Ekspedisi / Plat',
    namePlaceholder: 'Contoh: B 1234 SZT / JNE Cargo',
    descPlaceholder: 'Contoh: Armada internal / Ekspedisi eksternal',
  },
  {
    key: 'fobs',
    label: 'FOB',
    singular: 'FOB',
    icon: Ship,
    searchPlaceholder: 'Cari FOB...',
    codeLabel: 'Kode',
    codePlaceholder: 'Contoh: FOB-SP',
    nameLabel: 'Nama FOB',
    namePlaceholder: 'Contoh: FOB Shipping Point',
    descPlaceholder: 'Contoh: Tanggung jawab di lokasi pengiriman',
  },
  {
    key: 'salesmen',
    label: 'Salesman',
    singular: 'Salesman',
    icon: User,
    searchPlaceholder: 'Cari salesman...',
    codeLabel: 'Kode',
    codePlaceholder: 'Contoh: SLS-01',
    nameLabel: 'Nama Salesman',
    namePlaceholder: 'Contoh: FIKHA Y',
    descPlaceholder: 'Contoh: Sales area Bekasi',
  },
  {
    key: 'bank_accounts',
    label: 'Rekening Bank',
    singular: 'Rekening Bank',
    icon: Landmark,
    searchPlaceholder: 'Cari bank atau no. rekening...',
    codeLabel: 'Kode Bank',
    codePlaceholder: 'Contoh: BCA',
    nameLabel: 'Nama Bank',
    namePlaceholder: 'Contoh: BCA / MAYBANK',
    descPlaceholder: 'Contoh: Rekening operasional utama',
  },
  {
    key: 'currencies',
    label: 'Currency',
    singular: 'Currency',
    icon: DollarSign,
    searchPlaceholder: 'Cari mata uang...',
    codeLabel: 'Kode',
    codePlaceholder: 'Contoh: IDR',
    nameLabel: 'Nama Currency',
    namePlaceholder: 'Contoh: IDR (Rupiah)',
    descPlaceholder: 'Contoh: Mata uang transaksi utama',
  },
  {
    key: 'places_of_delivery',
    label: 'Place of Delivery',
    singular: 'Place of Delivery',
    icon: MapPin,
    searchPlaceholder: 'Cari lokasi pengiriman...',
    codeLabel: 'Kode',
    codePlaceholder: 'Contoh: FRANCO-JKT',
    nameLabel: 'Place of Delivery',
    namePlaceholder: 'Contoh: Franco Jakarta',
    descPlaceholder: 'Contoh: Titik serah terima barang',
  },
  {
    key: 'warranty_terms',
    label: 'Terms of Warranty',
    singular: 'Terms of Warranty',
    icon: ShieldCheck,
    searchPlaceholder: 'Cari ketentuan garansi...',
    codeLabel: 'Kode',
    codePlaceholder: 'Contoh: WRT-1Y',
    nameLabel: 'Terms of Warranty',
    namePlaceholder: 'Contoh: 1 Year',
    descPlaceholder: 'Contoh: Garansi unit selama 1 tahun',
  },
  {
    key: 'delivery_terms',
    label: 'Terms of Delivery',
    singular: 'Terms of Delivery',
    icon: Clock,
    searchPlaceholder: 'Cari estimasi pengiriman...',
    codeLabel: 'Kode',
    codePlaceholder: 'Contoh: IND-3-5',
    nameLabel: 'Terms of Delivery',
    namePlaceholder: 'Contoh: Indent 3-5 days',
    descPlaceholder: 'Contoh: Estimasi waktu pengadaan / pengiriman',
  },
];

const SOURCE_META = {
  manual: {
    label: 'Manual',
    className: 'bg-slate-500/15 text-slate-400 border-slate-500/30',
  },
  sales_purchase: {
    label: 'Sales & Purchase',
    className: 'bg-blue-500/15 text-blue-400 border-blue-500/30',
  },
  quotation: {
    label: 'Otomatis (Quotation)',
    className: 'bg-purple-500/15 text-purple-400 border-purple-500/30',
  },
  sales_order: {
    label: 'Otomatis (SO)',
    className: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
  },
  delivery_order: {
    label: 'Otomatis (DO)',
    className: 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30',
  },
  invoice: {
    label: 'Otomatis (Invoice)',
    className: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
  },
  purchase_order: {
    label: 'Otomatis (PO)',
    className: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30',
  },
};

function slugifyCategory(text) {
  return String(text || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function formatCategoryLabel(key) {
  return String(key || '')
    .split('_')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function buildCustomTab(key, label) {
  const cleanLabel = label || formatCategoryLabel(key);
  return {
    key,
    label: cleanLabel,
    singular: cleanLabel,
    icon: Tag,
    searchPlaceholder: `Cari ${cleanLabel.toLowerCase()}...`,
    codeLabel: 'Kode',
    codePlaceholder: 'Contoh: KODE-01',
    nameLabel: `Nama ${cleanLabel}`,
    namePlaceholder: `Masukkan ${cleanLabel.toLowerCase()}`,
    descPlaceholder: 'Keterangan tambahan (opsional)',
  };
}

function safeReadArray(key) {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function safeWriteJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // abaikan jika kuota penuh atau storage diblokir
  }
}

const getEmptyForm = (category) => ({
  category,
  code: '',
  name: '',
  days: category === 'terms' ? '0' : '',
  account_no: '',
  account_name: category === 'bank_accounts' ? DEFAULT_ACCOUNT_NAME : '',
  description: '',
  is_active: true,
});

export default function Pengaturan() {
  const [settings, setSettings] = useState(() => safeReadArray(SETTINGS_STORAGE_KEY));
  const [customTabs, setCustomTabs] = useState(() => safeReadArray(CUSTOM_TABS_STORAGE_KEY));
  const [activeTab, setActiveTab] = useState('terms');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [error, setError] = useState('');

  const [showModal, setShowModal] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  const [form, setForm] = useState(() => getEmptyForm('terms'));

  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [newCategoryLabel, setNewCategoryLabel] = useState('');
  const [newCategoryKey, setNewCategoryKey] = useState('');

  const tabs = useMemo(() => {
    const map = new Map();
    BASE_TABS.forEach((t) => map.set(t.key, t));
    customTabs.forEach((t) => {
      if (t?.key && !map.has(t.key)) {
        map.set(t.key, buildCustomTab(t.key, t.label));
      }
    });
    settings.forEach((item) => {
      if (item?.category && !map.has(item.category)) {
        map.set(item.category, buildCustomTab(item.category));
      }
    });
    return Array.from(map.values());
  }, [customTabs, settings]);

  const currentTabConfig = useMemo(
    () => tabs.find((t) => t.key === activeTab) || tabs[0],
    [tabs, activeTab]
  );

  const fetchSettings = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const res = await getMasterSettings();
      const raw = res.data?.data ?? res.data;
      if (!Array.isArray(raw)) {
        throw new Error('Format respons /master-settings tidak berupa array.');
      }
      setSettings(raw);
      safeWriteJson(SETTINGS_STORAGE_KEY, raw);
    } catch (err) {
      const msg = err.response?.data?.message || err.message;
      setError(`Gagal memuat Pengaturan: ${msg}`);
      if (!silent) {
        swalError('Gagal Memuat Pengaturan', msg);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSettings(false);
  }, [fetchSettings]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return settings.filter((item) => {
      const itemSource = item.source || 'manual';
      if (item.category !== activeTab) return false;
      if (statusFilter === 'active' && !item.is_active) return false;
      if (statusFilter === 'inactive' && item.is_active) return false;
      if (sourceFilter !== 'all' && itemSource !== sourceFilter) return false;
      if (!q) return true;

      return [item.code, item.name, item.account_no, item.account_name, item.description]
        .some((val) => String(val || '').toLowerCase().includes(q));
    });
  }, [settings, activeTab, statusFilter, sourceFilter, searchQuery]);

  const pagination = usePagination(filteredItems, 10);

  const tableColSpan = activeTab === 'bank_accounts' ? 8 : 7;

  const handleTabChange = (tabKey) => {
    setActiveTab(tabKey);
    setSearchQuery('');
    pagination.setCurrentPage(1);
  };

  const handleSync = async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const res = await syncMasterSettings();
      const summary = res.data?.summary || {};
      const msg = res.data?.message || 'Sinkronisasi transaksi selesai.';
      swalToast(msg, summary.added > 0 ? 'success' : 'info');
      await fetchSettings(true);
    } catch (err) {
      swalError('Gagal Sinkronisasi', err.response?.data?.message || err.message);
    } finally {
      setSyncing(false);
    }
  };

  const handleOpenCreateCategory = () => {
    setNewCategoryLabel('');
    setNewCategoryKey('');
    setShowCategoryModal(true);
  };

  const handleCreateCategory = (e) => {
    e.preventDefault();
    const label = newCategoryLabel.trim();
    const key = slugifyCategory(newCategoryKey || label);

    if (!label || !key) {
      swalError('Data Belum Lengkap', 'Nama kategori wajib diisi.');
      return;
    }

    if (tabs.some((t) => t.key === key)) {
      swalError('Kategori Sudah Ada', `Kategori dengan kode "${key}" udah tersedia di daftar tab.`);
      return;
    }

    const updated = [...customTabs, { key, label }];
    setCustomTabs(updated);
    safeWriteJson(CUSTOM_TABS_STORAGE_KEY, updated);
    setActiveTab(key);
    pagination.setCurrentPage(1);
    setShowCategoryModal(false);

    // Langsung buka form item pertama supaya kategori langsung tersimpan ke database
    setEditingItem(null);
    setForm(getEmptyForm(key));
    setShowModal(true);
    swalToast(`Tab "${label}" dibuat. Simpan 1 data agar tersimpan ke database.`, 'info');
  };

  const handleOpenCreate = () => {
    setEditingItem(null);
    setForm(getEmptyForm(activeTab));
    setShowModal(true);
  };

  const handleOpenEdit = (item) => {
    setEditingItem(item);
    setForm({
      category: item.category || activeTab,
      code: item.code || '',
      name: item.name || '',
      days: item.days != null ? String(item.days) : (activeTab === 'terms' ? '0' : ''),
      account_no: item.account_no || '',
      account_name: item.account_name || (activeTab === 'bank_accounts' ? DEFAULT_ACCOUNT_NAME : ''),
      description: item.description || '',
      is_active: Boolean(item.is_active),
    });
    setShowModal(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;

    const cleanName = form.name.trim();
    if (!cleanName) {
      swalError('Data Belum Lengkap', `${currentTabConfig.nameLabel} wajib diisi.`);
      return;
    }

    const payload = {
      category: form.category || activeTab,
      code: form.code.trim() ? form.code.trim().toUpperCase() : null,
      name: cleanName,
      days: activeTab === 'terms' ? Math.max(0, parseInt(form.days || '0', 10) || 0) : null,
      account_no: activeTab === 'bank_accounts' ? (form.account_no.trim() || null) : null,
      account_name: activeTab === 'bank_accounts' ? (form.account_name.trim() || DEFAULT_ACCOUNT_NAME) : null,
      description: form.description.trim() || null,
      source: editingItem ? (editingItem.source || 'manual') : 'manual',
      is_active: Boolean(form.is_active),
    };

    setSaving(true);
    try {
      const res = editingItem
        ? await updateMasterSetting(editingItem.id, payload)
        : await createMasterSetting(payload);

      const savedItem = res.data?.data;
      if (savedItem && savedItem.id != null) {
        setSettings((prev) => {
          const next = editingItem
            ? prev.map((row) => (row.id === editingItem.id ? savedItem : row))
            : [savedItem, ...prev];
          safeWriteJson(SETTINGS_STORAGE_KEY, next);
          return next;
        });
      } else {
        await fetchSettings(true);
      }

      swalToast(
        res.data?.message || (editingItem ? 'Data berhasil diperbarui!' : 'Data berhasil ditambahkan!'),
        'success'
      );
      setShowModal(false);
      setEditingItem(null);
    } catch (err) {
      const serverMsg =
        err.response?.data?.message ||
        (err.response?.data?.errors ? Object.values(err.response.data.errors).flat().join(', ') : null) ||
        err.message;
      swalError('Gagal Menyimpan', serverMsg);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (item) => {
    if (togglingId != null) return;
    setTogglingId(item.id);
    try {
      const res = await toggleMasterSettingStatus(item.id);
      const updated = res.data?.data;
      setSettings((prev) => {
        const next = prev.map((row) =>
          row.id === item.id ? (updated || { ...row, is_active: !row.is_active }) : row
        );
        safeWriteJson(SETTINGS_STORAGE_KEY, next);
        return next;
      });
      swalToast(res.data?.message || 'Status berhasil diperbarui.', 'success');
    } catch (err) {
      swalError('Gagal Ubah Status', err.response?.data?.message || err.message);
    } finally {
      setTogglingId(null);
    }
  };

  const handleDelete = async (item) => {
    if (deletingId != null) return;
    const ok = await swalConfirm(
      `Hapus "${item.name}"?`,
      'Data yang udah dipakai di transaksi lama tetap aman karena disimpan sebagai teks. Kalau cuma nggak dipakai lagi, lebih aman dinonaktifkan lewat tombol status.'
    );
    if (!ok) return;

    setDeletingId(item.id);
    try {
      const res = await deleteMasterSetting(item.id);
      setSettings((prev) => {
        const next = prev.filter((row) => row.id !== item.id);
        safeWriteJson(SETTINGS_STORAGE_KEY, next);
        return next;
      });
      swalToast(res.data?.message || 'Data berhasil dihapus.', 'success');
    } catch (err) {
      swalError('Gagal Menghapus', err.response?.data?.message || err.message);
    } finally {
      setDeletingId(null);
    }
  };

  const renderSourceBadge = (source) => {
    const meta = SOURCE_META[source] || SOURCE_META.manual;
    return (
      <span className={`inline-flex items-center px-2.5 py-1 text-[11px] font-semibold rounded-full border whitespace-nowrap ${meta.className}`}>
        {meta.label}
      </span>
    );
  };

  return (
    <div className="p-4 md:p-8 w-full max-w-full space-y-6">
      {/* Header Card */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-800 p-6 space-y-5">
        <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
          <div className="flex items-center gap-3.5">
            <div className="bg-blue-600 p-2.5 rounded-xl shadow">
              <Settings className="h-5 w-5 text-white" />
            </div>
            <div>
              <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">
                Pengaturan Data Transaksi
              </h1>
              <p className="text-sm text-slate-500 mt-0.5">
                Kelola otomatis data pendukung dari modul Sales &amp; Purchase
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSync}
              disabled={syncing}
              className="flex items-center gap-2 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-500 border border-emerald-500/40 px-4 py-2.5 rounded-xl text-sm font-semibold transition cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
              <span>{syncing ? 'Menarik Data...' : 'Tarik dari Transaksi'}</span>
            </button>
            <button
              type="button"
              onClick={handleOpenCreate}
              className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-4 py-2.5 rounded-xl text-sm font-semibold shadow-lg shadow-blue-500/20 transition cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Tambah Pengaturan</span>
            </button>
            <button
              type="button"
              onClick={() => fetchSettings(false)}
              title="Refresh data dari server"
              className="p-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl border border-slate-700 transition cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Tab Bar */}
        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-800">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => handleTabChange(tab.key)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold transition cursor-pointer ${
                  isActive
                    ? 'bg-blue-600 text-white shadow'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 border border-slate-700'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{tab.label}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={handleOpenCreateCategory}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold border border-dashed border-blue-500/60 text-blue-500 hover:bg-blue-500/10 transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Kategori Baru</span>
          </button>
        </div>

        {/* Info Strip */}
        <div className="flex items-center gap-2 text-xs text-slate-500 bg-slate-50 border border-slate-800 rounded-xl px-4 py-2.5">
          <Info className="w-4 h-4 text-blue-500 flex-shrink-0" />
          <span>Sumber otomatis: Quotation, Sales Order, Delivery Order, Invoice &amp; Purchase Order</span>
        </div>

        {error && (
          <div className="bg-red-50 border border-red-500/30 text-red-600 text-sm px-4 py-3 rounded-xl">
            {error}
          </div>
        )}

        {/* Filter Bar */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                pagination.setCurrentPage(1);
              }}
              placeholder={currentTabConfig.searchPlaceholder}
              className="w-full pl-10 pr-4 py-2 bg-slate-50 border border-slate-700 rounded-xl text-sm text-slate-800 outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              pagination.setCurrentPage(1);
            }}
            className="px-3.5 py-2 bg-slate-50 border border-slate-700 rounded-xl text-sm text-slate-800 outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer"
          >
            <option value="all">Semua Status</option>
            <option value="active">Aktif</option>
            <option value="inactive">Nonaktif</option>
          </select>

          <select
            value={sourceFilter}
            onChange={(e) => {
              setSourceFilter(e.target.value);
              pagination.setCurrentPage(1);
            }}
            className="px-3.5 py-2 bg-slate-50 border border-slate-700 rounded-xl text-sm text-slate-800 outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer"
          >
            <option value="all">Semua Sumber</option>
            <option value="sales_purchase">Sales &amp; Purchase</option>
            <option value="quotation">Otomatis (Quotation)</option>
            <option value="sales_order">Otomatis (SO)</option>
            <option value="delivery_order">Otomatis (DO)</option>
            <option value="invoice">Otomatis (Invoice)</option>
            <option value="purchase_order">Otomatis (PO)</option>
            <option value="manual">Manual</option>
          </select>
        </div>

        {/* Table */}
        <div className="border border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 text-slate-500 text-xs uppercase tracking-wider border-b border-slate-800">
                  <th className="p-4 w-14">No</th>
                  <th className="p-4">{currentTabConfig.codeLabel}</th>
                  <th className="p-4">{currentTabConfig.nameLabel}</th>
                  {activeTab === 'terms' && <th className="p-4">Tempo (Hari)</th>}
                  {activeTab === 'bank_accounts' && (
                    <>
                      <th className="p-4">No. Rekening</th>
                      <th className="p-4">Atas Nama</th>
                    </>
                  )}
                  {activeTab !== 'terms' && activeTab !== 'bank_accounts' && (
                    <th className="p-4">Keterangan</th>
                  )}
                  <th className="p-4">Sumber</th>
                  <th className="p-4">Status</th>
                  <th className="p-4 text-center w-28">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800 text-sm">
                {loading && settings.length === 0 ? (
                  <tr>
                    <td colSpan={tableColSpan} className="p-10 text-center text-slate-400">
                      <RefreshCw className="w-4 h-4 animate-spin inline mr-2" />
                      Memuat data pengaturan...
                    </td>
                  </tr>
                ) : pagination.paginatedItems.length === 0 ? (
                  <tr>
                    <td colSpan={tableColSpan} className="p-10 text-center text-slate-400">
                      Belum ada data pada kategori {currentTabConfig.label}.
                    </td>
                  </tr>
                ) : (
                  pagination.paginatedItems.map((item, idx) => (
                    <tr key={item.id} className="hover:bg-slate-50/80 transition">
                      <td className="p-4 text-slate-500">
                        {(pagination.currentPage - 1) * pagination.pageSize + idx + 1}
                      </td>
                      <td className="p-4 font-mono font-semibold text-blue-500 whitespace-nowrap">
                        {item.code || '-'}
                      </td>
                      <td className="p-4 font-semibold text-slate-800 whitespace-nowrap">
                        {item.name}
                      </td>
                      {activeTab === 'terms' && (
                        <td className="p-4 text-slate-600 whitespace-nowrap">
                          {item.days ?? 0} Hari
                        </td>
                      )}
                      {activeTab === 'bank_accounts' && (
                        <>
                          <td className="p-4 font-mono text-slate-700 whitespace-nowrap">
                            {item.account_no || '-'}
                          </td>
                          <td className="p-4 text-slate-600 whitespace-nowrap">
                            {item.account_name || '-'}
                          </td>
                        </>
                      )}
                      {activeTab !== 'terms' && activeTab !== 'bank_accounts' && (
                        <td className="p-4 text-slate-500">
                          {item.description || '-'}
                        </td>
                      )}
                      <td className="p-4 whitespace-nowrap">
                        {renderSourceBadge(item.source || 'manual')}
                      </td>
                      <td className="p-4 whitespace-nowrap">
                        <button
                          type="button"
                          disabled={togglingId === item.id}
                          onClick={() => handleToggleStatus(item)}
                          title="Klik untuk mengubah status Aktif / Nonaktif"
                          className={`inline-flex items-center px-2.5 py-1 text-[11px] font-bold rounded-full border transition cursor-pointer disabled:opacity-50 ${
                            item.is_active
                              ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30 hover:bg-emerald-500/25'
                              : 'bg-slate-800 text-slate-400 border-slate-700 hover:bg-slate-700'
                          }`}
                        >
                          {item.is_active ? 'AKTIF' : 'NONAKTIF'}
                        </button>
                      </td>
                      <td className="p-4 text-center whitespace-nowrap">
                        <div className="inline-flex items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(item)}
                            title="Edit data"
                            className="p-1.5 text-blue-500 hover:bg-blue-500/10 rounded-lg transition cursor-pointer"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            disabled={deletingId === item.id}
                            onClick={() => handleDelete(item)}
                            title="Hapus data"
                            className="p-1.5 text-rose-500 hover:bg-rose-500/10 rounded-lg transition cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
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
      </div>

      {/* Modal Tambah / Edit Pengaturan */}
      {showModal && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-800 space-y-5">
            <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3.5">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  {editingItem ? `Edit ${currentTabConfig.singular}` : `Tambah ${currentTabConfig.singular}`}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Kategori: {currentTabConfig.label}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {currentTabConfig.codeLabel}
                  </label>
                  <input
                    type="text"
                    value={form.code}
                    onChange={(e) => setForm((prev) => ({ ...prev, code: e.target.value.toUpperCase() }))}
                    placeholder={currentTabConfig.codePlaceholder}
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-700 rounded-xl text-sm font-mono text-slate-800 outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {currentTabConfig.nameLabel} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                    placeholder={currentTabConfig.namePlaceholder}
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-700 rounded-xl text-sm text-slate-800 outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              {activeTab === 'terms' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Jatuh Tempo (Hari)
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={form.days}
                    onChange={(e) => setForm((prev) => ({ ...prev, days: e.target.value }))}
                    placeholder="Contoh: 30"
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-700 rounded-xl text-sm text-slate-800 outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              )}

              {activeTab === 'bank_accounts' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      No. Rekening
                    </label>
                    <input
                      type="text"
                      value={form.account_no}
                      onChange={(e) => setForm((prev) => ({ ...prev, account_no: e.target.value }))}
                      placeholder="Contoh: 070.224.339-4"
                      className="w-full px-3.5 py-2 bg-slate-50 border border-slate-700 rounded-xl text-sm font-mono text-slate-800 outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Atas Nama Account
                    </label>
                    <input
                      type="text"
                      value={form.account_name}
                      onChange={(e) => setForm((prev) => ({ ...prev, account_name: e.target.value }))}
                      placeholder={DEFAULT_ACCOUNT_NAME}
                      className="w-full px-3.5 py-2 bg-slate-50 border border-slate-700 rounded-xl text-sm text-slate-800 outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Keterangan
                </label>
                <textarea
                  rows="2"
                  value={form.description}
                  onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
                  placeholder={currentTabConfig.descPlaceholder}
                  className="w-full px-3.5 py-2 bg-slate-50 border border-slate-700 rounded-xl text-sm text-slate-800 outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <label className="inline-flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={form.is_active}
                  onChange={(e) => setForm((prev) => ({ ...prev, is_active: e.target.checked }))}
                  className="w-4 h-4 rounded accent-blue-600"
                />
                <span className="font-medium">Aktif (tampil di dropdown form transaksi)</span>
              </label>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-medium rounded-xl cursor-pointer transition"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold rounded-xl cursor-pointer transition"
                >
                  {saving ? 'Menyimpan...' : editingItem ? 'Simpan Perubahan' : 'Simpan Data'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Tambah Kategori Baru */}
      {showCategoryModal && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-800 space-y-5">
            <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3.5">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Tambah Kategori Baru</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Bikin tab pengaturan tambahan langsung tanpa ubah kodingan
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCategoryModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateCategory} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Tab Kategori <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={newCategoryLabel}
                  onChange={(e) => {
                    const val = e.target.value;
                    setNewCategoryLabel(val);
                    setNewCategoryKey(slugifyCategory(val));
                  }}
                  placeholder="Contoh: Metode Pengiriman Khusus"
                  className="w-full px-3.5 py-2 bg-slate-50 border border-slate-700 rounded-xl text-sm text-slate-800 outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Kode Kategori Database
                </label>
                <input
                  type="text"
                  value={newCategoryKey}
                  onChange={(e) => setNewCategoryKey(slugifyCategory(e.target.value))}
                  placeholder="otomatis_snake_case"
                  className="w-full px-3.5 py-2 bg-slate-50 border border-slate-700 rounded-xl text-sm font-mono text-slate-800 outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowCategoryModal(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-medium rounded-xl cursor-pointer transition"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl cursor-pointer transition"
                >
                  Buat Kategori
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}