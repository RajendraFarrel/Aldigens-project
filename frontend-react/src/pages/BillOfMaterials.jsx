import { useEffect, useMemo, useState, useCallback } from 'react';
import {
  ArrowLeft, Box, Edit3, Plus, Printer, Save, Search, Trash2,
  RefreshCw, Layers, CheckCircle2, FileEdit, X,
} from 'lucide-react';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';
import { createBom, deleteBom, finalizeBom, getBoms, getProducts, updateBom } from '../services/api';

const BOM_CACHE_KEY = 'aldigens_bom_list';
const PRODUCTS_CACHE_KEY = 'aldigens_products_cache';

const readCache = (key) => {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const writeCache = (key, data) => {
  try {
    if (Array.isArray(data)) {
      localStorage.setItem(key, JSON.stringify(data));
    }
  } catch {
    // abaikan jika kuota storage penuh
  }
};

const newBomNumber = () =>
  `BOM-${new Date().toISOString().slice(0, 7).replace('-', '')}-${Math.floor(100 + Math.random() * 900)}`;

const emptyForm = () => ({
  document_number: newBomNumber(),
  product_id: '',
  output_quantity: '1',
  items: [{ product_id: '', quantity: '1' }],
  notes: '',
  status: 'DRAFT',
});

const isFinished = (product) => String(product?.item_type || '').toUpperCase() === 'PRODUK JADI';
const productLabel = (product) =>
  `${product.part_number || product.product_code || ''} — ${product.name}`;
const formatQuantity = (value) => {
  const quantity = Number(value);
  if (!Number.isFinite(quantity)) return value ?? '';
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3, useGrouping: false }).format(quantity);
};
const escHtml = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export default function BillOfMaterials() {
  const [searchTerm, setSearchTerm] = useState('');
  const [viewMode, setViewMode] = useState('list');
  const [editingId, setEditingId] = useState(null);

  const [boms, setBoms] = useState(() => readCache(BOM_CACHE_KEY));
  const [products, setProducts] = useState(() => readCache(PRODUCTS_CACHE_KEY));

  const [formData, setFormData] = useState(emptyForm);
  const [loading, setLoading] = useState(() => readCache(BOM_CACHE_KEY).length === 0);
  const [syncing, setSyncing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [activatingId, setActivatingId] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // State pencarian & dropdown autocomplete
  const [finishedSearch, setFinishedSearch] = useState('');
  const [finishedDropdownOpen, setFinishedDropdownOpen] = useState(false);
  const [componentSearch, setComponentSearch] = useState({});
  const [openComponentDropdown, setOpenComponentDropdown] = useState(null);

  const loadData = useCallback(async (forceSpinner = false) => {
    const hasCachedBoms = readCache(BOM_CACHE_KEY).length > 0;
    if (forceSpinner || !hasCachedBoms) {
      setLoading(true);
    }
    setSyncing(true);

    try {
      const [bomRes, prodRes] = await Promise.allSettled([getBoms(), getProducts()]);

      if (bomRes.status === 'fulfilled') {
        const bomList = bomRes.value?.data?.data || bomRes.value?.data || [];
        if (Array.isArray(bomList)) {
          setBoms(bomList);
          writeCache(BOM_CACHE_KEY, bomList);
        }
      } else if (!hasCachedBoms) {
        setError(
          bomRes.reason?.response?.data?.message ||
            'Data BOM gagal dimuat. Pastikan server API aktif.'
        );
      }

      if (prodRes.status === 'fulfilled') {
        const prodList = prodRes.value?.data?.data || prodRes.value?.data || [];
        if (Array.isArray(prodList)) {
          setProducts(prodList);
          writeCache(PRODUCTS_CACHE_KEY, prodList);
        }
      }
    } finally {
      setLoading(false);
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    loadData(false);
  }, [loadData]);

  const componentProducts = useMemo(
    () => products.filter((product) => !isFinished(product) && product.status !== 'NONAKTIF'),
    [products]
  );
  const finishedProducts = useMemo(
    () => products.filter((product) => isFinished(product) && product.status !== 'NONAKTIF'),
    [products]
  );
  const filteredBOMs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return boms;
    return boms.filter(
      (bom) =>
        String(bom.document_number || '').toLowerCase().includes(q) ||
        String(bom.product?.name || '').toLowerCase().includes(q) ||
        String(bom.product?.part_number || '').toLowerCase().includes(q)
    );
  }, [boms, searchTerm]);

  const pagination = usePagination(filteredBOMs, 10);

  const visibleFinishedProducts = useMemo(() => {
    const term = finishedSearch.trim().toLowerCase();
    const list = term
      ? finishedProducts.filter((product) =>
          `${product.part_number || ''} ${product.product_code || ''} ${product.name || ''}`
            .toLowerCase()
            .includes(term)
        )
      : finishedProducts;
    return list.slice(0, 40);
  }, [finishedProducts, finishedSearch]);

  const selectedFinishedProduct = useMemo(
    () => finishedProducts.find((p) => String(p.id) === String(formData.product_id)),
    [finishedProducts, formData.product_id]
  );

  const openAddForm = () => {
    setError('');
    setNotice('');
    setEditingId(null);
    setFinishedSearch('');
    setFinishedDropdownOpen(false);
    setComponentSearch({});
    setOpenComponentDropdown(null);
    setFormData(emptyForm());
    setViewMode('form');
  };

  const openEditForm = (bom) => {
    setError('');
    setNotice('');
    setEditingId(bom.id);
    setFinishedSearch(bom.product ? productLabel(bom.product) : '');
    setFinishedDropdownOpen(false);
    const initialSearch = {};
    (bom.items || []).forEach((item, idx) => {
      if (item.product) {
        initialSearch[idx] = productLabel(item.product);
      }
    });
    setComponentSearch(initialSearch);
    setOpenComponentDropdown(null);
    setFormData({
      document_number: bom.document_number,
      product_id: String(bom.product_id),
      output_quantity: String(Number(bom.output_quantity)),
      items: (bom.items || []).map((item) => ({
        product_id: String(item.product_id),
        quantity: String(Number(item.quantity)),
      })),
      notes: bom.notes || '',
      status: bom.status || 'DRAFT',
    });
    setViewMode('form');
  };

  const updateItem = (index, field, value) => {
    setFormData((current) => ({
      ...current,
      items: current.items.map((item, itemIndex) => (itemIndex === index ? { ...item, [field]: value } : item)),
    }));
  };

  const handleSelectFinished = (product) => {
    setFormData((prev) => ({ ...prev, product_id: String(product.id) }));
    setFinishedSearch(productLabel(product));
    setFinishedDropdownOpen(false);
  };

  const handleClearFinished = () => {
    setFormData((prev) => ({ ...prev, product_id: '' }));
    setFinishedSearch('');
    setFinishedDropdownOpen(true);
  };

  const handleSelectComponent = (index, product) => {
    updateItem(index, 'product_id', String(product.id));
    setComponentSearch((prev) => ({ ...prev, [index]: productLabel(product) }));
    setOpenComponentDropdown(null);
  };

  const handleClearComponent = (index) => {
    updateItem(index, 'product_id', '');
    setComponentSearch((prev) => ({ ...prev, [index]: '' }));
    setOpenComponentDropdown(index);
  };

  const handleSave = async (event) => {
    event.preventDefault();
    if (saving) return;
    setError('');
    setSaving(true);
    try {
      const selectedProduct = finishedProducts.find((product) => String(product.id) === String(formData.product_id));
      if (!selectedProduct) throw new Error('Pilih produk jadi yang terdaftar di Inventory.');
      if (formData.items.some((item) => !item.product_id || Number(item.quantity) < 1))
        throw new Error('Pilih komponen dan jumlahnya untuk setiap baris.');

      const payload = {
        document_number: formData.document_number,
        product_id: Number(formData.product_id),
        output_quantity: Number(formData.output_quantity),
        unit: selectedProduct.unit || 'PCS',
        notes: formData.notes || null,
        items: formData.items.map((item) => {
          const component = componentProducts.find((product) => String(product.id) === String(item.product_id));
          return {
            product_id: Number(item.product_id),
            quantity: Number(item.quantity),
            unit: component?.unit || 'PCS',
          };
        }),
      };

      const response = editingId
        ? await updateBom(editingId, { ...payload, status: formData.status, action: 'draft' })
        : await createBom({ ...payload, status: 'DRAFT', action: 'draft' });

      const savedBom = response.data?.data;
      if (savedBom) {
        const nextBoms = editingId
          ? boms.map((b) => (b.id === editingId ? savedBom : b))
          : [savedBom, ...boms];
        setBoms(nextBoms);
        writeCache(BOM_CACHE_KEY, nextBoms);
      }

      setNotice(
        `Formula BOM ${savedBom?.document_number || payload.document_number} berhasil ${
          editingId ? 'diperbarui' : 'disimpan'
        }.`
      );
      setViewMode('list');
      loadData(false);
    } catch (requestError) {
      const validationMessages = requestError.response?.data?.errors;
      setError(
        requestError.response?.data?.message ||
          Object.values(validationMessages || {}).flat()[0] ||
          requestError.message ||
          'BOM gagal disimpan.'
      );
    } finally {
      setSaving(false);
    }
  };

  const buildPayload = (bom) => ({
    document_number: bom.document_number,
    product_id: Number(bom.product_id),
    output_quantity: Number(bom.output_quantity),
    unit: bom.unit,
    notes: bom.notes || null,
    items: (bom.items || []).map((item) => ({
      product_id: Number(item.product_id),
      quantity: Number(item.quantity),
      unit: item.unit,
    })),
  });

  const handleActivate = async (bom) => {
    if (activatingId) return;
    if (
      !window.confirm(
        `Aktifkan formula BOM ${bom.document_number}? Formula akan siap ditarik ke Work Order (mutasi stok dilakukan saat Material Release & Product Result).`
      )
    )
      return;
    setError('');
    setNotice('');
    setActivatingId(bom.id);
    try {
      await finalizeBom(bom.id, buildPayload(bom));
      const optimistic = boms.map((b) => (b.id === bom.id ? { ...b, status: 'ACTIVE' } : b));
      setBoms(optimistic);
      writeCache(BOM_CACHE_KEY, optimistic);
      setNotice(`Formula BOM ${bom.document_number} berhasil diaktifkan dan siap digunakan di Work Order.`);
      loadData(false);
    } catch (requestError) {
      const validationMessages = requestError.response?.data?.errors;
      setError(
        requestError.response?.data?.message ||
          Object.values(validationMessages || {}).flat()[0] ||
          'Formula BOM gagal diaktifkan.'
      );
    } finally {
      setActivatingId(null);
    }
  };

  const handleDelete = async (bom) => {
    if (!window.confirm(`Hapus formula BOM ${bom.document_number}?`)) return;
    setError('');
    setNotice('');
    try {
      await deleteBom(bom.id);
      const remaining = boms.filter((b) => b.id !== bom.id);
      setBoms(remaining);
      writeCache(BOM_CACHE_KEY, remaining);
      setNotice(`BOM ${bom.document_number} berhasil dihapus.`);
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'BOM gagal dihapus.');
    }
  };

  const handlePrint = (bom) => {
    const rows = (bom.items || [])
      .map(
        (item, index) =>
          `<tr><td>${index + 1}</td><td>${escHtml(item.product?.part_number || '')}</td><td>${escHtml(item.product?.name || '')}</td><td>${escHtml(formatQuantity(item.quantity))} ${escHtml(item.unit || '')}</td></tr>`
      )
      .join('');

    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"/><title>${escHtml(bom.document_number)}</title><style>body{font-family:Arial,sans-serif;padding:24px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #999;padding:8px;text-align:left}</style></head><body><h2>PT. ALDIGENS PUTERA PERSADA</h2><h3>Bill of Materials: ${escHtml(bom.document_number)}</h3><p>Produk jadi: ${escHtml(bom.product?.part_number || '')} — ${escHtml(bom.product?.name || '')} | Hasil: ${escHtml(formatQuantity(bom.output_quantity))} ${escHtml(bom.unit)}</p><table><thead><tr><th>No</th><th>Part Number</th><th>Komponen</th><th>Kuantitas</th></tr></thead><tbody>${rows}</tbody></table><script>window.onload=function(){setTimeout(function(){window.print();},250);};</script></body></html>`;

    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };

  if (viewMode === 'form') {
    return (
      <div className="p-4 md:p-8 w-full max-w-full">
        <div className="bg-slate-900 rounded-2xl border border-slate-800 p-8 space-y-6">
          <div className="flex items-center gap-4 pb-5 border-b border-slate-800">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className="p-2.5 bg-slate-800 hover:bg-slate-700 rounded-xl text-slate-300 cursor-pointer"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div>
              <h2 className="text-xl font-bold text-white">
                {editingId ? 'Edit Formula BOM' : 'Buat Bill of Materials (BOM) Baru'}
              </h2>
              <p className="text-sm text-slate-400">
                Susun master komposisi komponen bahan baku untuk merakit Produk Jadi (tanpa mengubah stok).
              </p>
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/15 px-4 py-3 text-sm text-rose-300">
              {error}
            </div>
          )}
          {!finishedProducts.length && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/15 px-4 py-3 text-sm text-amber-300">
              Belum ada Produk Jadi aktif. Tambahkan master Produk Jadi di Inventory sebelum membuat BOM.
            </div>
          )}

          <form onSubmit={handleSave} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 bg-slate-950 p-6 rounded-2xl border border-slate-800">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Nomor BOM
                <input
                  className="mt-2 w-full rounded-xl border border-slate-800 bg-slate-900 px-4 py-3 text-sm font-mono normal-case text-indigo-400 font-bold outline-none focus:ring-2 focus:ring-indigo-500"
                  value={formData.document_number}
                  onChange={(event) => setFormData({ ...formData, document_number: event.target.value })}
                  required
                />
              </label>

              {/* Searchable Autocomplete Produk Jadi */}
              <div className="relative">
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-400">
                  Produk Jadi (Target Rakitan) *
                </label>
                <div className="relative mt-2">
                  <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-3.5" />
                  <input
                    type="text"
                    value={finishedSearch}
                    onFocus={() => setFinishedDropdownOpen(true)}
                    onBlur={() => setTimeout(() => setFinishedDropdownOpen(false), 180)}
                    onChange={(event) => {
                      const val = event.target.value;
                      setFinishedSearch(val);
                      setFinishedDropdownOpen(true);
                      if (formData.product_id) {
                        setFormData((prev) => ({ ...prev, product_id: '' }));
                      }
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && visibleFinishedProducts.length === 1) {
                        event.preventDefault();
                        handleSelectFinished(visibleFinishedProducts[0]);
                      }
                    }}
                    placeholder="Ketik Part Number atau nama produk jadi..."
                    className={`w-full rounded-xl border bg-slate-900 pl-10 pr-10 py-3 text-sm text-white outline-none focus:ring-2 focus:ring-indigo-500 ${
                      selectedFinishedProduct ? 'border-emerald-500/60' : 'border-slate-800'
                    }`}
                  />
                  {finishedSearch && (
                    <button
                      type="button"
                      onClick={handleClearFinished}
                      className="absolute right-3 top-3 text-slate-400 hover:text-white cursor-pointer"
                      title="Hapus pilihan"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {selectedFinishedProduct ? (
                  <p className="mt-1.5 text-xs text-emerald-400 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Terpilih: <strong>{selectedFinishedProduct.name}</strong> (Stok saat ini:{' '}
                    {selectedFinishedProduct.stock ?? 0} {selectedFinishedProduct.unit || 'PCS'})
                  </p>
                ) : (
                  <p className="mt-1.5 text-[11px] text-slate-500">
                    Klik daftar hasil di bawah kotak pencarian untuk memilih Produk Jadi.
                  </p>
                )}

                {finishedDropdownOpen && (
                  <div className="absolute z-30 mt-1 w-full max-h-60 overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 shadow-2xl divide-y divide-slate-800">
                    {visibleFinishedProducts.length === 0 ? (
                      <div className="px-4 py-3 text-xs text-slate-400">
                        Tidak ada Produk Jadi yang cocok dengan "{finishedSearch}".
                      </div>
                    ) : (
                      visibleFinishedProducts.map((product) => (
                        <button
                          key={product.id}
                          type="button"
                          onMouseDown={() => handleSelectFinished(product)}
                          className={`w-full text-left px-4 py-2.5 text-sm hover:bg-indigo-600/20 transition flex items-center justify-between cursor-pointer ${
                            String(formData.product_id) === String(product.id)
                              ? 'bg-indigo-600/25 text-indigo-300 font-semibold'
                              : 'text-slate-200'
                          }`}
                        >
                          <span>
                            <span className="font-mono text-xs text-indigo-400 mr-2">
                              {product.part_number || product.product_code}
                            </span>
                            {product.name}
                          </span>
                          <span className="text-xs text-slate-400 ml-2 shrink-0">
                            Stok: {product.stock ?? 0} {product.unit || 'PCS'}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              <label className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Jumlah Hasil Produksi (Output per 1x BOM)
                <input
                  type="number"
                  min="1"
                  step="1"
                  className="mt-2 w-full rounded-xl border border-slate-800 bg-slate-900 px-4 py-3 text-sm normal-case text-white outline-none focus:ring-2 focus:ring-indigo-500"
                  value={formData.output_quantity}
                  onChange={(event) => setFormData({ ...formData, output_quantity: event.target.value })}
                  required
                />
              </label>

              <label className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Catatan Formula
                <input
                  className="mt-2 w-full rounded-xl border border-slate-800 bg-slate-900 px-4 py-3 text-sm normal-case text-white outline-none focus:ring-2 focus:ring-indigo-500"
                  placeholder="Keterangan standar perakitan..."
                  value={formData.notes}
                  onChange={(event) => setFormData({ ...formData, notes: event.target.value })}
                />
              </label>
            </div>

            <div className="border-t border-slate-800 pt-6">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="font-bold text-white">Komponen &amp; Barang Satuan</h3>
                  <p className="text-xs text-slate-400">
                    Ketik nama atau part number komponen lalu klik item dari daftar yang muncul.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const nextIdx = formData.items.length;
                    setFormData({ ...formData, items: [...formData.items, { product_id: '', quantity: '1' }] });
                    setOpenComponentDropdown(nextIdx);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  <Plus className="h-4 w-4" /> Tambah Part
                </button>
              </div>

              <div className="space-y-3">
                {formData.items.map((item, index) => {
                  const selected = componentProducts.find((product) => String(product.id) === String(item.product_id));
                  const required = Number(item.quantity || 0) * Number(formData.output_quantity || 0);
                  const componentTerm = (componentSearch[index] || '').trim().toLowerCase();
                  const filteredComponents = componentTerm
                    ? componentProducts.filter((product) =>
                        `${product.part_number || ''} ${product.product_code || ''} ${product.name || ''}`
                          .toLowerCase()
                          .includes(componentTerm)
                      )
                    : componentProducts;
                  const visibleComponents = filteredComponents.slice(0, 40);

                  return (
                    <div
                      key={index}
                      className="grid grid-cols-1 md:grid-cols-[1fr_160px_auto] gap-3 items-start rounded-2xl bg-slate-950 border border-slate-800 p-4"
                    >
                      {/* Searchable Autocomplete Komponen */}
                      <div className="relative">
                        <label className="block text-xs font-bold uppercase tracking-wider text-slate-400">
                          Komponen Bahan Baku #{index + 1} *
                        </label>
                        <div className="relative mt-2">
                          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                          <input
                            type="text"
                            value={componentSearch[index] || ''}
                            onFocus={() => setOpenComponentDropdown(index)}
                            onBlur={() => setTimeout(() => setOpenComponentDropdown(null), 180)}
                            onChange={(event) => {
                              const val = event.target.value;
                              setComponentSearch((current) => ({ ...current, [index]: val }));
                              setOpenComponentDropdown(index);
                              if (item.product_id) {
                                updateItem(index, 'product_id', '');
                              }
                            }}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' && visibleComponents.length === 1) {
                                event.preventDefault();
                                handleSelectComponent(index, visibleComponents[0]);
                              }
                            }}
                            placeholder="Ketik part number atau nama barang satuan (misal: baud)..."
                            className={`w-full rounded-xl border bg-slate-900 pl-10 pr-10 py-2.5 text-sm text-white outline-none focus:ring-2 focus:ring-indigo-500 ${
                              selected ? 'border-emerald-500/60' : 'border-slate-800'
                            }`}
                          />
                          {(componentSearch[index] || item.product_id) && (
                            <button
                              type="button"
                              onClick={() => handleClearComponent(index)}
                              className="absolute right-3 top-2.5 text-slate-400 hover:text-white cursor-pointer"
                              title="Hapus pilihan"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          )}
                        </div>

                        {selected ? (
                          <span className="mt-1.5 flex items-center gap-1.5 text-[11px] text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            Terpilih: <strong>{selected.name}</strong> — Kebutuhan batch: {required}{' '}
                            {selected.unit || 'PCS'} (Stok Gudang: {selected.stock ?? 0})
                          </span>
                        ) : (
                          <span className="mt-1.5 block text-[11px] text-slate-500">
                            {componentTerm
                              ? `Ditemukan ${filteredComponents.length} barang cocok — klik salah satu di bawah.`
                              : 'Ketik kata kunci untuk mencari dari master Inventory.'}
                          </span>
                        )}

                        {openComponentDropdown === index && (
                          <div className="absolute z-30 mt-1 w-full max-h-60 overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 shadow-2xl divide-y divide-slate-800">
                            {visibleComponents.length === 0 ? (
                              <div className="px-4 py-3 text-xs text-slate-400">
                                Tidak ada komponen yang cocok dengan "{componentSearch[index]}".
                              </div>
                            ) : (
                              visibleComponents.map((product) => (
                                <button
                                  key={product.id}
                                  type="button"
                                  onMouseDown={() => handleSelectComponent(index, product)}
                                  className={`w-full text-left px-4 py-2.5 text-sm hover:bg-indigo-600/20 transition flex items-center justify-between cursor-pointer ${
                                    String(item.product_id) === String(product.id)
                                      ? 'bg-indigo-600/25 text-indigo-300 font-semibold'
                                      : 'text-slate-200'
                                  }`}
                                >
                                  <span>
                                    <span className="font-mono text-xs text-indigo-400 mr-2">
                                      {product.part_number || product.product_code}
                                    </span>
                                    {product.name}
                                  </span>
                                  <span
                                    className={`text-xs ml-2 shrink-0 ${
                                      Number(product.stock || 0) > 0 ? 'text-emerald-400' : 'text-rose-400'
                                    }`}
                                  >
                                    Stok: {product.stock ?? 0} {product.unit || 'PCS'}
                                  </span>
                                </button>
                              ))
                            )}
                          </div>
                        )}
                      </div>

                      <label className="text-xs font-bold uppercase tracking-wider text-slate-400">
                        Qty / Batch
                        <input
                          type="number"
                          min="1"
                          step="1"
                          className="mt-2 w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2.5 text-sm normal-case text-white text-center font-bold outline-none focus:ring-2 focus:ring-indigo-500"
                          value={item.quantity}
                          onChange={(event) => updateItem(index, 'quantity', event.target.value)}
                          required
                        />
                      </label>

                      <button
                        type="button"
                        disabled={formData.items.length === 1}
                        onClick={() => {
                          const nextItems = formData.items.filter((_, itemIndex) => itemIndex !== index);
                          const nextSearch = {};
                          nextItems.forEach((it, idx) => {
                            const prod = componentProducts.find((p) => String(p.id) === String(it.product_id));
                            if (prod) nextSearch[idx] = productLabel(prod);
                          });
                          setComponentSearch(nextSearch);
                          setFormData({ ...formData, items: nextItems });
                        }}
                        className="mt-6 h-10 rounded-xl px-3.5 text-rose-400 hover:bg-rose-500/20 disabled:opacity-30 cursor-pointer"
                        title="Hapus baris"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-4 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className="rounded-xl px-5 py-2.5 text-slate-300 hover:bg-slate-800 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving || !finishedProducts.length || !componentProducts.length}
                className="flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 px-6 py-2.5 font-semibold text-white disabled:opacity-50 cursor-pointer"
              >
                <Save className="h-4 w-4" />
                {saving ? 'Menyimpan...' : editingId ? 'Simpan Perubahan Formula' : 'Simpan Formula BOM'}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  const activeCount = boms.filter((b) => b.status !== 'DRAFT').length;
  const draftCount = boms.filter((b) => b.status === 'DRAFT').length;

  return (
    <div className="p-4 md:p-8 w-full max-w-full space-y-6">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-slate-900 p-6 rounded-2xl border border-slate-800 shadow-sm">
        <div className="flex items-center gap-4">
          <div className="bg-indigo-500/20 border border-indigo-500/30 p-3 rounded-xl shadow">
            <Layers className="h-6 w-6 text-indigo-400" />
          </div>
          <div>
            <h1 className="text-2xl font-extrabold text-white tracking-tight">Bill of Materials (BOM)</h1>
            <p className="text-sm text-slate-400 mt-1">
              Master formula komposisi bahan baku &amp; komponen (mutasi stok diproses via Material Release &amp; Product Result).
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={() => loadData(true)}
            className="p-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 transition cursor-pointer"
            title="Muat ulang"
          >
            <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={openAddForm}
            className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2.5 rounded-xl font-semibold shadow-lg shadow-indigo-600/20 transition cursor-pointer"
          >
            <Plus className="w-5 h-5" />
            <span>Buat BOM Baru</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex items-center justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-slate-400">Formula Aktif</p>
            <p className="text-xl font-extrabold text-emerald-400 mt-1">{activeCount} Dokumen</p>
            <p className="text-xs text-slate-500 mt-1">Siap ditarik ke Work Order</p>
          </div>
          <div className="p-3 bg-emerald-500/15 text-emerald-400 rounded-xl">
            <CheckCircle2 className="w-6 h-6" />
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex items-center justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-slate-400">Draft Formula</p>
            <p className="text-xl font-extrabold text-amber-400 mt-1">{draftCount} Dokumen</p>
            <p className="text-xs text-slate-500 mt-1">Menunggu aktivasi formula</p>
          </div>
          <div className="p-3 bg-amber-500/15 text-amber-400 rounded-xl">
            <FileEdit className="w-6 h-6" />
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col justify-center">
          <label className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
            Cari Nomor BOM / Produk Jadi
          </label>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
            <input
              type="text"
              placeholder="No. BOM, Part Number, atau Nama Produk..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-10 pr-4 py-2.5 text-sm text-slate-100 outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/15 px-4 py-3 text-sm text-rose-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-4 py-3 text-sm text-emerald-300">
          {notice}
        </div>
      )}

      <div className="bg-slate-900 rounded-2xl border border-slate-800 overflow-hidden w-full">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-950 text-slate-400 text-[11px] uppercase tracking-wider border-b border-slate-800">
                <th className="p-5 font-bold">No. BOM</th>
                <th className="p-5 font-bold">Produk Jadi</th>
                <th className="p-5 font-bold">Output</th>
                <th className="p-5 font-bold">Komponen</th>
                <th className="p-5 font-bold">Status</th>
                <th className="p-5 font-bold text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800 text-sm">
              {loading && boms.length === 0 ? (
                <tr>
                  <td colSpan="6" className="p-12 text-center text-slate-400">
                    <RefreshCw className="h-5 w-5 animate-spin inline mr-2" /> Memuat BOM...
                  </td>
                </tr>
              ) : pagination.paginatedItems.length === 0 ? (
                <tr>
                  <td colSpan="6" className="p-16 text-center text-slate-500">
                    Belum ada BOM tersimpan di database.
                  </td>
                </tr>
              ) : (
                pagination.paginatedItems.map((bom) => (
                  <tr key={bom.id} className="hover:bg-slate-800/50 transition">
                    <td className="p-5 font-mono font-bold text-indigo-400">
                      <Box className="mr-2 inline h-4 w-4 text-slate-400" />
                      {bom.document_number}
                    </td>
                    <td className="p-5 font-semibold text-white">
                      {bom.product?.part_number ? `${bom.product.part_number} — ` : ''}
                      {bom.product?.name || '-'}
                    </td>
                    <td className="p-5 text-slate-300">
                      {formatQuantity(bom.output_quantity)} {bom.unit}
                    </td>
                    <td className="p-5 text-slate-400 text-xs max-w-xs truncate">
                      {(bom.items || [])
                        .map(
                          (item) =>
                            `${item.product?.part_number || item.product?.name}: ${formatQuantity(item.quantity)} ${item.unit}`
                        )
                        .join(', ')}
                    </td>
                    <td className="p-5">
                      <span
                        className={`px-3 py-1 rounded-full text-xs font-bold ${
                          bom.status === 'DRAFT'
                            ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                            : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        }`}
                      >
                        {bom.status === 'DRAFT' ? 'Draft' : 'Aktif'}
                      </span>
                    </td>
                    <td className="p-5 text-center">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          onClick={() => openEditForm(bom)}
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-blue-400 transition cursor-pointer"
                          title="Edit Formula"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                        {bom.status === 'DRAFT' && (
                          <button
                            onClick={() => handleActivate(bom)}
                            disabled={activatingId === bom.id}
                            className="px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-600 text-emerald-300 hover:text-white disabled:opacity-50 text-xs font-semibold transition cursor-pointer"
                            title="Aktifkan Formula BOM"
                          >
                            {activatingId === bom.id ? 'Mengaktifkan...' : 'Aktifkan'}
                          </button>
                        )}
                        <button
                          onClick={() => handlePrint(bom)}
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition cursor-pointer"
                          title="Cetak BOM"
                        >
                          <Printer className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() => handleDelete(bom)}
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-600 text-rose-400 hover:text-white transition cursor-pointer"
                          title="Hapus BOM"
                        >
                          <Trash2 className="h-4 w-4" />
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
  );
}