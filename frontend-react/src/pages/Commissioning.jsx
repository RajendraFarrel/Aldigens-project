import React, { useState, useEffect, useCallback, useMemo } from 'react';
import * as XLSX from 'xlsx';
import {
    ClipboardCheck, CheckCircle2, Search, X, Plus, PlusCircle, Save,
    Calendar, List, History, ChevronRight, FileText, FileSpreadsheet, Printer, Edit3,
    Trash2, RotateCcw, RefreshCw,
} from 'lucide-react';
import api from '../services/api';
import { swalError, swalSuccess, swalToast } from '../utils/swal';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';

const COMM_STORAGE_KEY = 'aldigens_commissionings';
const DO_STORAGE_KEY = 'aldigens_delivery_orders';
const CUSTOMER_STORAGE_KEY = 'aldigens_customers';

const DEFAULT_INSPECTOR_NAME = 'PT ALDIGENS PUTERA PERSADA';

const MONTHS_ID = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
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

const renumberChecklistGroups = (list = []) => {
    let groupIndex = 0;
    let itemNumber = 0;

    return list.map((it) => {
        if (isGroupHeaderItem(it)) {
            itemNumber = 0;
            const letter = groupIndex < 26 ? String.fromCharCode(65 + groupIndex) : 'Z';
            groupIndex += 1;
            return { ...it, no: letter, isGroup: true };
        }
        itemNumber += 1;
        return { ...it, no: String(itemNumber), isGroup: false };
    });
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

const extractDoChecklistItems = (selectedDo) => {
    const rawItems = Array.isArray(selectedDo?.items) ? selectedDo.items : [];
    const validItems = rawItems.filter(
        (it) => String(it?.description || it?.name || it?.part_number || '').trim() !== ''
    );
    if (validItems.length === 0) return [];

    return [
        {
            no: 'A',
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
            ...(it?.fromDo ? { fromDo: true } : {}),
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
- { box-sizing: border-box; }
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

function exportCommissioningExcelFile({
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
        { wch: 18 },
        { wch: 14 },
        { wch: 14 },
        { wch: 18 },
    ];
    XLSX.utils.book_append_sheet(wb, wsRecap, recapSheetName);

    const detailRows = monthRecords
        .flatMap((rec) =>
            (rec.items || []).map((cItem) => ({
                'Periode Bulan': rec.label,
                Tanggal: extractCleanDate(cItem) || '-',
                'No. Dokumen': cItem.commissioning_code || cItem.comm_number || cItem.report_no || '-',
                Customer: cItem.customer?.customer_name || cItem.customer_approval || '-',
                'No. DO': cItem.do_number || '-',
                'No. PO': cItem.ref_po || '-',
                'No. SO': cItem.so_number || '-',
                'Unit Model': cItem.unit_model || cItem.unit || cItem.model || cItem.unit_name || '-',
                'Serial No.': cItem.serial_no || cItem.serial_number || cItem.sn || '-',
                Inspector: cItem.technician_name || DEFAULT_INSPECTOR_NAME,
                Status: cItem.status || 'COMPLETED',
                Catatan: cItem.notes || '-',
            }))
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
            { wch: 24 },
            { wch: 28 },
            { wch: 14 },
            { wch: 16 },
            { wch: 16 },
            { wch: 18 },
            { wch: 16 },
            { wch: 26 },
            { wch: 14 },
            { wch: 30 },
        ]
        : [{ wch: 48 }];
    XLSX.utils.book_append_sheet(wb, wsDetail, detailSheetName);

    const customerMap = new Map();
    monthRecords.forEach((rec) => {
        (rec.items || []).forEach((cItem) => {
            const name = String(cItem.customer?.customer_name || cItem.customer_approval || 'Tanpa Nama Customer').trim();
            const key = name.toLowerCase();
            const prev = customerMap.get(key) || {
                customerName: name,
                totalDocs: 0,
                completedCount: 0,
                approvedCount: 0,
                pendingCount: 0,
                lastDate: '',
            };
            const st = cItem.status || 'COMPLETED';
            const docDate = extractCleanDate(cItem);
            prev.totalDocs += 1;
            if (st === 'APPROVED') prev.approvedCount += 1;
            else if (st === 'COMPLETED') prev.completedCount += 1;
            else prev.pendingCount += 1;
            if (docDate >= prev.lastDate) prev.lastDate = docDate;
            customerMap.set(key, prev);
        });
    });

    const customerRows = Array.from(customerMap.values())
        .sort((a, b) => b.totalDocs - a.totalDocs)
        .map((c, idx) => ({
            No: idx + 1,
            Customer: c.customerName,
            'Total Komisioning': c.totalDocs,
            Completed: c.completedCount,
            Approved: c.approvedCount,
            'Pending / Lainnya': c.pendingCount,
            'Tanggal Terakhir': c.lastDate || '-',
        }));

    const wsCustomer = XLSX.utils.json_to_sheet(
        customerRows.length > 0 ? customerRows : [{ Info: emptyText }]
    );
    wsCustomer['!cols'] = customerRows.length > 0
        ? [
            { wch: 6 },
            { wch: 30 },
            { wch: 18 },
            { wch: 14 },
            { wch: 14 },
            { wch: 18 },
            { wch: 16 },
        ]
        : [{ wch: 48 }];
    XLSX.utils.book_append_sheet(wb, wsCustomer, customerSheetName);

    XLSX.writeFile(wb, fileName);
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
    const [exporting, setExporting] = useState(false);
    const [showModal, setShowModal] = useState(false);
    const [editingId, setEditingId] = useState(null);

    const [searchTerm, setSearchTerm] = useState('');
    const [activeTab, setActiveTab] = useState('list');
    const [monthFilter, setMonthFilter] = useState('ALL');
    const [selectedHistoryYear, setSelectedHistoryYear] = useState(currentYear);
    const [expandedHistoryMonthKey, setExpandedHistoryMonthKey] = useState(null);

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

    const statusSummary = useMemo(() => {
        let completed = 0;
        let approved = 0;
        let pending = 0;
        commissionings.forEach((c) => {
            const st = c.status || 'COMPLETED';
            if (st === 'APPROVED') approved += 1;
            else if (st === 'COMPLETED') completed += 1;
            else pending += 1;
        });
        return { completed, approved, pending };
    }, [commissionings]);

    const availableMonthOptions = useMemo(() => {
        const set = new Set();
        commissionings.forEach((item) => {
            const ym = extractYearMonth(extractCleanDate(item));
            if (ym) set.add(ym.key);
        });
        return Array.from(set).sort((a, b) => b.localeCompare(a));
    }, [commissionings]);

    const filteredCommissionings = useMemo(() => {
        const q = searchTerm.trim().toLowerCase();
        return commissionings.filter((item) => {
            if (monthFilter !== 'ALL') {
                const ym = extractYearMonth(extractCleanDate(item));
                if (ym?.key !== monthFilter) return false;
            }
            if (!q) return true;
            return (
                String(item.commissioning_code || item.comm_number || item.report_no || '').toLowerCase().includes(q) ||
                String(item.customer?.customer_name || item.customer_approval || '').toLowerCase().includes(q) ||
                String(item.do_number || '').toLowerCase().includes(q) ||
                String(item.ref_po || '').toLowerCase().includes(q) ||
                String(item.so_number || '').toLowerCase().includes(q) ||
                String(item.unit_model || item.unit || item.model || item.unit_name || '').toLowerCase().includes(q) ||
                String(item.serial_no || item.serial_number || item.sn || '').toLowerCase().includes(q) ||
                String(item.technician_name || '').toLowerCase().includes(q)
            );
        });
    }, [commissionings, monthFilter, searchTerm]);

    const pagination = usePagination(filteredCommissionings, 10);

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

    const handleExportYearlyExcel = () => {
        if (exporting) return;
        setExporting(true);
        try {
            const recapRows = monthlyHistoryRecords.map((rec) => ({
                'Periode Bulan': rec.label,
                'Status Periode': rec.isPastMonth ? 'Arsip Bulan Lalu' : 'Bulan Berjalan',
                'Total Komisioning': rec.totalDocs,
                Completed: rec.completedCount,
                Approved: rec.approvedCount,
                'Pending / Lainnya': rec.pendingCount,
            }));

            recapRows.push({
                'Periode Bulan': `TOTAL ${selectedHistoryYear}`,
                'Status Periode': '-',
                'Total Komisioning': monthlyHistoryRecords.reduce((s, r) => s + r.totalDocs, 0),
                Completed: monthlyHistoryRecords.reduce((s, r) => s + r.completedCount, 0),
                Approved: monthlyHistoryRecords.reduce((s, r) => s + r.approvedCount, 0),
                'Pending / Lainnya': monthlyHistoryRecords.reduce((s, r) => s + r.pendingCount, 0),
            });

            exportCommissioningExcelFile({
                fileName: `Rekap_Komisioning_${selectedHistoryYear}.xlsx`,
                recapSheetName: `Rekap ${selectedHistoryYear}`,
                detailSheetName: `Rincian Komisioning ${selectedHistoryYear}`,
                customerSheetName: `Per Customer ${selectedHistoryYear}`,
                recapRows,
                monthRecords: monthlyHistoryRecords,
                emptyText: `Belum ada data komisioning di tahun ${selectedHistoryYear}.`,
            });

            swalSuccess('Berhasil', `Rekap Excel tahun ${selectedHistoryYear} berhasil diunduh!`);
        } catch (err) {
            console.error('Gagal export Excel Komisioning:', err);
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
                'Total Komisioning': rec.totalDocs,
                Completed: rec.completedCount,
                Approved: rec.approvedCount,
                'Pending / Lainnya': rec.pendingCount,
            }];

            const safeLabel = String(rec.label).replace(/\s+/g, '_');
            exportCommissioningExcelFile({
                fileName: `Komisioning_${safeLabel}.xlsx`,
                recapSheetName: 'Rekap',
                detailSheetName: 'Rincian Komisioning',
                customerSheetName: 'Per Customer',
                recapRows,
                monthRecords: [rec],
                emptyText: `Belum ada data komisioning pada bulan ${rec.label}.`,
            });

            swalSuccess('Berhasil', `Excel ${rec.label} berhasil diunduh!`);
        } catch (err) {
            console.error('Gagal export Excel bulanan Komisioning:', err);
            swalError('Gagal Export Excel', err.message || 'Terjadi kesalahan saat membuat file Excel.');
        } finally {
            setExporting(false);
        }
    };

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
                let localComms = [];
                try {
                    const parsed = JSON.parse(localStorage.getItem(COMM_STORAGE_KEY) || '[]');
                    localComms = Array.isArray(parsed) ? parsed : [];
                } catch {
                    localComms = [];
                }
                const localMap = new Map(
                    localComms.map((c) => [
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
                try {
                    localStorage.setItem(COMM_STORAGE_KEY, JSON.stringify(mergedComms));
                } catch {
                    // abaikan jika kuota storage penuh
                }
            }

            if (custRes.status === 'fulfilled') {
                const rawCust = custRes.value?.data?.data || custRes.value?.data?.customers || custRes.value?.data || [];
                const custArray = Array.isArray(rawCust) ? rawCust : [];
                setCustomersList(custArray);
                if (custArray.length > 0) {
                    try {
                        localStorage.setItem(CUSTOMER_STORAGE_KEY, JSON.stringify(custArray));
                    } catch {
                        // abaikan jika kuota storage penuh
                    }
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
            setItems((prev) => renumberChecklistGroups(prev.filter((it) => !it.fromDo)));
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

            setItems((prev) => {
                const baseItems = prev.filter((it) => !it.fromDo);
                const doChecklistRows = extractDoChecklistItems(selected);
                return renumberChecklistGroups([...doChecklistRows, ...baseItems]);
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
        const doRows = items.filter((it) => it.fromDo);
        setItems(renumberChecklistGroups([...doRows, ...DEFAULT_ITEMS.map((item) => ({ ...item }))]));
    };

    const handleRemoveItem = (index) => {
        setItems(renumberChecklistGroups(items.filter((_, i) => i !== index)));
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
        setReportNo(
            `${String(commissionings.length + 1).padStart(3, '0')}/${String(currentMonth).padStart(2, '0')}/${String(currentYear).slice(-2)}/UT/APP`
        );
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
            try {
                localStorage.setItem(COMM_STORAGE_KEY, JSON.stringify(updatedList));
            } catch {
                // abaikan jika kuota storage penuh
            }

            if (!editingId && doNumber) {
                try {
                    const savedDOs = JSON.parse(localStorage.getItem(DO_STORAGE_KEY) || '[]');
                    if (Array.isArray(savedDOs)) {
                        const updatedDOs = savedDOs.map((doItem) =>
                            doItem.do_number === doNumber ? { ...doItem, status: 'Delivered' } : doItem
                        );
                        localStorage.setItem(DO_STORAGE_KEY, JSON.stringify(updatedDOs));
                    }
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
        if (status === 'APPROVED') {
            return 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-500/30';
        }
        if (status === 'COMPLETED' || !status) {
            return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30';
        }
        return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30';
    };

    return (
        <div className="p-6 bg-white dark:bg-slate-800 rounded-lg shadow space-y-5">
            {/* KPI Summary Cards & Search Bar */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-between">
                    <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            Total Dokumen Komisioning
                        </span>
                        <ClipboardCheck className="h-5 w-5 text-blue-500 dark:text-blue-400" />
                    </div>
                    <div className="mt-2">
                        <p className="text-2xl font-bold text-blue-600 dark:text-blue-400">
                            {commissionings.length} Dokumen
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                            {monthFilter === 'ALL'
                                ? 'Laporan pengujian & instalasi unit'
                                : `Filter: ${formatMonthLabel(monthFilter)}`}
                        </p>
                    </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-between">
                    <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            Status Penyelesaian
                        </span>
                        <CheckCircle2 className="h-5 w-5 text-emerald-500 dark:text-emerald-400" />
                    </div>
                    <div className="mt-2">
                        <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                            {statusSummary.completed} Completed
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                            {statusSummary.approved} approved • {statusSummary.pending} lainnya
                        </p>
                    </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-center">
                    <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                        Cari Dokumen / Customer / DO / PO
                    </label>
                    <div className="relative">
                        <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                            type="text"
                            placeholder="No. Dokumen, Customer, DO, PO, Unit..."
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
                        <span>Daftar Komisioning</span>
                        <span className="ml-1 px-2 py-0.5 text-xs rounded-full bg-black/20">
                            {filteredCommissionings.length}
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
                        onClick={() => fetchData(false)}
                        className="p-2 rounded-lg bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
                        title="Refresh data dari server"
                    >
                        <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                    </button>

                    <button
                        type="button"
                        onClick={handleOpenCreate}
                        className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-medium flex items-center space-x-2 transition cursor-pointer"
                    >
                        <PlusCircle className="h-4 w-4" />
                        <span>Buat Komisioning Baru</span>
                    </button>
                </div>
            </div>

            {activeTab === 'list' ? (
                /* ---------- TAB 1: DAFTAR KOMISIONING ---------- */
                <div>
                    <div className="flex justify-between items-center mb-3">
                        <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                            {monthFilter === 'ALL'
                                ? 'Semua Data Komisioning'
                                : `Komisioning Bulan ${formatMonthLabel(monthFilter)}`}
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
                                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">No. Dokumen</th>
                                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Customer</th>
                                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">No. DO / No. PO</th>
                                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Unit Model / S/N</th>
                                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Tanggal</th>
                                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Inspector</th>
                                    <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Status</th>
                                    <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Aksi</th>
                                </tr>
                            </thead>
                            <tbody className="bg-white dark:bg-slate-800 divide-y divide-gray-200 dark:divide-slate-700">
                                {loading && commissionings.length === 0 ? (
                                    <tr>
                                        <td colSpan="8" className="px-6 py-8 text-center text-sm text-slate-400">
                                            <RefreshCw className="h-4 w-4 animate-spin inline mr-2" /> Memuat data komisioning...
                                        </td>
                                    </tr>
                                ) : filteredCommissionings.length === 0 ? (
                                    <tr>
                                        <td colSpan="8" className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                                            <div className="flex flex-col items-center justify-center space-y-2">
                                                <ClipboardCheck className="w-10 h-10 text-slate-400 dark:text-slate-500" />
                                                <p className="font-medium">
                                                    {searchTerm
                                                        ? `Tidak ada data komisioning yang cocok dengan "${searchTerm}".`
                                                        : 'Belum ada data komisioning.'}
                                                </p>
                                            </div>
                                        </td>
                                    </tr>
                                ) : (
                                    pagination.paginatedItems.map((comm) => (
                                        <tr
                                            key={comm.id || comm.commissioning_code}
                                            className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition"
                                        >
                                            <td className="px-4 py-3.5 whitespace-nowrap text-sm font-mono font-bold text-blue-600 dark:text-blue-400">
                                                {comm.commissioning_code || comm.comm_number}
                                            </td>
                                            <td className="px-4 py-3.5 text-sm font-semibold text-slate-900 dark:text-white">
                                                {comm.customer?.customer_name || '-'}
                                            </td>
                                            <td className="px-4 py-3.5 whitespace-nowrap text-xs">
                                                <div className="text-slate-700 dark:text-slate-200 font-medium">
                                                    DO: {comm.do_number || '-'}
                                                </div>
                                                <div className="font-mono text-amber-600 dark:text-amber-400 mt-0.5">
                                                    PO: {comm.ref_po || '-'}
                                                </div>
                                            </td>
                                            <td className="px-4 py-3.5 whitespace-nowrap text-xs">
                                                <div className="text-sm font-medium text-slate-800 dark:text-slate-100">
                                                    {comm.unit_model || comm.unit || comm.model || comm.unit_name || '-'}
                                                </div>
                                                <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                                                    S/N: {comm.serial_no || comm.serial_number || comm.sn || '-'}
                                                </div>
                                            </td>
                                            <td className="px-4 py-3.5 whitespace-nowrap text-sm text-slate-500 dark:text-slate-300">
                                                {extractCleanDate(comm) || '-'}
                                            </td>
                                            <td className="px-4 py-3.5 text-xs text-slate-600 dark:text-slate-300">
                                                {comm.technician_name || DEFAULT_INSPECTOR_NAME}
                                            </td>
                                            <td className="px-4 py-3.5 whitespace-nowrap text-center">
                                                <span className={`inline-flex items-center whitespace-nowrap px-2.5 py-1 text-xs font-semibold rounded-full ${statusBadgeClass(comm.status)}`}>
                                                    {comm.status || 'COMPLETED'}
                                                </span>
                                            </td>
                                            <td className="px-4 py-3.5 whitespace-nowrap text-center text-xs font-medium">
                                                <div className="inline-flex items-center gap-1.5">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleOpenEdit(comm)}
                                                        title="Edit Komisioning"
                                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-blue-600 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/15 hover:bg-blue-100 dark:hover:bg-blue-500/30 border border-blue-200 dark:border-blue-500/30 transition cursor-pointer"
                                                    >
                                                        <Edit3 className="w-3.5 h-3.5" /> Edit
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handlePrint(comm)}
                                                        title="Cetak Installation Report"
                                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 transition cursor-pointer"
                                                    >
                                                        <Printer className="w-3.5 h-3.5" /> Cetak
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    ))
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
                                Catatan History Komisioning Per Bulan
                            </h2>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                                Rekap laporan komisioning otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk membuka rinciannya.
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
                                    <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Total Komisioning</th>
                                    <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Completed</th>
                                    <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Approved</th>
                                    <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Pending / Lainnya</th>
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
                                                    {rec.totalDocs} Dokumen
                                                </td>
                                                <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                                                    {rec.completedCount}
                                                </td>
                                                <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-semibold text-blue-600 dark:text-blue-400">
                                                    {rec.approvedCount}
                                                </td>
                                                <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm font-semibold text-amber-600 dark:text-amber-400">
                                                    {rec.pendingCount}
                                                </td>
                                                <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm">
                                                    <div className="inline-flex items-center gap-2">
                                                        <button
                                                            type="button"
                                                            disabled={rec.totalDocs === 0 || exporting}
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
                                                    <td colSpan={6} className="p-4 bg-slate-50 dark:bg-slate-950/80 border-t border-indigo-500/30">
                                                        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
                                                            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
                                                                <div>
                                                                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                                                                        Rincian Komisioning — {rec.label}
                                                                    </h3>
                                                                    <p className="text-xs text-slate-500 dark:text-slate-400">
                                                                        Total {rec.totalDocs} laporan komisioning • Completed: {rec.completedCount} • Approved: {rec.approvedCount}
                                                                    </p>
                                                                </div>
                                                                <div className="flex items-center gap-2">
                                                                    <button
                                                                        type="button"
                                                                        disabled={rec.totalDocs === 0 || exporting}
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
                                                                    Tidak ada catatan komisioning pada bulan {rec.label}.
                                                                </p>
                                                            ) : (
                                                                <div className="overflow-x-auto">
                                                                    <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                                                                        <thead>
                                                                            <tr className="text-left text-xs uppercase text-slate-500 dark:text-slate-400">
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
                                                                        <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                                                            {rec.items.map((cItem, i) => (
                                                                                <tr
                                                                                    key={cItem.id || cItem.commissioning_code || i}
                                                                                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                                                                                >
                                                                                    <td className="py-2 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                                                                        {extractCleanDate(cItem) || '-'}
                                                                                    </td>
                                                                                    <td className="py-2 px-3 font-mono font-bold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                                                                                        {cItem.commissioning_code || cItem.comm_number}
                                                                                    </td>
                                                                                    <td className="py-2 px-3 text-slate-800 dark:text-white font-medium">
                                                                                        {cItem.customer?.customer_name || '-'}
                                                                                    </td>
                                                                                    <td className="py-2 px-3 text-xs whitespace-nowrap">
                                                                                        <div className="text-slate-700 dark:text-slate-200">
                                                                                            DO: {cItem.do_number || '-'}
                                                                                        </div>
                                                                                        <div className="font-mono text-amber-600 dark:text-amber-400">
                                                                                            PO: {cItem.ref_po || '-'}
                                                                                        </div>
                                                                                    </td>
                                                                                    <td className="py-2 px-3 text-xs whitespace-nowrap">
                                                                                        <div className="text-slate-800 dark:text-slate-100 font-medium">
                                                                                            {cItem.unit_model || cItem.unit || cItem.model || cItem.unit_name || '-'}
                                                                                        </div>
                                                                                        <div className="text-slate-500 dark:text-slate-400">
                                                                                            S/N: {cItem.serial_no || cItem.serial_number || cItem.sn || '-'}
                                                                                        </div>
                                                                                    </td>
                                                                                    <td className="py-2 px-3 text-xs text-slate-600 dark:text-slate-300">
                                                                                        {cItem.technician_name || DEFAULT_INSPECTOR_NAME}
                                                                                    </td>
                                                                                    <td className="py-2 px-3 text-center whitespace-nowrap">
                                                                                        <span className={`inline-flex items-center whitespace-nowrap px-2 py-0.5 rounded-full text-xs font-semibold ${statusBadgeClass(cItem.status)}`}>
                                                                                            {cItem.status || 'COMPLETED'}
                                                                                        </span>
                                                                                    </td>
                                                                                    <td className="py-2 px-3 text-center whitespace-nowrap space-x-2">
                                                                                        <button
                                                                                            type="button"
                                                                                            onClick={() => handleOpenEdit(cItem)}
                                                                                            className="text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                                                                        >
                                                                                            <Edit3 className="h-3.5 w-3.5" /> Edit
                                                                                        </button>
                                                                                        <button
                                                                                            type="button"
                                                                                            onClick={() => handlePrint(cItem)}
                                                                                            className="text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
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
                <div className="fixed inset-0 bg-black/60 backdrop-blur-[1px] flex items-center justify-center p-4 z-50 overflow-y-auto">
                    <div className="bg-white dark:bg-slate-800 rounded-xl max-w-5xl w-full p-6 my-8 shadow-2xl max-h-[92vh] overflow-y-auto border border-slate-200 dark:border-slate-700">
                        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 pb-4 mb-5 border-b border-gray-200 dark:border-slate-700">
                            <div>
                                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                                    {editingId ? 'Edit Installation Report & Komisioning' : 'Form Installation Report & Komisioning'}
                                </h2>
                                <p className="text-xs text-slate-500 dark:text-slate-400">
                                    PT. ALDIGENS Putera Persada — Format Standar Installation Report
                                </p>
                            </div>
                            <div className="flex items-center gap-2 w-full sm:w-auto">
                                <div className="flex-1 sm:w-52">
                                    <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                                        No. Dokumen
                                    </label>
                                    <input
                                        type="text"
                                        placeholder="002/08/26/UT/APP"
                                        value={reportNo ?? ''}
                                        onChange={(e) => setReportNo(e.target.value)}
                                        className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg px-2.5 py-1.5 text-xs font-mono font-semibold text-blue-600 dark:text-blue-400 outline-none focus:border-blue-500"
                                    />
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setShowModal(false)}
                                    className="p-2 mt-4 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-700 transition cursor-pointer"
                                    title="Tutup Form"
                                >
                                    <X className="w-5 h-5" />
                                </button>
                            </div>
                        </div>

                        <form onSubmit={handleSubmit} className="space-y-5">
                            <div className="p-4 bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-500/30 rounded-xl grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                                        Tarik Data dari DO (Surat Jalan)
                                    </label>
                                    <select
                                        value={doNumber ?? ''}
                                        onChange={(e) => handleDoChange(e.target.value)}
                                        className="w-full bg-white dark:bg-slate-800 border border-blue-300 dark:border-blue-500/40 rounded-lg px-3.5 py-2 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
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
                                    <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                                        No. SO Referensi
                                    </label>
                                    <input
                                        type="text"
                                        value={soNumber ?? ''}
                                        onChange={(e) => setSoNumber(e.target.value)}
                                        placeholder="Terisi otomatis dari DO..."
                                        className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg px-3.5 py-2 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                                    />
                                </div>
                            </div>

                            <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 rounded-xl p-5 space-y-4">
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div>
                                        <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                                            Customer&apos;s Name <span className="text-rose-500">*</span>
                                        </label>
                                        <select
                                            value={customerId ?? ''}
                                            onChange={(e) => {
                                                const nextCustId = e.target.value;
                                                setCustomerId(nextCustId);
                                                setCustomerApproval(getCustomerNameById(nextCustId));
                                            }}
                                            className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg px-3.5 py-2 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500 cursor-pointer"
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
                                        <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                                            No. PO
                                        </label>
                                        <input
                                            type="text"
                                            value={refPo ?? ''}
                                            onChange={(e) => setRefPo(e.target.value)}
                                            placeholder="Contoh: 990618565"
                                            className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg px-3.5 py-2 text-sm font-mono font-semibold text-slate-900 dark:text-white outline-none focus:border-blue-500"
                                        />
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div>
                                        <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                                            QQ
                                        </label>
                                        <input
                                            type="text"
                                            placeholder="QQ (Opsional)"
                                            value={qq ?? ''}
                                            onChange={(e) => setQq(e.target.value)}
                                            className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg px-3.5 py-2 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                                            Serial No.
                                        </label>
                                        <input
                                            type="text"
                                            placeholder="Contoh: 67054"
                                            value={serialNo ?? ''}
                                            onChange={(e) => setSerialNo(e.target.value)}
                                            className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg px-3.5 py-2 text-sm font-mono text-slate-900 dark:text-white outline-none focus:border-blue-500"
                                        />
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                    <div>
                                        <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                                            Unit Model
                                        </label>
                                        <input
                                            type="text"
                                            placeholder="Contoh: PC 200, PC 300, D65P-12"
                                            value={unitModel ?? ''}
                                            onChange={(e) => setUnitModel(e.target.value)}
                                            className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg px-3.5 py-2 text-sm font-semibold text-slate-900 dark:text-white outline-none focus:border-blue-500"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                                            Installation Date (Tahun)
                                        </label>
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            maxLength={4}
                                            placeholder="Contoh: 2026"
                                            value={installationDate ?? ''}
                                            onChange={(e) => setInstallationDate(normalizeYearInput(e.target.value))}
                                            className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg px-3.5 py-2 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                                            Commissioning Date (Tahun) <span className="text-rose-500">*</span>
                                        </label>
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            maxLength={4}
                                            placeholder="Contoh: 2026"
                                            value={commissioningDate ?? ''}
                                            onChange={(e) => setCommissioningDate(normalizeYearInput(e.target.value))}
                                            className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg px-3.5 py-2 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                                            required
                                        />
                                    </div>
                                </div>
                            </div>

                            <div className="border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-3 bg-slate-50 dark:bg-slate-900/70 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
                                <div className="text-center sm:text-left space-y-0.5 text-slate-700 dark:text-slate-300">
                                    <div className="font-bold text-slate-900 dark:text-white">Inspection Note :</div>
                                    <div className="flex flex-wrap items-center justify-center sm:justify-start gap-4 font-medium">
                                        <span><strong>V</strong> ....... Good,</span>
                                        <span><strong>X</strong> ....... Bad;</span>
                                        <span><strong>⊗</strong> ....... Correction Made</span>
                                    </div>
                                </div>
                                <div className="flex flex-wrap justify-center gap-2">
                                    <button
                                        type="button"
                                        onClick={handleResetTemplateItems}
                                        className="inline-flex items-center gap-1 text-xs bg-amber-50 dark:bg-amber-500/15 hover:bg-amber-100 dark:hover:bg-amber-500/25 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-500/30 px-2.5 py-1.5 rounded-lg cursor-pointer font-semibold transition"
                                    >
                                        <RotateCcw className="w-3.5 h-3.5" />
                                        <span>Reset Template A–D</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => handleAddItem(true)}
                                        className="inline-flex items-center gap-1 text-xs bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-100 px-2.5 py-1.5 rounded-lg cursor-pointer font-semibold transition"
                                    >
                                        <Plus className="w-3.5 h-3.5" />
                                        <span>Grup (A/B/C)</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => handleAddItem(false)}
                                        className="inline-flex items-center gap-1 text-xs bg-blue-600 hover:bg-blue-700 text-white px-2.5 py-1.5 rounded-lg cursor-pointer font-semibold transition"
                                    >
                                        <Plus className="w-3.5 h-3.5" />
                                        <span>Baris Item</span>
                                    </button>
                                </div>
                            </div>

                            <div className="border border-gray-200 dark:border-slate-700 rounded-xl overflow-hidden">
                                <div className="overflow-x-auto">
                                    <table className="w-full border-collapse text-xs">
                                        <thead className="bg-gray-50 dark:bg-slate-900 text-gray-500 dark:text-slate-400 uppercase font-semibold border-b border-gray-200 dark:border-slate-700">
                                            <tr>
                                                <th className="p-2.5 w-16 text-center">No.</th>
                                                <th className="p-2.5 min-w-[200px] text-left">Inspection Item</th>
                                                <th className="p-2.5 w-20 text-center">Tipe</th>
                                                <th className="p-2.5 w-36 text-center">Phisycal Appearance</th>
                                                <th className="p-2.5 w-36 text-center">Function</th>
                                                <th className="p-2.5 min-w-[160px] text-left">Remaks</th>
                                                <th className="p-2.5 w-12 text-center">Aksi</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-gray-200 dark:divide-slate-700 bg-white dark:bg-slate-800">
                                            {items.map((item, idx) => {
                                                const group = isGroupHeaderItem(item);
                                                return (
                                                    <tr
                                                        key={idx}
                                                        className={group ? 'bg-slate-100 dark:bg-slate-900/90 font-bold' : 'hover:bg-slate-50 dark:hover:bg-slate-700/30'}
                                                    >
                                                        <td className="p-2 text-center">
                                                            <input
                                                                type="text"
                                                                placeholder={group ? 'A' : '1'}
                                                                value={item.no ?? ''}
                                                                onChange={(e) => handleItemChange(idx, 'no', e.target.value)}
                                                                className={`w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-md p-1.5 text-xs text-center text-slate-900 dark:text-white outline-none focus:border-blue-500 ${group ? 'font-bold uppercase' : ''}`}
                                                            />
                                                        </td>
                                                        <td className="p-2">
                                                            <input
                                                                type="text"
                                                                placeholder={group ? 'NAMA GRUP (CTH: RELATED TREEWAY)' : 'Nama item inspeksi...'}
                                                                value={item.check_item ?? ''}
                                                                onChange={(e) => handleItemChange(idx, 'check_item', e.target.value)}
                                                                className={`w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-md p-1.5 text-xs text-slate-900 dark:text-white outline-none focus:border-blue-500 ${group ? 'font-bold uppercase' : ''}`}
                                                            />
                                                        </td>
                                                        <td className="p-2 text-center">
                                                            <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                                                                <input
                                                                    type="checkbox"
                                                                    checked={group}
                                                                    onChange={(e) => handleItemChange(idx, 'isGroup', e.target.checked)}
                                                                    className="rounded border-slate-300 dark:border-slate-600"
                                                                />
                                                                <span>Grup</span>
                                                            </label>
                                                        </td>
                                                        <td className="p-2 text-center">
                                                            {group ? (
                                                                <span className="text-slate-400">-</span>
                                                            ) : (
                                                                <select
                                                                    value={item.physical ?? ''}
                                                                    onChange={(e) => handleItemChange(idx, 'physical', e.target.value)}
                                                                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-md p-1.5 text-xs text-slate-900 dark:text-white font-semibold outline-none focus:border-blue-500 cursor-pointer"
                                                                >
                                                                    <option value="">Kosong</option>
                                                                    <option value="Good">V (Good)</option>
                                                                    <option value="Bad">X (Bad)</option>
                                                                    <option value="Fixed">⊗ (Correction)</option>
                                                                </select>
                                                            )}
                                                        </td>
                                                        <td className="p-2 text-center">
                                                            {group ? (
                                                                <span className="text-slate-400">-</span>
                                                            ) : (
                                                                <select
                                                                    value={item.function ?? ''}
                                                                    onChange={(e) => handleItemChange(idx, 'function', e.target.value)}
                                                                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-md p-1.5 text-xs text-slate-900 dark:text-white font-semibold outline-none focus:border-blue-500 cursor-pointer"
                                                                >
                                                                    <option value="">Kosong</option>
                                                                    <option value="Good">V (Good)</option>
                                                                    <option value="Bad">X (Bad)</option>
                                                                    <option value="Fixed">⊗ (Correction)</option>
                                                                </select>
                                                            )}
                                                        </td>
                                                        <td className="p-2">
                                                            {group ? (
                                                                <span className="text-slate-400">-</span>
                                                            ) : (
                                                                <input
                                                                    type="text"
                                                                    placeholder="Remaks..."
                                                                    value={item.remarks ?? ''}
                                                                    onChange={(e) => handleItemChange(idx, 'remarks', e.target.value)}
                                                                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-md p-1.5 text-xs text-slate-900 dark:text-white outline-none focus:border-blue-500"
                                                                />
                                                            )}
                                                        </td>
                                                        <td className="p-2 text-center">
                                                            <button
                                                                type="button"
                                                                onClick={() => handleRemoveItem(idx)}
                                                                className="p-1.5 text-rose-500 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/20 rounded-md transition cursor-pointer"
                                                                title="Hapus baris"
                                                            >
                                                                <Trash2 className="h-3.5 w-3.5" />
                                                            </button>
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>

                                <div className="border-t border-gray-200 dark:border-slate-700 p-4 bg-slate-50 dark:bg-slate-900/70">
                                    <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                                        Customer Comment &amp; Remaks :
                                    </label>
                                    <textarea
                                        value={notes ?? ''}
                                        onChange={(e) => setNotes(e.target.value)}
                                        className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg p-2.5 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                                        rows="2"
                                        placeholder="Catatan atau komentar customer..."
                                    ></textarea>
                                </div>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                                        Inspector
                                    </label>
                                    <input
                                        type="text"
                                        value={DEFAULT_INSPECTOR_NAME}
                                        readOnly
                                        className="w-full bg-slate-100 dark:bg-slate-900/60 border border-slate-300 dark:border-slate-700 rounded-lg px-3.5 py-2 text-sm text-slate-700 dark:text-slate-300 font-medium cursor-not-allowed"
                                    />
                                </div>
                                <div>
                                    <label className="block text-xs font-semibold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                                        Customer Approval
                                    </label>
                                    <input
                                        type="text"
                                        placeholder="Otomatis mengikuti Customer's Name"
                                        value={syncedCustomerApproval}
                                        readOnly
                                        className="w-full bg-slate-100 dark:bg-slate-900/60 border border-slate-300 dark:border-slate-700 rounded-lg px-3.5 py-2 text-sm text-slate-700 dark:text-slate-300 font-medium cursor-not-allowed"
                                    />
                                </div>
                            </div>

                            <div className="flex justify-end gap-3 pt-4 border-t border-gray-200 dark:border-slate-700">
                                <button
                                    type="button"
                                    onClick={() => setShowModal(false)}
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
                                    <span>{saving ? 'Menyimpan...' : editingId ? 'Simpan Perubahan' : 'Simpan Komisioning'}</span>
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
}