import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
    ClipboardCheck, Plus, Calendar, List, History, ChevronRight, FileText, Printer, Pencil, RotateCcw, RefreshCw
} from 'lucide-react';
import api from '../services/api';
import { swalError, swalToast } from '../utils/swal';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';

const COMM_STORAGE_KEY = 'aldigens_commissionings';
const DO_STORAGE_KEY = 'aldigens_delivery_orders';
const CUSTOMER_STORAGE_KEY = 'aldigens_customers';

const DEFAULT_INSPECTOR_NAME = 'PT ALDIGENS PUTERA PERSADA';

const MONTHS_ID = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

const TOTAL_PRINT_ROWS = 26;

const GROUP_TITLE_BY_CODE = {
    A: 'RELATED TREEWAY',
    B: 'SEAT BELT',
    C: 'BRACKET SUPPORT',
    D: 'WIRING HARNESS',
};

const isValidDbId = (id) => {
    const num = Number(id);
    return Number.isInteger(num) && num > 0 && num < 2147483647;
};

const escapeHtml = (str) =>
    String(str ?? '').replace(/[&<>"']/g, (c) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
    }[c]));

const extractCleanDate = (item) => {
    const raw = String(
        item?.commissioning_date || item?.installation_date || item?.date || item?.created_at || ''
    );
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

const extractYearOnly = (val, fallbackYear = '') => {
    const m = String(val || '').match(/(\d{4})/);
    return m ? m[1] : fallbackYear;
};

const normalizeYearInput = (val) => String(val ?? '').replace(/\D/g, '').slice(0, 4);

const formatYearOnlySlashDate = (val, fallbackYear = String(new Date().getFullYear())) => {
    const year = extractYearOnly(val, fallbackYear);
    const blank = '\u00A0\u00A0\u00A0\u00A0\u00A0';
    return `${blank} / ${blank} / ${year}`;
};

const buildApiDateFromYear = (yearInput, originalFullDate = '', defaultToToday = false) => {
    const cleanYear = normalizeYearInput(yearInput);
    if (!cleanYear) return null;
    const origMatch = String(originalFullDate || '').match(/^\d{4}-(\d{2})-(\d{2})/);
    if (origMatch) {
        return `${cleanYear}-${origMatch[1]}-${origMatch[2]}`;
    }
    if (defaultToToday) {
        const now = new Date();
        const mm = String(now.getMonth() + 1).padStart(2, '0');
        const dd = String(now.getDate()).padStart(2, '0');
        return `${cleanYear}-${mm}-${dd}`;
    }
    return `${cleanYear}-01-01`;
};

const formatMarkSymbol = (val) => {
    const s = String(val || '').trim().toLowerCase();
    if (!s || s === '-' || s === 'blank' || s === 'kosong') return '';
    if (s === 'good' || s === 'v' || s === 'ok') return 'V';
    if (s === 'bad' || s === 'x') return 'X';
    if (s === 'fixed' || s === 'corrected' || s === 'correction made') return '⊗';
    return String(val);
};

const DEFAULT_ITEMS = [
    { no: 'A', check_item: 'RELATED TREEWAY', isGroup: true, physical: '', function: '', remarks: '' },
    { no: '1', check_item: 'Related Treeway Valve', isGroup: false, physical: '', function: '', remarks: '' },
    { no: 'B', check_item: 'SEAT BELT', isGroup: true, physical: '', function: '', remarks: '' },
    { no: '1', check_item: 'Seat Belt 2 Point', isGroup: false, physical: '', function: '', remarks: '' },
    { no: 'C', check_item: 'BRACKET SUPPORT', isGroup: true, physical: '', function: '', remarks: '' },
    { no: '1', check_item: 'Bracket Related Treeway Valve', isGroup: false, physical: '', function: '', remarks: '' },
    { no: '2', check_item: 'Bracket Seat Belt 2 Point', isGroup: false, physical: '', function: '', remarks: '' },
    { no: 'D', check_item: 'WIRING HARNESS', isGroup: true, physical: '', function: '', remarks: '' },
    { no: '1', check_item: 'Wiring Harness Treeway Valve', isGroup: false, physical: '', function: '', remarks: '' },
];

const isGroupHeaderItem = (it) => {
    if (typeof it?.isGroup === 'boolean') return it.isGroup;
    if (typeof it?.is_group === 'boolean') return it.is_group;
    const noStr = String(it?.no ?? '').trim();
    return /^[A-Z]$/i.test(noStr);
};

const getNextGroupLetter = (list = []) => {
    let maxCode = 64;
    list.forEach((it) => {
        if (isGroupHeaderItem(it)) {
            const ch = String(it?.no ?? '').trim().toUpperCase();
            if (/^[A-Z]$/.test(ch)) {
                maxCode = Math.max(maxCode, ch.charCodeAt(0));
            }
        }
    });
    return maxCode >= 90 ? 'Z' : String.fromCharCode(maxCode + 1);
};

const extractDoChecklistItems = (selectedDo, baseItems = []) => {
    const rawItems = Array.isArray(selectedDo?.items) ? selectedDo.items : [];
    const validItems = rawItems.filter(
        (it) => String(it?.description || it?.name || it?.part_number || '').trim() !== ''
    );
    if (validItems.length === 0) return [];

    const nextLetter = getNextGroupLetter(baseItems);
    return [
        {
            no: nextLetter,
            check_item: 'ITEM PENGIRIMAN DO',
            isGroup: true,
            physical: '',
            function: '',
            remarks: '',
            fromDo: true,
        },
        ...validItems.map((it, idx) => ({
            no: String(idx + 1),
            check_item: String(it.description || it.name || it.part_number || '').trim(),
            isGroup: false,
            physical: '',
            function: '',
            remarks: String(it.notes || it.item_notes || '').trim(),
            fromDo: true,
        })),
    ];
};

const normalizeChecklistItems = (rawItems) => {
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
        return DEFAULT_ITEMS.map((item) => ({ ...item }));
    }

    const filtered = rawItems.filter(
        (it) => String(it?.no ?? '').trim() !== '' || String(it?.check_item ?? '').trim() !== ''
    );
    if (filtered.length === 0) {
        return DEFAULT_ITEMS.map((item) => ({ ...item }));
    }

    const hasDotFormat = filtered.some((it) => /^[A-Z]\.\d+$/i.test(String(it?.no ?? '').trim()));
    if (hasDotFormat) {
        const result = [];
        let lastGroup = '';
        filtered.forEach((it) => {
            const rawNo = String(it?.no ?? '').trim();
            const m = rawNo.match(/^([A-Z])\.(\d+)$/i);
            if (m) {
                const grpCode = m[1].toUpperCase();
                const subNo = m[2];
                if (grpCode !== lastGroup) {
                    result.push({
                        no: grpCode,
                        check_item: GROUP_TITLE_BY_CODE[grpCode] || `BAGIAN ${grpCode}`,
                        isGroup: true,
                        physical: '',
                        function: '',
                        remarks: '',
                    });
                    lastGroup = grpCode;
                }
                result.push({
                    no: subNo,
                    check_item: it?.check_item ?? '',
                    isGroup: false,
                    physical: it?.physical ?? it?.result ?? '',
                    function: it?.function ?? '',
                    remarks: it?.remarks ?? '',
                });
            } else {
                const group = isGroupHeaderItem(it);
                result.push({
                    no: rawNo,
                    check_item: it?.check_item ?? '',
                    isGroup: group,
                    physical: group ? '' : (it?.physical ?? it?.result ?? ''),
                    function: group ? '' : (it?.function ?? ''),
                    remarks: group ? '' : (it?.remarks ?? ''),
                });
            }
        });
        return result;
    }

    return filtered.map((it) => {
        const group = isGroupHeaderItem(it);
        return {
            no: it?.no ?? '',
            check_item: it?.check_item ?? '',
            isGroup: group,
            physical: group ? '' : (it?.physical ?? it?.result ?? ''),
            function: group ? '' : (it?.function ?? ''),
            remarks: group ? '' : (it?.remarks ?? ''),
        };
    });
};

const buildPaddedPrintRows = (rawItems) => {
    const normalized = normalizeChecklistItems(rawItems);
    const expanded = [];
    normalized.forEach((it, idx) => {
        if (idx > 0 && isGroupHeaderItem(it)) {
            expanded.push({ no: '', check_item: '', isGroup: false, physical: '', function: '', remarks: '' });
        }
        expanded.push(it);
    });
    while (expanded.length < TOTAL_PRINT_ROWS) {
        expanded.push({ no: '', check_item: '', isGroup: false, physical: '', function: '', remarks: '' });
    }
    return expanded;
};

const PRINT_COMM_STYLE = `
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; }
  body {
    font-family: Arial, Helvetica, sans-serif;
    font-size: 11px;
    line-height: 1.25;
    color: #000;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .page { padding: 10mm 14mm; }
  .head { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 12px; }
  .co-info { line-height: 1.35; }
  .co-name { font-weight: 700; font-size: 13px; }
  .doc-no { font-size: 11px; white-space: nowrap; padding-top: 2px; }
  .title { text-align: center; font-weight: 700; font-size: 15px; letter-spacing: 0.4px; text-transform: uppercase; margin-bottom: 8px; }

  .info-box { border: 2px solid #000; padding: 6px 10px 14px; margin-bottom: 8px; }
  .info-table { width: 100%; border-collapse: collapse; font-size: 11px; }
  .info-table td { padding: 2px 0; vertical-align: top; }
  .nowrap { white-space: nowrap; }
  .center { text-align: center; }
  .bold { font-weight: 700; }
  .semibold { font-weight: 600; }

  .note-box {
    border: 2px solid #000;
    padding: 5px 10px;
    margin-bottom: 8px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
    text-align: center;
    font-size: 10.5px;
  }
  .note-title {
    font-weight: 700;
    text-align: center;
  }
  .note-legend {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-wrap: wrap;
    gap: 20px;
  }
  .note-item { display: inline-flex; align-items: center; gap: 4px; }
  .dots { letter-spacing: 2px; }

  .check-table { width: 100%; border-collapse: collapse; border: 2px solid #000; font-size: 10.5px; }
  .check-table th {
    background: #d9d9d9;
    border: 1px solid #000;
    padding: 2px 6px;
    text-align: center;
    font-weight: 700;
  }
  .check-table td {
    border: 1px solid #000;
    padding: 2px 6px;
    height: 18px;
    vertical-align: middle;
  }

  .comment-box {
    border-left: 2px solid #000;
    border-right: 2px solid #000;
    border-bottom: 2px solid #000;
    padding: 6px 10px 24px;
    font-size: 10.5px;
  }
  .comment-label { margin-bottom: 4px; }

  .sign-section {
    page-break-inside: avoid;
    break-inside: avoid;
  }

  .approval-row {
    display: flex;
    justify-content: space-between;
    margin-top: 14px;
    margin-bottom: 0;
    padding: 0 8px;
    font-size: 11px;
  }
  .approval-col { width: 46%; }

  .sign-row {
    display: flex;
    justify-content: space-between;
    gap: 16px;
    margin-top: 26mm;
    font-size: 10.5px;
    page-break-inside: avoid;
    break-inside: avoid;
  }
  .sign-col { border-top: 1px solid #000; padding-top: 3px; text-align: center; }
`;

function buildCommissioningHtml(comm = {}) {
    const docNo = comm.report_no || comm.commissioning_code || comm.comm_number || '002/08/26/UT/APP';
    const customerName = comm.customer?.customer_name || comm.customer_approval || '-';
    const inspectorName = DEFAULT_INSPECTOR_NAME;
    const approvalName = customerName;
    const unitModel = comm.unit_model || comm.unit || comm.model || '-';
    const serialNo = comm.serial_no || comm.serial_number || '-';
    const commYear = extractYearOnly(comm.commissioning_date, String(new Date().getFullYear()));
    const checklistRows = buildPaddedPrintRows(comm.items);

    const rowsHtml = checklistRows
        .map((row) => {
            const group = isGroupHeaderItem(row);
            return `
                <tr>
                    <td class="center ${group ? 'bold' : ''}">${row.no ? escapeHtml(row.no) : '&nbsp;'}</td>
                    <td class="${group ? 'bold' : ''}">${escapeHtml(row.check_item || '')}</td>
                    <td class="center semibold">${group ? '' : escapeHtml(formatMarkSymbol(row.physical))}</td>
                    <td class="center semibold">${group ? '' : escapeHtml(formatMarkSymbol(row.function))}</td>
                    <td>${group ? '' : escapeHtml(row.remarks || '')}</td>
                </tr>
            `;
        })
        .join('');

    const notesHtml = escapeHtml(comm.notes || '').replace(/\r?\n/g, '<br/>');

    return `<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8" />
    <title>Installation Report - ${escapeHtml(docNo)}</title>
    <style>${PRINT_COMM_STYLE}</style>
</head>
<body>
<div class="page">
    <div class="head">
        <div class="co-info">
            <div class="co-name">PT. ALDIGENS Putera Persada</div>
            <div>Jl. Jend Ahmad Yani</div>
            <div>Bekasi 17141</div>
        </div>
        <div class="doc-no">No. : ${escapeHtml(docNo)}</div>
    </div>

    <div class="title">INSTALLATION REPORT</div>

    <div class="info-box">
        <table class="info-table">
            <tbody>
                <tr>
                    <td class="nowrap" style="width:17%;">Customer's Name</td>
                    <td class="center" style="width:2%;">:</td>
                    <td style="width:31%;">${escapeHtml(customerName)}</td>
                    <td style="width:18%;"></td>
                    <td style="width:2%;"></td>
                    <td style="width:30%;"></td>
                </tr>
                <tr>
                    <td class="nowrap">QQ</td>
                    <td class="center">:</td>
                    <td>${escapeHtml(comm.qq || '')}</td>
                    <td class="nowrap">No. PO</td>
                    <td class="center">:</td>
                    <td>${escapeHtml(comm.ref_po || '-')}</td>
                </tr>
                <tr>
                    <td class="nowrap">Unit Model</td>
                    <td class="center">:</td>
                    <td class="semibold">${escapeHtml(unitModel)}</td>
                    <td class="nowrap">Serial No.</td>
                    <td class="center">:</td>
                    <td>${escapeHtml(serialNo)}</td>
                </tr>
                <tr>
                    <td class="nowrap">Installation Date</td>
                    <td class="center">:</td>
                    <td>${escapeHtml(formatYearOnlySlashDate(comm.installation_date, commYear))}</td>
                    <td class="nowrap">Commissioning Date</td>
                    <td class="center">:</td>
                    <td>${escapeHtml(formatYearOnlySlashDate(comm.commissioning_date, commYear))}</td>
                </tr>
            </tbody>
        </table>
    </div>

    <div class="note-box">
        <div class="note-title">Inspection Note :</div>
        <div class="note-legend">
            <div class="note-item"><span>V</span><span class="dots">.......</span><span>Good,</span></div>
            <div class="note-item"><span>X</span><span class="dots">.......</span><span>Bad;</span></div>
            <div class="note-item"><span>⊗</span><span class="dots">.......</span><span>Correction Made</span></div>
        </div>
    </div>

    <table class="check-table">
        <thead>
            <tr>
                <th rowspan="2" style="width:7%;">No.</th>
                <th rowspan="2" style="width:35%;">Inspection Item</th>
                <th style="width:16%;">Phisycal</th>
                <th rowspan="2" style="width:16%;">Function</th>
                <th rowspan="2" style="width:26%;">Remaks</th>
            </tr>
            <tr>
                <th>Appearance</th>
            </tr>
        </thead>
        <tbody>
            ${rowsHtml}
        </tbody>
    </table>

    <div class="comment-box">
        <div class="comment-label">Customer Comment &amp; Remaks :</div>
        <div>${notesHtml}</div>
    </div>

    <div class="sign-section">
        <div class="approval-row">
            <div class="approval-col">Inspector : ${escapeHtml(inspectorName)}</div>
            <div class="approval-col">Customer Approval : ${escapeHtml(approvalName)}</div>
        </div>

        <div class="sign-row">
            <div class="sign-col" style="width:26%;">PT ALDIGENS PUTERA PERSADA</div>
            <div class="sign-col" style="width:22%;">PRODUCTION</div>
            <div class="sign-col" style="width:14%;">QC</div>
            <div class="sign-col" style="width:28%;">${escapeHtml(customerName)}</div>
        </div>
    </div>
</div>
</body>
</html>`;
}

function printCommissioningDocument(comm) {
    if (!comm) return;

    const htmlContent = buildCommissioningHtml(comm);

    const oldFrame = document.getElementById('print-commissioning-frame');
    if (oldFrame) oldFrame.remove();

    const iframe = document.createElement('iframe');
    iframe.id = 'print-commissioning-frame';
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

    setTimeout(() => {
        try {
            iframe.contentWindow.focus();
            iframe.contentWindow.print();
        } catch {
            swalError('Gagal Cetak', 'Browser tidak mendukung cetak otomatis di perangkat ini.');
        }
    }, 250);
}

export default function Commissioning() {
    const currentYear = new Date().getFullYear();
    const currentMonth = new Date().getMonth() + 1;

    const [commissionings, setCommissionings] = useState(() => {
        try {
            const saved = JSON.parse(localStorage.getItem(COMM_STORAGE_KEY) || '[]');
            return Array.isArray(saved) ? saved : [];
        } catch {
            return [];
        }
    });
    const [customersList, setCustomersList] = useState(() => {
        try {
            const saved = JSON.parse(localStorage.getItem(CUSTOMER_STORAGE_KEY) || '[]');
            return Array.isArray(saved) ? saved : [];
        } catch {
            return [];
        }
    });
    const [deliveryOrders, setDeliveryOrders] = useState(() => {
        try {
            const saved = JSON.parse(localStorage.getItem(DO_STORAGE_KEY) || '[]');
            return Array.isArray(saved) ? saved.filter((d) => d.status !== 'Cancelled') : [];
        } catch {
            return [];
        }
    });
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [showModal, setShowModal] = useState(false);
    const [editingId, setEditingId] = useState(null);

    // Tab & Filter Bulan
    const [activeTab, setActiveTab] = useState('list');
    const [monthFilter, setMonthFilter] = useState('ALL');
    const [selectedHistoryYear, setSelectedHistoryYear] = useState(currentYear);
    const [expandedHistoryMonthKey, setExpandedHistoryMonthKey] = useState(null);

    const availableMonthOptions = useMemo(() => {
        const set = new Set();
        commissionings.forEach((item) => {
            const ym = extractYearMonth(extractCleanDate(item));
            if (ym) set.add(ym.key);
        });
        return Array.from(set).sort((a, b) => b.localeCompare(a));
    }, [commissionings]);

    const filteredCommissionings = useMemo(() => {
        if (monthFilter === 'ALL') return commissionings;
        return commissionings.filter((item) => {
            const ym = extractYearMonth(extractCleanDate(item));
            return ym?.key === monthFilter;
        });
    }, [commissionings, monthFilter]);

    const pagination = usePagination(filteredCommissionings, 10);

    // Rekap History Per Bulan (Januari s/d Bulan Berjalan)
    const availableYears = useMemo(() => {
        const years = new Set([currentYear]);
        commissionings.forEach((item) => {
            const ym = extractYearMonth(extractCleanDate(item));
            if (ym) years.add(ym.year);
        });
        return Array.from(years).sort((a, b) => b - a);
    }, [commissionings, currentYear]);

    const monthlyHistoryRecords = useMemo(() => {
        const maxMonth = selectedHistoryYear === currentYear ? currentMonth : 12;
        const grouped = new Map();

        commissionings.forEach((item) => {
            const ym = extractYearMonth(extractCleanDate(item));
            if (!ym || ym.year !== selectedHistoryYear) return;
            if (!grouped.has(ym.key)) grouped.set(ym.key, []);
            grouped.get(ym.key).push(item);
        });

        const records = [];
        for (let m = maxMonth; m >= 1; m -= 1) {
            const key = `${selectedHistoryYear}-${String(m).padStart(2, '0')}`;
            const list = grouped.get(key) || [];
            const completedCount = list.filter((c) => (c.status || 'COMPLETED') === 'COMPLETED').length;
            const approvedCount = list.filter((c) => c.status === 'APPROVED').length;
            const pendingCount = list.length - completedCount - approvedCount;

            records.push({
                key,
                month: m,
                year: selectedHistoryYear,
                label: `${MONTHS_ID[m - 1]} ${selectedHistoryYear}`,
                isPastMonth: selectedHistoryYear < currentYear || m < currentMonth,
                items: list,
                totalDocs: list.length,
                completedCount,
                approvedCount,
                pendingCount,
            });
        }
        return records;
    }, [commissionings, selectedHistoryYear, currentYear, currentMonth]);

    const [reportNo, setReportNo] = useState('002/08/26/UT/APP');
    const [doNumber, setDoNumber] = useState('');
    const [soNumber, setSoNumber] = useState('');
    const [refPo, setRefPo] = useState('');
    const [qq, setQq] = useState('');
    const [customerId, setCustomerId] = useState('');
    const [unitModel, setUnitModel] = useState('');
    const [serialNo, setSerialNo] = useState('');
    const [installationDate, setInstallationDate] = useState('');
    const [commissioningDate, setCommissioningDate] = useState('');
    const [originalInstallationDate, setOriginalInstallationDate] = useState('');
    const [originalCommissioningDate, setOriginalCommissioningDate] = useState('');
    const [customerApproval, setCustomerApproval] = useState('');
    const [notes, setNotes] = useState('');
    const [items, setItems] = useState(DEFAULT_ITEMS);

    const getCustomerNameById = useCallback((id) => {
        if (!id) return '';
        const found = customersList.find((c) => String(c.id) === String(id));
        return found?.customer_name || '';
    }, [customersList]);

    const syncedCustomerApproval = customerId
        ? (getCustomerNameById(customerId) || customerApproval || '')
        : '';

    const fetchData = useCallback(async (isInitial = false) => {
        if (!isInitial) setLoading(true);
        try {
            const [commRes, custRes, doRes] = await Promise.allSettled([
                api.get('/commissionings', { timeout: 8000 }),
                api.get('/customers', { timeout: 8000 }),
                api.get('/delivery-orders', { timeout: 8000 }),
            ]);

            if (commRes.status === 'fulfilled') {
                const raw = commRes.value?.data?.data || commRes.value?.data || [];
                const apiComms = Array.isArray(raw) ? raw : [];
                const localComms = JSON.parse(localStorage.getItem(COMM_STORAGE_KEY) || '[]');
                const localMap = new Map(
                    (Array.isArray(localComms) ? localComms : []).map((c) => [
                        c?.commissioning_code || c?.comm_number || String(c?.id),
                        c,
                    ])
                );

                const mergedComms = apiComms.map((apiItem) => {
                    const key = apiItem?.commissioning_code || apiItem?.comm_number || String(apiItem?.id);
                    const localMatch = localMap.get(key);
                    const custName = apiItem.customer?.customer_name || localMatch?.customer?.customer_name || '';
                    return {
                        ...(localMatch || {}),
                        ...apiItem,
                        qq: apiItem.qq ?? localMatch?.qq ?? '',
                        technician_name: DEFAULT_INSPECTOR_NAME,
                        customer_approval: custName || apiItem.customer_approval || localMatch?.customer_approval || '',
                        items: apiItem.items && apiItem.items.length ? apiItem.items : localMatch?.items || [],
                    };
                });

                setCommissionings(mergedComms);
                localStorage.setItem(COMM_STORAGE_KEY, JSON.stringify(mergedComms));
            }

            if (custRes.status === 'fulfilled') {
                const rawCust = custRes.value?.data?.data || custRes.value?.data?.customers || custRes.value?.data || [];
                const custArray = Array.isArray(rawCust) ? rawCust : [];
                setCustomersList(custArray);
                if (custArray.length > 0) {
                    localStorage.setItem(CUSTOMER_STORAGE_KEY, JSON.stringify(custArray));
                }
            }

            if (doRes.status === 'fulfilled') {
                const rawDO = doRes.value?.data?.data?.data || doRes.value?.data?.data || doRes.value?.data || [];
                const apiDOs = Array.isArray(rawDO) ? rawDO : [];
                setDeliveryOrders(apiDOs.filter((d) => d.status !== 'Cancelled'));
            }
        } catch (err) {
            console.error('Gagal memuat data komisioning:', err.response?.data || err.message);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchData(true);
    }, [fetchData]);

    const handleDoChange = (selectedDoNum) => {
        setDoNumber(selectedDoNum ?? '');
        if (!selectedDoNum) {
            setSoNumber('');
            setRefPo('');
            setCustomerId('');
            setCustomerApproval('');
            setItems((prev) => prev.filter((it) => !it.fromDo));
            return;
        }

        const selected = deliveryOrders.find((d) => d.do_number === selectedDoNum);
        if (selected) {
            if (['Waiting Production', 'In Production', 'Draft'].includes(selected.status)) {
                swalToast(
                    `Peringatan: DO ini berstatus "${selected.status}". Komisioning umumnya dilakukan setelah barang tiba di lokasi customer.`,
                    'warning'
                );
            }

            setSoNumber(selected.so_number ?? '');
            setRefPo(
                selected.customer_po ||
                selected.ref_po ||
                selected.refPo ||
                selected.reff_po ||
                selected.sales_order?.client_po_number ||
                ''
            );

            // Item DO dimasukkan ke checklist bawah (Unit Model tetap manual untuk tipe unit seperti PC 200, PC 300)
            setItems((prev) => {
                const baseItems = prev.filter((it) => !it.fromDo);
                const doChecklistRows = extractDoChecklistItems(selected, baseItems);
                return [...baseItems, ...doChecklistRows];
            });

            if (selected.customer_id) {
                const nextCustId = String(selected.customer_id);
                setCustomerId(nextCustId);
                setCustomerApproval(getCustomerNameById(nextCustId) || selected.customer_name || '');
            } else if (selected.customer_name) {
                const matchedCust = customersList.find(
                    (c) =>
                        String(c.id) === String(selected.customer_id) ||
                        (c.customer_name || '').toLowerCase().trim() === (selected.customer_name || '').toLowerCase().trim() ||
                        (c.customer_name || '').toLowerCase().includes((selected.customer_name || '').toLowerCase())
                );
                if (matchedCust) {
                    setCustomerId(String(matchedCust.id));
                    setCustomerApproval(matchedCust.customer_name || '');
                }
            }
        }
    };

    const handleAddItem = (asGroup = false) => {
        if (asGroup) {
            const nextLetter = getNextGroupLetter(items);
            setItems([
                ...items,
                { no: nextLetter, check_item: '', isGroup: true, physical: '', function: '', remarks: '' },
            ]);
            return;
        }

        let nextSubNo = 1;
        for (let i = items.length - 1; i >= 0; i -= 1) {
            if (isGroupHeaderItem(items[i])) break;
            const n = parseInt(items[i].no, 10);
            if (!Number.isNaN(n)) {
                nextSubNo = n + 1;
                break;
            }
        }
        setItems([
            ...items,
            { no: String(nextSubNo), check_item: '', isGroup: false, physical: '', function: '', remarks: '' },
        ]);
    };

    const handleResetTemplateItems = () => {
        setItems(DEFAULT_ITEMS.map((item) => ({ ...item })));
    };

    const handleRemoveItem = (index) => {
        setItems(items.filter((_, i) => i !== index));
    };

    const handleItemChange = (index, field, value) => {
        const newItems = [...items];
        const nextVal = value ?? '';
        if (field === 'isGroup') {
            const flag = Boolean(value);
            newItems[index] = {
                ...newItems[index],
                isGroup: flag,
                physical: flag ? '' : (newItems[index].physical ?? ''),
                function: flag ? '' : (newItems[index].function ?? ''),
                remarks: flag ? '' : newItems[index].remarks,
            };
        } else {
            newItems[index] = { ...newItems[index], [field]: nextVal };
        }
        setItems(newItems);
    };

    const handleOpenCreate = () => {
        setEditingId(null);
        setReportNo(`00${commissionings.length + 1}/${String(currentMonth).padStart(2, '0')}/${String(currentYear).slice(-2)}/UT/APP`);
        setDoNumber('');
        setSoNumber('');
        setRefPo('');
        setQq('');
        setCustomerId('');
        setUnitModel('');
        setSerialNo('');
        setInstallationDate(String(currentYear));
        setCommissioningDate(String(currentYear));
        setOriginalInstallationDate('');
        setOriginalCommissioningDate('');
        setCustomerApproval('');
        setNotes('');
        setItems(DEFAULT_ITEMS.map((item) => ({ ...item })));
        setShowModal(true);
    };

    const handleOpenEdit = (comm) => {
        const origInstall = comm.installation_date ? String(comm.installation_date).slice(0, 10) : '';
        const origComm = comm.commissioning_date ? String(comm.commissioning_date).slice(0, 10) : '';
        const resolvedCustId = comm.customer_id != null
            ? String(comm.customer_id)
            : (comm.customer?.id != null ? String(comm.customer.id) : '');
        const resolvedCustName = getCustomerNameById(resolvedCustId) || comm.customer?.customer_name || comm.customer_approval || '';

        setEditingId(comm.id);
        setReportNo(comm.report_no ?? comm.commissioning_code ?? comm.comm_number ?? '002/08/26/UT/APP');
        setDoNumber(comm.do_number ?? '');
        setSoNumber(comm.so_number ?? '');
        setRefPo(comm.ref_po ?? '');
        setQq(comm.qq ?? '');
        setCustomerId(resolvedCustId);
        setUnitModel(comm.unit_model ?? comm.unit ?? comm.model ?? comm.unit_name ?? '');
        setSerialNo(comm.serial_no ?? comm.serial_number ?? comm.sn ?? '');
        setOriginalInstallationDate(origInstall);
        setOriginalCommissioningDate(origComm);
        setInstallationDate(extractYearOnly(origInstall));
        setCommissioningDate(extractYearOnly(origComm));
        setCustomerApproval(resolvedCustName);
        setNotes(comm.notes ?? '');
        setItems(normalizeChecklistItems(comm.items));
        setShowModal(true);
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!customerId) {
            swalError('Data Belum Lengkap', 'Pilih Customer terlebih dahulu.');
            return;
        }

        const cleanCommYear = normalizeYearInput(commissioningDate);
        if (!/^\d{4}$/.test(cleanCommYear)) {
            swalError('Data Belum Valid', 'Isi tahun Commissioning Date dengan 4 digit (contoh: 2026).');
            return;
        }

        const cleanInstallYear = normalizeYearInput(installationDate);
        if (installationDate && !/^\d{4}$/.test(cleanInstallYear)) {
            swalError('Data Belum Valid', 'Isi tahun Installation Date dengan 4 digit (contoh: 2026) atau kosongkan.');
            return;
        }

        const selectedCustomerObj = customersList.find((c) => String(c.id) === String(customerId));
        const existingItem = editingId ? commissionings.find((c) => c.id === editingId) : null;
        const cleanDocNo = (reportNo || '').trim() || existingItem?.commissioning_code || existingItem?.comm_number || '002/08/26/UT/APP';
        const normalizedItems = normalizeChecklistItems(items);
        const resolvedCustomerName = selectedCustomerObj?.customer_name || existingItem?.customer?.customer_name || syncedCustomerApproval || '';

        const apiPayload = {
            commissioning_code: cleanDocNo,
            report_no: cleanDocNo,
            do_number: doNumber || null,
            so_number: soNumber || null,
            ref_po: refPo || null,
            qq: qq || null,
            customer_id: Number(customerId),
            unit_model: unitModel || null,
            serial_no: serialNo || null,
            installation_date: cleanInstallYear
                ? buildApiDateFromYear(cleanInstallYear, originalInstallationDate, false)
                : null,
            commissioning_date: buildApiDateFromYear(cleanCommYear, originalCommissioningDate, true),
            technician_name: DEFAULT_INSPECTOR_NAME,
            customer_approval: resolvedCustomerName || null,
            notes: notes || null,
            items: normalizedItems,
            status: 'COMPLETED',
        };

        setSaving(true);
        try {
            const isUpdateOnServer = editingId && isValidDbId(editingId);
            const res = isUpdateOnServer
                ? await api.put(`/commissionings/${editingId}`, apiPayload, { timeout: 10000 })
                : await api.post('/commissionings', apiPayload, { timeout: 10000 });

            const savedFromServer = res.data?.data || {};
            const mergedRecord = {
                ...apiPayload,
                ...savedFromServer,
                qq,
                technician_name: DEFAULT_INSPECTOR_NAME,
                customer_approval: resolvedCustomerName,
                customer: savedFromServer.customer || selectedCustomerObj || existingItem?.customer || { customer_name: '-' },
                items: normalizedItems,
            };

            const updatedList = editingId
                ? commissionings.map((c) => (c.id === editingId ? mergedRecord : c))
                : [mergedRecord, ...commissionings];

            setCommissionings(updatedList);
            localStorage.setItem(COMM_STORAGE_KEY, JSON.stringify(updatedList));

            if (!editingId && doNumber) {
                try {
                    const savedDOs = JSON.parse(localStorage.getItem(DO_STORAGE_KEY) || '[]');
                    const updatedDOs = savedDOs.map((doItem) =>
                        doItem.do_number === doNumber ? { ...doItem, status: 'Delivered' } : doItem
                    );
                    localStorage.setItem(DO_STORAGE_KEY, JSON.stringify(updatedDOs));
                } catch {
                    // Abaikan error sinkronisasi cache DO lokal
                }
            }

            swalToast(
                res.data?.message || (editingId ? 'Data Komisioning berhasil diperbarui!' : 'Data Komisioning berhasil disimpan!'),
                'success'
            );
            setShowModal(false);
            setEditingId(null);
            fetchData(true);
        } catch (err) {
            console.error('GAGAL SIMPAN KOMISIONING:', err.response?.data || err.message);
            const serverMsg =
                err.response?.data?.message ||
                (err.response?.data?.errors ? Object.values(err.response.data.errors).flat().join(', ') : null) ||
                err.message;
            swalError('Gagal Menyimpan Komisioning', serverMsg);
        } finally {
            setSaving(false);
        }
    };

    const handlePrint = (comm) => {
        printCommissioningDocument(comm);
    };

    const statusBadgeClass = (status) => {
        if (status === 'APPROVED') return 'bg-blue-600 text-white border-blue-500';
        if (status === 'COMPLETED' || !status) return 'bg-emerald-600 text-white border-emerald-500';
        return 'bg-amber-500 text-white border-amber-400';
    };

    return (
        <div className="p-4 md:p-8 w-full max-w-full space-y-6">
            {/* Header */}
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-white p-6 rounded-2xl shadow-sm border border-slate-800">
                <div className="flex items-center gap-4">
                    <div className="bg-emerald-500 p-3 rounded-xl shadow">
                        <ClipboardCheck className="h-6 w-6 text-white" />
                    </div>
                    <div>
                        <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">Komisioning & Installation Report</h1>
                        <p className="text-sm text-slate-500 mt-1">Manajemen pengujian unit, fisik, fungsional, dan Berita Acara</p>
                    </div>
                </div>
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        onClick={() => fetchData(false)}
                        title="Refresh data dari server"
                        className="p-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl transition cursor-pointer"
                    >
                        <RefreshCw className={`w-5 h-5 ${loading ? 'animate-spin' : ''}`} />
                    </button>
                    <button
                        type="button"
                        onClick={handleOpenCreate}
                        className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white px-5 py-2.5 rounded-xl font-medium shadow-lg shadow-emerald-500/20 transition-all cursor-pointer"
                    >
                        <Plus className="w-5 h-5" />
                        <span>Buat Komisioning Baru</span>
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
                                ? 'bg-emerald-600 text-white shadow'
                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                    >
                        <List className="h-4 w-4" />
                        <span>Daftar Komisioning</span>
                        <span className={`px-2 py-0.5 text-xs rounded-full ${activeTab === 'list' ? 'bg-black/20' : 'bg-slate-200'}`}>
                            {commissionings.length}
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
                            className="px-3 py-2 bg-slate-50 border border-slate-700 text-slate-700 rounded-xl text-sm outline-none focus:ring-2 focus:ring-emerald-500"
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

            {activeTab === 'list' ? (
                /* ---------- TAB 1: DAFTAR KOMISIONING ---------- */
                <div className="bg-white rounded-2xl shadow-sm overflow-hidden border border-slate-800">
                    <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                            <thead>
                                <tr className="bg-slate-50 text-slate-600 text-xs uppercase tracking-wider border-b border-slate-800">
                                    <th className="p-4">No. Dokumen</th>
                                    <th className="p-4">Customer</th>
                                    <th className="p-4">No. DO / No. PO</th>
                                    <th className="p-4">Unit Model / S/N</th>
                                    <th className="p-4">Tanggal</th>
                                    <th className="p-4">Inspector</th>
                                    <th className="p-4">Status</th>
                                    <th className="p-4 text-center">Aksi</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800 text-sm">
                                {loading && commissionings.length === 0 ? (
                                    <tr><td colSpan="8" className="p-6 text-center text-slate-400">Memuat data...</td></tr>
                                ) : pagination.paginatedItems.length === 0 ? (
                                    <tr><td colSpan="8" className="p-10 text-center text-slate-400">Belum ada data komisioning.</td></tr>
                                ) : (
                                    pagination.paginatedItems.map((comm) => (
                                        <tr key={comm.id || comm.commissioning_code} className="hover:bg-slate-50/80 transition">
                                            <td className="p-4 font-semibold text-slate-700">{comm.commissioning_code || comm.comm_number}</td>
                                            <td className="p-4 font-medium text-slate-700">{comm.customer?.customer_name || '-'}</td>
                                            <td className="p-4">
                                                <div className="text-slate-700">DO: {comm.do_number || '-'}</div>
                                                <div className="text-xs text-orange-600 font-medium">PO: {comm.ref_po || '-'}</div>
                                            </td>
                                            <td className="p-4">
                                                <div className="text-slate-700">{comm.unit_model || comm.unit || comm.model || comm.unit_name || '-'}</div>
                                                <div className="text-xs text-slate-400">S/N: {comm.serial_no || comm.serial_number || comm.sn || '-'}</div>
                                            </td>
                                            <td className="p-4 text-slate-500 whitespace-nowrap">{extractCleanDate(comm) || '-'}</td>
                                            <td className="p-4">{comm.technician_name || DEFAULT_INSPECTOR_NAME}</td>
                                            <td className="p-4">
                                                <span className={`inline-flex items-center whitespace-nowrap px-2.5 py-1 text-xs font-semibold rounded-full border ${statusBadgeClass(comm.status)}`}>
                                                    {comm.status || 'COMPLETED'}
                                                </span>
                                            </td>
                                            <td className="p-4 text-center">
                                                <div className="flex justify-center gap-2">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleOpenEdit(comm)}
                                                        className="bg-amber-500 hover:bg-amber-600 text-white px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition"
                                                    >
                                                        Edit
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handlePrint(comm)}
                                                        className="bg-slate-700 hover:bg-slate-800 text-white px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition"
                                                    >
                                                        Cetak Report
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
            ) : (
                /* ---------- TAB 2: HISTORY PER BULAN (INLINE ACCORDION) ---------- */
                <div className="bg-white rounded-2xl shadow-sm border border-slate-800 p-6 space-y-4">
                    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                        <div>
                            <h2 className="text-lg font-bold text-slate-900">
                                Catatan History Komisioning Per Bulan
                            </h2>
                            <p className="text-xs text-slate-500">
                                Rekap laporan komisioning otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk langsung membuka rinciannya.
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
                                    <th className="px-6 py-3 text-center text-xs font-semibold text-slate-500 uppercase">Total Komisioning</th>
                                    <th className="px-6 py-3 text-center text-xs font-semibold text-slate-500 uppercase">Completed</th>
                                    <th className="px-6 py-3 text-center text-xs font-semibold text-slate-500 uppercase">Approved</th>
                                    <th className="px-6 py-3 text-center text-xs font-semibold text-slate-500 uppercase">Pending / Lainnya</th>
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
                                                        <Calendar className="h-4 w-4 text-emerald-600" />
                                                        <span>{rec.label}</span>
                                                        {rec.isPastMonth ? (
                                                            <span className="px-2 py-0.5 text-[10px] rounded bg-slate-100 text-slate-600 border border-slate-700">
                                                                Arsip Bulan Lalu
                                                            </span>
                                                        ) : (
                                                            <span className="px-2 py-0.5 text-[10px] font-semibold rounded bg-emerald-600 text-white border border-emerald-500">
                                                                Bulan Berjalan
                                                            </span>
                                                        )}
                                                    </div>
                                                </td>
                                                <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-bold text-slate-800">
                                                    {rec.totalDocs} Dokumen
                                                </td>
                                                <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-emerald-600 font-semibold">
                                                    {rec.completedCount}
                                                </td>
                                                <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-blue-600 font-semibold">
                                                    {rec.approvedCount}
                                                </td>
                                                <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-amber-600 font-semibold">
                                                    {rec.pendingCount}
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
                                                    <td colSpan={6} className="p-4 bg-slate-50 border-t border-slate-800">
                                                        <div className="p-4 rounded-xl bg-white border border-slate-800 space-y-3 shadow-xs">
                                                            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-800 pb-2.5">
                                                                <div>
                                                                    <h3 className="text-sm font-bold text-slate-900">
                                                                        Rincian Komisioning — {rec.label}
                                                                    </h3>
                                                                    <p className="text-xs text-slate-500">
                                                                        Total {rec.totalDocs} laporan komisioning • Completed: {rec.completedCount}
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
                                                                    Tidak ada catatan komisioning pada bulan {rec.label}.
                                                                </p>
                                                            ) : (
                                                                <div className="overflow-x-auto">
                                                                    <table className="min-w-full divide-y divide-slate-800 text-sm">
                                                                        <thead>
                                                                            <tr className="text-left text-xs uppercase text-slate-400 border-b border-slate-800">
                                                                                <th className="py-2 px-3">Tanggal</th>
                                                                                <th className="py-2 px-3">No. Dokumen</th>
                                                                                <th className="py-2 px-3">Customer</th>
                                                                                <th className="py-2 px-3">No. DO / PO</th>
                                                                                <th className="py-2 px-3">Unit Model / S/N</th>
                                                                                <th className="py-2 px-3">Inspector</th>
                                                                                <th className="py-2 px-3 text-center">Status</th>
                                                                                <th className="py-2 px-3 text-center">Aksi</th>
                                                                            </tr>
                                                                        </thead>
                                                                        <tbody className="divide-y divide-slate-800">
                                                                            {rec.items.map((cItem, i) => (
                                                                                <tr key={cItem.id || cItem.commissioning_code || i} className="hover:bg-slate-50">
                                                                                    <td className="py-2 px-3 text-slate-500 whitespace-nowrap">
                                                                                        {extractCleanDate(cItem) || '-'}
                                                                                    </td>
                                                                                    <td className="py-2 px-3 font-mono font-bold text-slate-800 whitespace-nowrap">
                                                                                        {cItem.commissioning_code || cItem.comm_number}
                                                                                    </td>
                                                                                    <td className="py-2 px-3 text-slate-700 font-medium">
                                                                                        {cItem.customer?.customer_name || '-'}
                                                                                    </td>
                                                                                    <td className="py-2 px-3 text-xs">
                                                                                        <div className="text-slate-700">DO: {cItem.do_number || '-'}</div>
                                                                                        <div className="text-orange-600 font-medium">PO: {cItem.ref_po || '-'}</div>
                                                                                    </td>
                                                                                    <td className="py-2 px-3 text-xs">
                                                                                        <div className="text-slate-700">{cItem.unit_model || cItem.unit || cItem.model || '-'}</div>
                                                                                        <div className="text-slate-400">S/N: {cItem.serial_no || cItem.serial_number || cItem.sn || '-'}</div>
                                                                                    </td>
                                                                                    <td className="py-2 px-3 text-slate-600">{cItem.technician_name || DEFAULT_INSPECTOR_NAME}</td>
                                                                                    <td className="py-2 px-3 text-center whitespace-nowrap">
                                                                                        <span className={`inline-flex items-center whitespace-nowrap px-2 py-0.5 rounded-full text-xs font-semibold border ${statusBadgeClass(cItem.status)}`}>
                                                                                            {cItem.status || 'COMPLETED'}
                                                                                        </span>
                                                                                    </td>
                                                                                    <td className="py-2 px-3 text-center whitespace-nowrap space-x-2">
                                                                                        <button
                                                                                            type="button"
                                                                                            onClick={() => handleOpenEdit(cItem)}
                                                                                            className="text-amber-500 hover:text-amber-600 inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                                                                        >
                                                                                            <Pencil className="h-3.5 w-3.5" /> Edit
                                                                                        </button>
                                                                                        <button
                                                                                            type="button"
                                                                                            onClick={() => handlePrint(cItem)}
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

            {/* --- MODAL FORM TAMBAH / EDIT --- */}
            {showModal && (
                <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50 overflow-y-auto">
                    <div className="bg-white rounded-xl max-w-5xl w-full p-6 my-8 shadow-xl max-h-[92vh] overflow-y-auto border border-slate-800">
                        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 pb-3 mb-4 border-b border-slate-800">
                            <div>
                                <h2 className="text-xl font-bold text-slate-900">
                                    {editingId ? 'Edit Installation Report & Komisioning' : 'Form Installation Report & Komisioning'}
                                </h2>
                                <p className="text-xs text-slate-500">PT. ALDIGENS Putera Persada — Format Standar Installation Report</p>
                            </div>
                            <div className="w-full sm:w-56">
                                <label className="block text-[11px] font-semibold text-slate-500 mb-1">No. Dokumen</label>
                                <input
                                    type="text"
                                    placeholder="002/08/26/UT/APP"
                                    value={reportNo ?? ''}
                                    onChange={(e) => setReportNo(e.target.value)}
                                    className="w-full border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-semibold"
                                />
                            </div>
                        </div>

                        <form onSubmit={handleSubmit} className="space-y-4">
                            <div className="p-3.5 bg-blue-50/50 border border-blue-200 rounded-lg grid grid-cols-1 md:grid-cols-2 gap-3">
                                <div>
                                    <label className="block text-xs font-bold text-slate-700 mb-1">Tarik Data dari DO (Surat Jalan)</label>
                                    <select
                                        value={doNumber ?? ''}
                                        onChange={(e) => handleDoChange(e.target.value)}
                                        className="w-full border border-blue-300 rounded-lg p-2 text-sm bg-white focus:ring-2 focus:ring-blue-500"
                                    >
                                        <option value="">-- Pilih DO (Opsional) --</option>
                                        {deliveryOrders.map((d) => (
                                            <option key={d.id || d.do_number} value={d.do_number}>
                                                {d.do_number} - {d.customer_name || 'Customer'}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                                <div>
                                    <label className="block text-xs font-bold text-slate-700 mb-1">No. SO Referensi</label>
                                    <input
                                        type="text"
                                        value={soNumber ?? ''}
                                        onChange={(e) => setSoNumber(e.target.value)}
                                        placeholder="Terisi otomatis dari DO..."
                                        className="w-full border border-slate-700 rounded-lg p-2 text-sm bg-slate-50"
                                    />
                                </div>
                            </div>

                            <div className="border-2 border-slate-800 rounded-lg p-4 space-y-3 bg-slate-50/50">
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div>
                                        <label className="block text-xs font-semibold text-slate-700 mb-1">Customer's Name</label>
                                        <select
                                            value={customerId ?? ''}
                                            onChange={(e) => {
                                                const nextCustId = e.target.value;
                                                setCustomerId(nextCustId);
                                                setCustomerApproval(getCustomerNameById(nextCustId));
                                            }}
                                            className="w-full border border-slate-700 rounded-lg p-2 text-sm bg-white"
                                            required
                                        >
                                            <option value="">-- Pilih Customer --</option>
                                            {customersList.map((cust) => (
                                                <option key={cust.id} value={String(cust.id)}>
                                                    {cust.customer_name} ({cust.customer_code || 'CUST'})
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="block text-xs font-semibold text-slate-700 mb-1">No. PO</label>
                                        <input
                                            type="text"
                                            value={refPo ?? ''}
                                            onChange={(e) => setRefPo(e.target.value)}
                                            placeholder="Contoh: 990618565"
                                            className="w-full border border-slate-700 rounded-lg p-2 text-sm font-semibold"
                                        />
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div>
                                        <label className="block text-xs font-semibold text-slate-700 mb-1">QQ</label>
                                        <input
                                            type="text"
                                            placeholder="QQ (Opsional)"
                                            value={qq ?? ''}
                                            onChange={(e) => setQq(e.target.value)}
                                            className="w-full border border-slate-700 rounded-lg p-2 text-sm"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-xs font-semibold text-slate-700 mb-1">Serial No.</label>
                                        <input
                                            type="text"
                                            placeholder="Contoh: 67054"
                                            value={serialNo ?? ''}
                                            onChange={(e) => setSerialNo(e.target.value)}
                                            className="w-full border border-slate-700 rounded-lg p-2 text-sm"
                                        />
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                    <div>
                                        <label className="block text-xs font-semibold text-slate-700 mb-1">Unit Model</label>
                                        <input
                                            type="text"
                                            placeholder="Contoh: PC 200, PC 300, D65P-12"
                                            value={unitModel ?? ''}
                                            onChange={(e) => setUnitModel(e.target.value)}
                                            className="w-full border border-slate-700 rounded-lg p-2 text-sm font-semibold"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-xs font-semibold text-slate-700 mb-1">Installation Date (Tahun)</label>
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            maxLength={4}
                                            placeholder="Contoh: 2026"
                                            value={installationDate ?? ''}
                                            onChange={(e) => setInstallationDate(normalizeYearInput(e.target.value))}
                                            className="w-full border border-slate-700 rounded-lg p-2 text-sm"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-xs font-semibold text-slate-700 mb-1">Commissioning Date (Tahun)</label>
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            maxLength={4}
                                            placeholder="Contoh: 2026"
                                            value={commissioningDate ?? ''}
                                            onChange={(e) => setCommissioningDate(normalizeYearInput(e.target.value))}
                                            className="w-full border border-slate-700 rounded-lg p-2 text-sm"
                                            required
                                        />
                                    </div>
                                </div>
                            </div>

                            <div className="border-2 border-slate-800 rounded-lg px-3 py-2.5 bg-slate-50 flex flex-col items-center gap-2 text-xs">
                                <div className="text-center space-y-1 text-slate-800">
                                    <div className="font-bold">Inspection Note :</div>
                                    <div className="flex flex-wrap items-center justify-center gap-5 font-medium">
                                        <span><strong>V</strong> ....... Good,</span>
                                        <span><strong>X</strong> ....... Bad;</span>
                                        <span><strong>⊗</strong> ....... Correction Made</span>
                                    </div>
                                </div>
                                <div className="flex flex-wrap justify-center gap-1.5 pt-2 border-t border-slate-300 w-full">
                                    <button
                                        type="button"
                                        onClick={handleResetTemplateItems}
                                        className="inline-flex items-center gap-1 text-xs bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-400 px-2.5 py-1 rounded cursor-pointer font-medium"
                                    >
                                        <RotateCcw className="w-3 h-3" />
                                        <span>Reset Template A–D</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => handleAddItem(true)}
                                        className="text-xs bg-slate-200 hover:bg-slate-300 text-slate-800 px-2.5 py-1 rounded cursor-pointer font-medium"
                                    >
                                        + Grup (A/B/C)
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => handleAddItem(false)}
                                        className="text-xs bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1 rounded cursor-pointer font-medium"
                                    >
                                        + Baris Item
                                    </button>
                                </div>
                            </div>

                            <div className="border-2 border-slate-800 rounded-lg overflow-hidden">
                                <div className="overflow-x-auto">
                                    <table className="w-full border-collapse text-xs">
                                        <thead>
                                            <tr className="bg-slate-200 text-slate-900 font-bold text-center border-b border-slate-800">
                                                <th className="border-r border-slate-800 p-2 w-16">No.</th>
                                                <th className="border-r border-slate-800 p-2 text-left">Inspection Item</th>
                                                <th className="border-r border-slate-800 p-2 w-24">Tipe</th>
                                                <th className="border-r border-slate-800 p-2 w-32">Phisycal Appearance</th>
                                                <th className="border-r border-slate-800 p-2 w-32">Function</th>
                                                <th className="border-r border-slate-800 p-2 w-44 text-left">Remaks</th>
                                                <th className="p-2 w-10"></th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-800">
                                            {items.map((item, idx) => {
                                                const group = isGroupHeaderItem(item);
                                                return (
                                                    <tr key={idx} className={group ? 'bg-slate-100 font-bold' : 'bg-white'}>
                                                        <td className="border-r border-slate-800 p-1.5 text-center">
                                                            <input
                                                                type="text"
                                                                placeholder={group ? 'A' : '1'}
                                                                value={item.no ?? ''}
                                                                onChange={(e) => handleItemChange(idx, 'no', e.target.value)}
                                                                className={`w-full border border-slate-600 rounded p-1 text-xs text-center ${group ? 'font-bold uppercase' : ''}`}
                                                            />
                                                        </td>
                                                        <td className="border-r border-slate-800 p-1.5">
                                                            <input
                                                                type="text"
                                                                placeholder={group ? 'NAMA GRUP (CTH: RELATED TREEWAY)' : 'Nama item inspeksi...'}
                                                                value={item.check_item ?? ''}
                                                                onChange={(e) => handleItemChange(idx, 'check_item', e.target.value)}
                                                                className={`w-full border border-slate-600 rounded p-1 text-xs ${group ? 'font-bold uppercase' : ''}`}
                                                            />
                                                        </td>
                                                        <td className="border-r border-slate-800 p-1.5 text-center">
                                                            <label className="inline-flex items-center gap-1 text-[11px] cursor-pointer select-none">
                                                                <input
                                                                    type="checkbox"
                                                                    checked={group}
                                                                    onChange={(e) => handleItemChange(idx, 'isGroup', e.target.checked)}
                                                                />
                                                                <span>Grup</span>
                                                            </label>
                                                        </td>
                                                        <td className="border-r border-slate-800 p-1.5 text-center">
                                                            {group ? (
                                                                <span className="text-slate-400">-</span>
                                                            ) : (
                                                                <select
                                                                    value={item.physical ?? ''}
                                                                    onChange={(e) => handleItemChange(idx, 'physical', e.target.value)}
                                                                    className="w-full border border-slate-600 rounded p-1 text-xs bg-white font-semibold"
                                                                >
                                                                    <option value="">Kosong</option>
                                                                    <option value="Good">V (Good)</option>
                                                                    <option value="Bad">X (Bad)</option>
                                                                    <option value="Fixed">⊗ (Correction)</option>
                                                                </select>
                                                            )}
                                                        </td>
                                                        <td className="border-r border-slate-800 p-1.5 text-center">
                                                            {group ? (
                                                                <span className="text-slate-400">-</span>
                                                            ) : (
                                                                <select
                                                                    value={item.function ?? ''}
                                                                    onChange={(e) => handleItemChange(idx, 'function', e.target.value)}
                                                                    className="w-full border border-slate-600 rounded p-1 text-xs bg-white font-semibold"
                                                                >
                                                                    <option value="">Kosong</option>
                                                                    <option value="Good">V (Good)</option>
                                                                    <option value="Bad">X (Bad)</option>
                                                                    <option value="Fixed">⊗ (Correction)</option>
                                                                </select>
                                                            )}
                                                        </td>
                                                        <td className="border-r border-slate-800 p-1.5">
                                                            {group ? (
                                                                <span className="text-slate-400">-</span>
                                                            ) : (
                                                                <input
                                                                    type="text"
                                                                    placeholder="Remaks..."
                                                                    value={item.remarks ?? ''}
                                                                    onChange={(e) => handleItemChange(idx, 'remarks', e.target.value)}
                                                                    className="w-full border border-slate-600 rounded p-1 text-xs"
                                                                />
                                                            )}
                                                        </td>
                                                        <td className="p-1.5 text-center">
                                                            <button
                                                                type="button"
                                                                onClick={() => handleRemoveItem(idx)}
                                                                className="text-rose-500 hover:bg-rose-500/10 px-1.5 py-0.5 rounded text-xs font-bold cursor-pointer"
                                                                title="Hapus baris"
                                                            >
                                                                ✕
                                                            </button>
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>

                                <div className="border-t-2 border-slate-800 p-3 bg-slate-50/40">
                                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                                        Customer Comment &amp; Remaks :
                                    </label>
                                    <textarea
                                        value={notes ?? ''}
                                        onChange={(e) => setNotes(e.target.value)}
                                        className="w-full border border-slate-700 rounded-lg p-2 text-sm bg-white"
                                        rows="2"
                                        placeholder="Catatan atau komentar customer..."
                                    ></textarea>
                                </div>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                                <div>
                                    <label className="block text-xs font-semibold text-slate-700 mb-1">Inspector</label>
                                    <input
                                        type="text"
                                        value={DEFAULT_INSPECTOR_NAME}
                                        readOnly
                                        className="w-full border border-slate-700 rounded-lg p-2 text-sm bg-slate-100 text-slate-700 font-medium cursor-not-allowed"
                                    />
                                </div>
                                <div>
                                    <label className="block text-xs font-semibold text-slate-700 mb-1">Customer Approval</label>
                                    <input
                                        type="text"
                                        placeholder="Otomatis mengikuti Customer's Name"
                                        value={syncedCustomerApproval}
                                        readOnly
                                        className="w-full border border-slate-700 rounded-lg p-2 text-sm bg-slate-100 text-slate-700 font-medium cursor-not-allowed"
                                    />
                                </div>
                            </div>

                            <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                                <button
                                    type="button"
                                    onClick={() => setShowModal(false)}
                                    className="px-4 py-2 bg-slate-200 text-slate-700 text-sm rounded-lg hover:bg-slate-300 cursor-pointer"
                                >
                                    Batal
                                </button>
                                <button
                                    type="submit"
                                    disabled={saving}
                                    className="px-4 py-2 bg-emerald-600 text-white text-sm rounded-lg hover:bg-emerald-700 disabled:opacity-60 cursor-pointer font-medium"
                                >
                                    {saving ? 'Menyimpan...' : editingId ? 'Simpan Perubahan' : 'Simpan Komisioning'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
}