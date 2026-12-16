import React, { useEffect, useMemo, useState, useCallback } from 'react';
import {
  ArrowLeft, Box, Edit3, Plus, Printer, Save, Search, Trash2,
  RefreshCw, Layers, CheckCircle2, FileEdit, X,
  Calendar, List, History, ChevronRight, FileText,
} from 'lucide-react';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';
import { createBom, deleteBom, finalizeBom, getBoms, getProducts, updateBom } from '../services/api';

const BOM_CACHE_KEY = 'aldigens_bom_list';
const PRODUCTS_CACHE_KEY = 'aldigens_products_cache';
const BOM_GROUPS_META_KEY = 'aldigens_bom_groups_meta';

const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

const extractCleanDate = (item) => {
  const raw = String(item?.date || item?.created_at || item?.updated_at || '');
  if (raw) {
    return raw.includes('T') ? raw.split('T')[0] : raw.slice(0, 10);
  }
  const docMatch = String(item?.document_number || '').match(/BOM-(\d{4})(\d{2})-/i);
  if (docMatch) {
    return `${docMatch[1]}-${docMatch[2]}-01`;
  }
  return '';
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

const sortNewestBom = (list = []) =>
  [...list].sort((a, b) => {
    const createdA = new Date(a.created_at || a.date || 0).getTime();
    const createdB = new Date(b.created_at || b.date || 0).getTime();
    if (createdB !== createdA) return createdB - createdA;

    return Number(b.id || 0) - Number(a.id || 0);
  });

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

const readGroupMeta = () => {
  try {
    const raw = localStorage.getItem(BOM_GROUPS_META_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

const getSavedMetaForBom = (bom) => {
  const allMeta = readGroupMeta();
  if (bom?.id && Array.isArray(allMeta[`id:${bom.id}`])) {
    return allMeta[`id:${bom.id}`];
  }
  if (bom?.document_number && Array.isArray(allMeta[bom.document_number])) {
    return allMeta[bom.document_number];
  }
  return [];
};

const writeGroupMeta = (docNo, itemsWithGroup, bomId = null, oldDocNo = null) => {
  if (!docNo && !bomId) return;
  try {
    const current = readGroupMeta();
    const serialized = itemsWithGroup.map((it) => ({
      product_id: String(it.product_id),
      group: it.group || 'COMPLEMENTARY',
      brand: it.brand || '',
    }));
    if (oldDocNo && oldDocNo !== docNo) {
      delete current[oldDocNo];
    }
    if (docNo) {
      current[docNo] = serialized;
    }
    if (bomId) {
      current[`id:${bomId}`] = serialized;
    }
    localStorage.setItem(BOM_GROUPS_META_KEY, JSON.stringify(current));
  } catch {
    // abaikan jika storage penuh
  }
};

const isActiveStatus = (status) => {
  const st = String(status || '').toUpperCase();
  return st === 'AKTIF' || st === 'ACTIVE';
};

const newBomNumber = () =>
  `BOM-${new Date().toISOString().slice(0, 7).replace('-', '')}-${Math.floor(1000 + Math.random() * 9000)}`;

const emptyItemRow = (group = 'MAIN') => ({
  product_id: '',
  quantity: '1',
  brand: '',
  unit: 'PCS',
  group, // 'MAIN' | 'COMPLEMENTARY'
  searchText: '',
});

const emptyForm = () => ({
  document_number: newBomNumber(),
  product_id: '',
  output_quantity: '1',
  items: [emptyItemRow('MAIN'), emptyItemRow('COMPLEMENTARY')],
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
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  const [searchTerm, setSearchTerm] = useState('');
  const [viewMode, setViewMode] = useState('list');
  const [editingId, setEditingId] = useState(null);
  const [originalDocNumber, setOriginalDocNumber] = useState(null);

  // Tab & Filter Bulan
  const [activeTab, setActiveTab] = useState('list');
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [selectedHistoryYear, setSelectedHistoryYear] = useState(currentYear);
  const [expandedHistoryMonthKey, setExpandedHistoryMonthKey] = useState(null);

  const [boms, setBoms] = useState(() => sortNewestBom(readCache(BOM_CACHE_KEY)));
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
          const sorted = sortNewestBom(bomList);
          setBoms(sorted);
          writeCache(BOM_CACHE_KEY, sorted);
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

  const availableMonthOptions = useMemo(() => {
    const set = new Set();
    boms.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) set.add(ym.key);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [boms]);

  const filteredBOMs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return boms.filter((bom) => {
      if (monthFilter !== 'ALL') {
        const ym = extractYearMonth(extractCleanDate(bom));
        if (ym?.key !== monthFilter) return false;
      }
      if (!q) return true;
      return (
        String(bom.document_number || '').toLowerCase().includes(q) ||
        String(bom.product?.name || '').toLowerCase().includes(q) ||
        String(bom.product?.part_number || '').toLowerCase().includes(q)
      );
    });
  }, [boms, searchTerm, monthFilter]);

  const pagination = usePagination(filteredBOMs, 10);

  // Rekap History Per Bulan (Januari s/d Bulan Berjalan)
  const availableYears = useMemo(() => {
    const years = new Set([currentYear]);
    boms.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (ym) years.add(ym.year);
    });
    return Array.from(years).sort((a, b) => b - a);
  }, [boms, currentYear]);

  const monthlyHistoryRecords = useMemo(() => {
    const maxMonth = selectedHistoryYear === currentYear ? currentMonth : 12;
    const grouped = new Map();

    boms.forEach((item) => {
      const ym = extractYearMonth(extractCleanDate(item));
      if (!ym || ym.year !== selectedHistoryYear) return;
      if (!grouped.has(ym.key)) grouped.set(ym.key, []);
      grouped.get(ym.key).push(item);
    });

    const records = [];
    for (let m = maxMonth; m >= 1; m -= 1) {
      const key = `${selectedHistoryYear}-${String(m).padStart(2, '0')}`;
      const list = grouped.get(key) || [];
      const draftItems = list.filter((b) => String(b.status || '').toUpperCase() === 'DRAFT').length;
      const activeItems = list.filter((b) => isActiveStatus(b.status)).length;

      records.push({
        key,
        month: m,
        year: selectedHistoryYear,
        label: `${MONTHS_ID[m - 1]} ${selectedHistoryYear}`,
        isPastMonth: selectedHistoryYear < currentYear || m < currentMonth,
        items: list,
        totalDocs: list.length,
        activeCount: activeItems,
        draftCount: draftItems,
      });
    }
    return records;
  }, [boms, selectedHistoryYear, currentYear, currentMonth]);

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
    setOriginalDocNumber(null);
    setFinishedSearch('');
    setFinishedDropdownOpen(false);
    setOpenComponentDropdown(null);
    setFormData(emptyForm());
    setViewMode('form');
  };

  const openEditForm = (bom) => {
    setError('');
    setNotice('');
    setEditingId(bom.id);
    setOriginalDocNumber(bom.document_number);
    setFinishedSearch(bom.product ? productLabel(bom.product) : '');
    setFinishedDropdownOpen(false);
    setOpenComponentDropdown(null);

    const savedMeta = getSavedMetaForBom(bom);

    const mappedItems = (bom.items || []).map((item, idx) => {
      const metaMatch =
        savedMeta.find((m) => String(m.product_id) === String(item.product_id)) || savedMeta[idx];
      return {
        product_id: String(item.product_id),
        quantity: String(Number(item.quantity)),
        brand: metaMatch?.brand || item.product?.brand || item.brand || '',
        unit: item.unit || item.product?.unit || 'PCS',
        group: metaMatch?.group || item.group || 'MAIN',
        searchText: item.product ? productLabel(item.product) : '',
      };
    });

    setFormData({
      document_number: bom.document_number,
      product_id: String(bom.product_id),
      output_quantity: String(Number(bom.output_quantity)),
      items: mappedItems.length ? mappedItems : [emptyItemRow('MAIN')],
      notes: bom.notes || '',
      status: bom.status || 'DRAFT',
    });
    setViewMode('form');
  };

  const updateItem = (index, patch) => {
    setFormData((current) => ({
      ...current,
      items: current.items.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)),
    }));
  };

  const addItemInGroup = (group) => {
    setFormData((current) => {
      const nextIdx = current.items.length;
      setOpenComponentDropdown(nextIdx);
      return {
        ...current,
        items: [...current.items, emptyItemRow(group)],
      };
    });
  };

  const removeItemAt = (index) => {
    setFormData((current) => {
      if (current.items.length <= 1) return current;
      return {
        ...current,
        items: current.items.filter((_, itemIndex) => itemIndex !== index),
      };
    });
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
    updateItem(index, {
      product_id: String(product.id),
      brand: product.brand || '',
      unit: product.unit || 'PCS',
      searchText: productLabel(product),
    });
    setOpenComponentDropdown(null);
  };

  const handleClearComponent = (index) => {
    updateItem(index, {
      product_id: '',
      brand: '',
      searchText: '',
    });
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

      const validItems = formData.items.filter((item) => item.product_id);
      if (!validItems.length) throw new Error('Minimal isi 1 komponen pada Main Product atau Complementary.');
      if (validItems.some((item) => !Number.isFinite(Number(item.quantity)) || Number(item.quantity) <= 0))
        throw new Error('Kuantitas komponen harus lebih besar dari 0.');

      const seenProductIds = new Set();
      for (const item of validItems) {
        const pid = String(item.product_id);
        if (seenProductIds.has(pid)) {
          throw new Error('Komponen yang sama tidak boleh dipilih lebih dari satu kali dalam satu BOM.');
        }
        seenProductIds.add(pid);
      }

      // Urutkan Main Product terlebih dahulu, lalu Complementary
      const orderedItems = [
        ...validItems.filter((it) => it.group === 'MAIN'),
        ...validItems.filter((it) => it.group !== 'MAIN'),
      ];

      const payload = {
        document_number: formData.document_number.trim(),
        product_id: Number(formData.product_id),
        output_quantity: Number(formData.output_quantity),
        unit: selectedProduct.unit || 'PCS',
        notes: formData.notes || null,
        items: orderedItems.map((item) => {
          const component = componentProducts.find((product) => String(product.id) === String(item.product_id));
          return {
            product_id: Number(item.product_id),
            quantity: Number(item.quantity),
            unit: item.unit || component?.unit || 'PCS',
          };
        }),
      };

      const response = editingId
        ? await updateBom(editingId, { ...payload, status: formData.status, action: 'draft' })
        : await createBom({ ...payload, status: 'DRAFT', action: 'draft' });

      const savedBom = response.data?.data;
      writeGroupMeta(
        savedBom?.document_number || payload.document_number,
        orderedItems,
        savedBom?.id || editingId,
        originalDocNumber
      );

      if (savedBom) {
        const nextBoms = sortNewestBom(
          editingId
            ? boms.map((b) => (b.id === editingId ? savedBom : b))
            : [savedBom, ...boms]
        );
        setBoms(nextBoms);
        writeCache(BOM_CACHE_KEY, nextBoms);
        if (!editingId) pagination.setCurrentPage(1);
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
      const res = await finalizeBom(bom.id, buildPayload(bom));
      const activatedBom = res?.data?.data;
      const optimistic = boms.map((b) =>
        b.id === bom.id ? (activatedBom || { ...b, status: 'AKTIF' }) : b
      );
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
    const items = bom.items || [];
    const mainProductName = bom.product?.name || '-';
    const savedMeta = getSavedMetaForBom(bom);

    const enrichedItems = items.map((item, idx) => {
      const metaMatch =
        savedMeta.find((m) => String(m.product_id) === String(item.product_id)) || savedMeta[idx];
      return {
        ...item,
        group: metaMatch?.group || item.group || 'COMPLEMENTARY',
        brand: metaMatch?.brand || item.product?.brand || item.brand || '',
      };
    });

    const mainItems = enrichedItems.filter((it) => it.group === 'MAIN');
    const compItems = enrichedItems.filter((it) => it.group !== 'MAIN');

    const renderGroupRows = (list) =>
      list
        .map((item, index) => {
          const desc = item.product?.name || item.name || '-';
          const brand = item.brand || '';
          const partNo = item.product?.part_number || item.product?.product_code || '';
          const qty = formatQuantity(item.quantity);
          const unit = item.unit || item.product?.unit || 'Pcs';

          return `
            <tr>
              <td class="center">${index + 1}</td>
              <td>${escHtml(desc)}</td>
              <td class="center">${escHtml(brand)}</td>
              <td class="center">${escHtml(partNo)}</td>
              <td class="center">${escHtml(qty)}</td>
              <td class="center">${escHtml(unit)}</td>
            </tr>
          `;
        })
        .join('');

    const renderEmptyRows = (count) =>
      Array.from({ length: count })
        .map(
          () => `
            <tr class="empty-row">
              <td>&nbsp;</td>
              <td></td>
              <td></td>
              <td></td>
              <td></td>
              <td></td>
            </tr>
          `
        )
        .join('');

    const mainRowsHtml = renderGroupRows(mainItems) + renderEmptyRows(Math.max(1, 3 - mainItems.length));
    const compRowsHtml = renderGroupRows(compItems) + renderEmptyRows(Math.max(6, 16 - compItems.length));

    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Bill Of Material - ${escHtml(mainProductName)}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 12mm 14mm;
    }
    * {
      box-sizing: border-box;
    }
    body {
      font-family: Arial, Helvetica, sans-serif;
      color: #000;
      margin: 0;
      padding: 16px;
      font-size: 11px;
    }
    .doc-title {
      text-align: center;
      font-size: 15px;
      font-weight: bold;
      margin: 0 0 6px 0;
      letter-spacing: 0.2px;
    }
    .doc-meta {
      display: flex;
      justify-content: space-between;
      font-size: 10px;
      margin-bottom: 6px;
      color: #222;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      border: 1.5px solid #000;
    }
    th, td {
      border: 1px solid #000;
      padding: 3px 6px;
      font-size: 10.5px;
      line-height: 1.3;
      vertical-align: middle;
    }
    thead th {
      background-color: #d9d9d9 !important;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
      font-weight: bold;
      text-align: center;
      padding: 5px 6px;
      font-size: 11px;
    }
    .section-row td {
      font-weight: bold;
      background-color: #f7f7f7 !important;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
      padding: 4px 6px;
      font-size: 11px;
    }
    .center {
      text-align: center;
    }
    .empty-row td {
      height: 19px;
    }
    .notes-box {
      margin-top: 8px;
      font-size: 10px;
    }
  </style>
</head>
<body>
  <h1 class="doc-title">Bill Of Material ${escHtml(mainProductName)}</h1>
  <div class="doc-meta">
    <span><strong>No. BOM:</strong> ${escHtml(bom.document_number || '-')}</span>
    <span><strong>Output Batch:</strong> ${escHtml(formatQuantity(bom.output_quantity || 1))} ${escHtml(bom.unit || 'Pcs')}</span>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width: 5%;">No.</th>
        <th style="width: 51%;">Parts Description</th>
        <th style="width: 15%;">Brand</th>
        <th style="width: 15%;">Part No.</th>
        <th style="width: 7%;">Qty/<br/>unit</th>
        <th style="width: 7%;">Each</th>
      </tr>
    </thead>
    <tbody>
      <tr class="section-row">
        <td colspan="2">Main Product : ${escHtml(mainProductName)}</td>
        <td></td>
        <td></td>
        <td></td>
        <td></td>
      </tr>
      ${mainRowsHtml}
      <tr class="section-row">
        <td colspan="2">Complementary</td>
        <td></td>
        <td></td>
        <td></td>
        <td></td>
      </tr>
      ${compRowsHtml}
    </tbody>
  </table>

  ${bom.notes ? `<div class="notes-box"><strong>Note:</strong> ${escHtml(bom.notes)}</div>` : ''}

  <script>
    window.onload = function() {
      window.focus();
      setTimeout(function() {
        window.print();
      }, 250);
    };
  </script>
</body>
</html>`;

    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      setError('Pop-up diblokir oleh browser. Izinkan pop-up untuk mencetak dokumen BOM.');
      return;
    }
    printWindow.document.write(html);
    printWindow.document.close();
  };

  // Helper render baris komponen (dipakai untuk Main Product & Complementary)
  const renderComponentGroupTable = (groupKey, title, subtitle, badgeColor) => {
    const groupEntries = formData.items
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) => item.group === groupKey);

    return (
      <div className="rounded-2xl border border-slate-800 bg-slate-950/80 overflow-visible">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4 bg-slate-950 border-b border-slate-800 rounded-t-2xl">
          <div className="flex items-center gap-3">
            <span className={`px-2.5 py-1 rounded-lg text-xs font-bold uppercase tracking-wider ${badgeColor}`}>
              {title}
            </span>
            <div>
              <h3 className="font-bold text-white text-sm">{title}</h3>
              <p className="text-xs text-slate-400">{subtitle}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => addItemInGroup(groupKey)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white cursor-pointer shrink-0"
          >
            <Plus className="h-4 w-4" /> Tambah Baris {title}
          </button>
        </div>

        {/* Header kolom persis template print */}
        <div className="hidden md:grid md:grid-cols-[44px_1fr_140px_140px_96px_96px_44px] gap-2.5 px-5 py-2.5 bg-slate-900/70 border-b border-slate-800 text-[11px] font-bold uppercase tracking-wider text-slate-400">
          <div className="text-center">No.</div>
          <div>Parts Description *</div>
          <div>Brand</div>
          <div>Part No.</div>
          <div className="text-center">Qty/unit</div>
          <div className="text-center">Each</div>
          <div className="text-center">Aksi</div>
        </div>

        <div className="divide-y divide-slate-800/80">
          {groupEntries.length === 0 ? (
            <div className="px-5 py-6 text-center text-xs text-slate-500">
              Belum ada item di bagian {title}. Klik tombol "Tambah Baris {title}" di atas.
            </div>
          ) : (
            groupEntries.map(({ item, idx }, localIndex) => {
              const selected = componentProducts.find((p) => String(p.id) === String(item.product_id));
              const term = (item.searchText || '').trim().toLowerCase();
              const filteredComponents = term
                ? componentProducts.filter((p) =>
                    `${p.part_number || ''} ${p.product_code || ''} ${p.name || ''} ${p.brand || ''}`
                      .toLowerCase()
                      .includes(term)
                  )
                : componentProducts;
              const visibleComponents = filteredComponents.slice(0, 40);

              return (
                <div
                  key={idx}
                  className="grid grid-cols-1 md:grid-cols-[44px_1fr_140px_140px_96px_96px_44px] gap-2.5 items-start px-5 py-3.5"
                >
                  {/* No. */}
                  <div className="pt-2.5 text-center font-mono text-xs font-bold text-slate-400">
                    {localIndex + 1}
                  </div>

                  {/* Parts Description (Autocomplete) */}
                  <div className="relative">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-3" />
                      <input
                        type="text"
                        value={item.searchText || ''}
                        onFocus={() => setOpenComponentDropdown(idx)}
                        onBlur={() => setTimeout(() => setOpenComponentDropdown(null), 180)}
                        onChange={(event) => {
                          const val = event.target.value;
                          updateItem(idx, {
                            searchText: val,
                            ...(item.product_id ? { product_id: '' } : {}),
                          });
                          setOpenComponentDropdown(idx);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' && visibleComponents.length === 1) {
                            event.preventDefault();
                            handleSelectComponent(idx, visibleComponents[0]);
                          }
                        }}
                        placeholder="Ketik nama part atau part number..."
                        className={`w-full rounded-xl border bg-slate-900 pl-9 pr-8 py-2 text-sm text-white outline-none focus:ring-2 focus:ring-indigo-500 ${
                          selected ? 'border-emerald-500/60' : 'border-slate-800'
                        }`}
                      />
                      {(item.searchText || item.product_id) && (
                        <button
                          type="button"
                          onClick={() => handleClearComponent(idx)}
                          className="absolute right-2.5 top-2.5 text-slate-400 hover:text-white cursor-pointer"
                          title="Hapus pilihan"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>

                    {selected && (
                      <p className="mt-1 text-[11px] text-emerald-400">
                        Stok Gudang: {selected.stock ?? 0} {selected.unit || 'PCS'}
                      </p>
                    )}

                    {openComponentDropdown === idx && (
                      <div className="absolute z-30 mt-1 w-full max-h-60 overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 shadow-2xl divide-y divide-slate-800">
                        {visibleComponents.length === 0 ? (
                          <div className="px-4 py-3 text-xs text-slate-400">
                            Tidak ada part yang cocok dengan "{item.searchText}".
                          </div>
                        ) : (
                          visibleComponents.map((product) => (
                            <button
                              key={product.id}
                              type="button"
                              onMouseDown={() => handleSelectComponent(idx, product)}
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

                  {/* Brand */}
                  <div>
                    <input
                      type="text"
                      placeholder="Brand..."
                      value={item.brand || ''}
                      onChange={(e) => updateItem(idx, { brand: e.target.value })}
                      className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-white outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>

                  {/* Part No. */}
                  <div>
                    <input
                      type="text"
                      readOnly
                      value={selected?.part_number || selected?.product_code || '-'}
                      className="w-full rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2 text-xs font-mono text-indigo-300 outline-none"
                    />
                  </div>

                  {/* Qty/unit */}
                  <div>
                    <input
                      type="number"
                      min="0.001"
                      step="any"
                      value={item.quantity}
                      onChange={(e) => updateItem(idx, { quantity: e.target.value })}
                      className="w-full rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-2 text-sm text-white text-center font-bold outline-none focus:ring-2 focus:ring-indigo-500"
                      required={Boolean(item.product_id)}
                    />
                  </div>

                  {/* Each (Satuan) */}
                  <div>
                    <input
                      type="text"
                      value={item.unit || selected?.unit || 'PCS'}
                      onChange={(e) => updateItem(idx, { unit: e.target.value })}
                      className="w-full rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-2 text-sm text-white text-center outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>

                  {/* Hapus */}
                  <div className="flex justify-center">
                    <button
                      type="button"
                      disabled={formData.items.length === 1}
                      onClick={() => removeItemAt(idx)}
                      className="h-9 w-9 rounded-xl flex items-center justify-center text-rose-400 hover:bg-rose-500/20 disabled:opacity-30 cursor-pointer"
                      title="Hapus baris"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    );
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
                Susun struktur BOM sesuai format cetak (Main Product &amp; Complementary).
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
                  Main Product / Produk Jadi *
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
                    Judul Cetak: <strong>Bill Of Material {selectedFinishedProduct.name}</strong> (Stok saat ini:{' '}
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

            {/* 2 Bagian Komponen sesuai Template Print BOM */}
            <div className="space-y-5">
              {renderComponentGroupTable(
                'MAIN',
                'Main Product',
                `Komponen utama di bawah header "Main Product : ${selectedFinishedProduct?.name || '...'}"`,
                'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30'
              )}

              {renderComponentGroupTable(
                'COMPLEMENTARY',
                'Complementary',
                'Komponen pelengkap, bracket, wiring harness, baut, isolasi, dan consumable',
                'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
              )}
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

  const activeCount = boms.filter((b) => isActiveStatus(b.status)).length;
  const draftCount = boms.filter((b) => String(b.status || '').toUpperCase() === 'DRAFT').length;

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

      {/* Switcher Tab Daftar & History Per Bulan */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 bg-slate-900 p-4 rounded-2xl border border-slate-800 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('list')}
            className={`px-4 py-2 rounded-xl text-sm font-semibold flex items-center gap-2 transition cursor-pointer ${
              activeTab === 'list'
                ? 'bg-indigo-600 text-white shadow'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <List className="h-4 w-4" />
            <span>Daftar BOM</span>
            <span className={`px-2 py-0.5 text-xs rounded-full ${activeTab === 'list' ? 'bg-black/25' : 'bg-slate-700'}`}>
              {boms.length}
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
              className="px-3 py-2 bg-slate-950 border border-slate-800 text-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-500"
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

      {activeTab === 'list' ? (
        <>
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
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    pagination.setCurrentPage(1);
                  }}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-10 pr-4 py-2.5 text-sm text-slate-100 outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>
          </div>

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
                    pagination.paginatedItems.map((bom) => {
                      const st = String(bom.status || '').toUpperCase();
                      return (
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
                                st === 'DRAFT'
                                  ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                  : st === 'NONAKTIF'
                                  ? 'bg-slate-700/40 text-slate-300 border border-slate-600'
                                  : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                              }`}
                            >
                              {st === 'DRAFT' ? 'Draft' : st === 'NONAKTIF' ? 'Nonaktif' : 'Aktif'}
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
                              {st === 'DRAFT' && (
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
        </>
      ) : (
        /* ---------- TAB 2: HISTORY PER BULAN (INLINE ACCORDION) ---------- */
        <div className="bg-slate-900 rounded-2xl border border-slate-800 p-6 space-y-4">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
            <div>
              <h2 className="text-lg font-bold text-white">
                Catatan History Bill of Materials (BOM) Per Bulan
              </h2>
              <p className="text-xs text-slate-400">
                Rekap master formula BOM otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk langsung membuka rinciannya.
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
                className="px-3 py-1.5 bg-slate-950 border border-slate-800 text-slate-200 rounded-xl text-sm font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
              >
                {availableYears.map((yr) => (
                  <option key={yr} value={yr}>{yr}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-800 rounded-xl">
            <table className="min-w-full divide-y divide-slate-800">
              <thead className="bg-slate-950 border-b border-slate-800">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-slate-400 uppercase">Periode Bulan</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-400 uppercase">Total Formula</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-400 uppercase">Aktif</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-slate-400 uppercase">Draft</th>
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
                            ? 'bg-indigo-950/60'
                            : 'hover:bg-slate-800/50'
                        }`}
                      >
                        <td className="px-6 py-3.5 whitespace-nowrap text-sm font-semibold text-white">
                          <div className="flex items-center gap-2">
                            <Calendar className="h-4 w-4 text-indigo-400" />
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
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-bold text-slate-200">
                          {rec.totalDocs} Formula
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-emerald-400 font-semibold">
                          {rec.activeCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-amber-400 font-semibold">
                          {rec.draftCount}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedHistoryMonthKey(isSelected ? null : rec.key);
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 border border-indigo-500/30 transition cursor-pointer"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            <span>{isSelected ? 'Tutup Rincian' : 'Lihat Rincian'}</span>
                            <ChevronRight className={`h-3.5 w-3.5 transition-transform ${isSelected ? 'rotate-90' : ''}`} />
                          </button>
                        </td>
                      </tr>

                      {isSelected && (
                        <tr>
                          <td colSpan={5} className="p-4 bg-slate-950 border-t border-slate-800">
                            <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 space-y-3">
                              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-800 pb-2.5">
                                <div>
                                  <h3 className="text-sm font-bold text-white">
                                    Rincian Formula BOM — {rec.label}
                                  </h3>
                                  <p className="text-xs text-slate-400">
                                    Total {rec.totalDocs} dokumen BOM • Aktif: {rec.activeCount} • Draft: {rec.draftCount}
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
                                  Tidak ada catatan formula BOM pada bulan {rec.label}.
                                </p>
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="min-w-full divide-y divide-slate-800 text-sm">
                                    <thead>
                                      <tr className="text-left text-xs uppercase text-slate-400 border-b border-slate-800">
                                        <th className="py-2 px-3">Tanggal</th>
                                        <th className="py-2 px-3">No. BOM</th>
                                        <th className="py-2 px-3">Produk Jadi</th>
                                        <th className="py-2 px-3">Output</th>
                                        <th className="py-2 px-3">Komponen</th>
                                        <th className="py-2 px-3 text-center">Status</th>
                                        <th className="py-2 px-3 text-center">Aksi</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-800">
                                      {rec.items.map((bItem, i) => {
                                        const itemSt = String(bItem.status || '').toUpperCase();
                                        return (
                                          <tr key={bItem.id || i} className="hover:bg-slate-800/50">
                                            <td className="py-2 px-3 text-slate-400 whitespace-nowrap">
                                              {extractCleanDate(bItem) || '-'}
                                            </td>
                                            <td className="py-2 px-3 font-mono font-bold text-indigo-400 whitespace-nowrap">
                                              {bItem.document_number}
                                            </td>
                                            <td className="py-2 px-3 text-white font-medium">
                                              {bItem.product?.part_number ? `${bItem.product.part_number} — ` : ''}
                                              {bItem.product?.name || '-'}
                                            </td>
                                            <td className="py-2 px-3 text-slate-300 whitespace-nowrap">
                                              {formatQuantity(bItem.output_quantity)} {bItem.unit}
                                            </td>
                                            <td className="py-2 px-3 text-slate-400 text-xs max-w-xs truncate">
                                              {(bItem.items || [])
                                                .map(
                                                  (it) =>
                                                    `${it.product?.part_number || it.product?.name}: ${formatQuantity(it.quantity)} ${it.unit}`
                                                )
                                                .join(', ')}
                                            </td>
                                            <td className="py-2 px-3 text-center whitespace-nowrap">
                                              <span
                                                className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                                                  itemSt === 'DRAFT'
                                                    ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                                    : itemSt === 'NONAKTIF'
                                                    ? 'bg-slate-700/40 text-slate-300 border border-slate-600'
                                                    : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                                }`}
                                              >
                                                {itemSt === 'DRAFT' ? 'Draft' : itemSt === 'NONAKTIF' ? 'Nonaktif' : 'Aktif'}
                                              </span>
                                            </td>
                                            <td className="py-2 px-3 text-center whitespace-nowrap space-x-2">
                                              <button
                                                type="button"
                                                onClick={() => openEditForm(bItem)}
                                                className="text-blue-400 hover:text-blue-300 inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                              >
                                                <Edit3 className="h-3.5 w-3.5" /> Edit
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => handlePrint(bItem)}
                                                className="text-slate-300 hover:text-white inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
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