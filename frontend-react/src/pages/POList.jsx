import React, { useEffect, useMemo, useState, useCallback } from 'react';
import api from '../services/api';
import { swalConfirm, swalSuccess, swalError, swalToast } from '../utils/swal';
import {
    PlusCircle, X, Trash2, Plus, Printer, Edit3,
    Calendar, History, List, ChevronRight, FileText, FileSpreadsheet,
    Search, Eye, CheckCircle2, Clock, RefreshCw
} from 'lucide-react';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';
import Select from 'react-select';
import * as XLSX from 'xlsx';

// ============================================================
// TEMPLATE CETAK PURCHASE ORDER (meniru layout form PO fisik)
// Logo: file 'LOGO ALDIGENS2.jpeg' harus ada di frontend-react/public
// ============================================================
const COMPANY = {
    name: 'PT. ALDIGENS PUTERA PERSADA',
    address: ['Ruko Bekasi Mas Blok C-25', 'Jl. Jend. Ahmad Yani, Margajaya', 'Bekasi Selatan - 17141'],
};

const LOGO_FILE = 'LOGO ALDIGENS2.jpeg';
const RECEIVED_PO_CACHE_KEY = 'aldigens_received_po_numbers';
const PO_CACHE_KEY = 'aldigens_purchase_orders_v2';
const RI_CACHE_KEY = 'aldigens_receive_items';
const SUPPLIERS_CACHE_KEY = 'aldigens_suppliers_cache';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_ID = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

const ONES = [
    '', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven',
    'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SCALES = ['', 'thousand', 'million', 'billion', 'trillion'];

const isValidDbId = (id) => {
    const num = Number(id);
    return Number.isInteger(num) && num > 0 && num < 2147483647;
};

const esc = (v) =>
    String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const escLines = (v) => esc(v).replace(/\r?\n/g, '<br/>');

const clean = (v) => {
    const s = String(v ?? '').trim();
    return s === '-' ? '' : s;
};

const fmtNumber = (n) => Number(n || 0).toLocaleString('id-ID', { maximumFractionDigits: 2 });

const fmtDate = (value) => {
    if (!value) return '';
    const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return String(value);
    return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
};

const getTodayLocalDate = () => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
};

const extractCleanDate = (po) => {
    const raw = String(po?.date || po?.po_date || po?.created_at || '');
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

const generateNextPoNumber = (poList = [], dateStr = '') => {
    const targetDate = String(dateStr || '').trim() || getTodayLocalDate();
    const matchDate = targetDate.match(/^(\d{4})-(\d{2})/);
    const now = new Date();
    const yy = matchDate ? matchDate[1].slice(-2) : String(now.getFullYear()).slice(-2);
    const mm = matchDate ? matchDate[2] : String(now.getMonth() + 1).padStart(2, '0');
    const prefix = `${yy}${mm}`;
    const pattern = new RegExp(`^${prefix}(\\d{4,})$`);

    let maxSeq = 0;
    (Array.isArray(poList) ? poList : []).forEach((po) => {
        const rawNo = String(po?.po_number || '').trim();
        const m = rawNo.match(pattern);
        if (!m) return;
        const seq = parseInt(m[1], 10);
        if (Number.isFinite(seq) && seq > maxSeq) {
            maxSeq = seq;
        }
    });

    return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
};

const generateNextRiNumber = (riList = [], dateStr = '') => {
    const targetDate = String(dateStr || '').trim() || getTodayLocalDate();
    const matchDate = targetDate.match(/^(\d{4})-(\d{2})/);
    const now = new Date();
    const yy = matchDate ? matchDate[1].slice(-2) : String(now.getFullYear()).slice(-2);
    const mm = matchDate ? matchDate[2] : String(now.getMonth() + 1).padStart(2, '0');
    const prefix = `RI-${yy}${mm}`;
    const pattern = new RegExp(`^RI-${yy}${mm}(\\d{4,})$`, 'i');

    let maxSeq = 0;
    (Array.isArray(riList) ? riList : []).forEach((ri) => {
        const candidates = [
            ri?.receiveNo,
            ri?.receive_no,
            ri?.receive_number,
            ri?.ri_number,
            ri?.document_number,
            ri?.number,
        ];
        candidates.forEach((rawNo) => {
            const m = String(rawNo || '').trim().match(pattern);
            if (!m) return;
            const seq = parseInt(m[1], 10);
            if (Number.isFinite(seq) && seq > maxSeq) {
                maxSeq = seq;
            }
        });
    });

    return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
};

const getPoNumericOrder = (po) => {
    const raw = String(po?.po_number || '').trim();
    return /^\d{8,}$/.test(raw) ? Number(raw) : 0;
};

const comparePoNewestFirst = (a, b) => {
    const ymA = extractYearMonth(extractCleanDate(a))?.key || '';
    const ymB = extractYearMonth(extractCleanDate(b))?.key || '';
    if (ymB !== ymA) return ymB.localeCompare(ymA);

    const numA = getPoNumericOrder(a);
    const numB = getPoNumericOrder(b);
    if (numA && numB && numB !== numA) return numB - numA;

    const dateA = extractCleanDate(a);
    const dateB = extractCleanDate(b);
    if (dateB !== dateA) return dateB.localeCompare(dateA);

    if (numB !== numA) return numB - numA;

    return Number(b?.id || 0) - Number(a?.id || 0);
};

const isYes = (v) => v === true || v === 1 || ['1', 'yes', 'true', 'y'].includes(String(v).toLowerCase());

const below1000 = (num) => {
    const words = [];
    let n = num;
    if (n >= 100) {
        words.push(`${ONES[Math.floor(n / 100)]} hundred`);
        n %= 100;
    }
    if (n >= 20) {
        words.push(TENS[Math.floor(n / 10)]);
        if (n % 10) words.push(ONES[n % 10]);
    } else if (n > 0) {
        words.push(ONES[n]);
    }
    return words.join(' ');
};

const numberToWordsEn = (value) => {
    let n = Math.floor(Math.abs(Number(value) || 0));
    if (n === 0) return 'Zero';
    const chunks = [];
    let scale = 0;
    while (n > 0) {
        const chunk = n % 1000;
        if (chunk) chunks.unshift(`${below1000(chunk)}${SCALES[scale] ? ` ${SCALES[scale]}` : ''}`);
        n = Math.floor(n / 1000);
        scale += 1;
    }
    const text = chunks.join(' ');
    return text.charAt(0).toUpperCase() + text.slice(1);
};

const getPoFinancials = (po = {}) => {
    const items = Array.isArray(po?.items) ? po.items : [];
    const subTotal = Number(
        po?.sub_total ?? items.reduce((s, i) => s + Number(i.qty || i.quantity || 0) * Number(i.unit_price || 0), 0)
    );
    const discount = Number(po?.discount ?? po?.discount_amount ?? 0);
    const taxPct = Number(po?.tax_percentage || 0);
    const taxAmount = Number(
        po?.tax_amount ??
            items.reduce((sum, it) => {
                const base = Number(it.qty || it.quantity || 0) * Number(it.unit_price || 0);
                return String(it.tax_code || '').toUpperCase() === 'T' ? sum + base * ((taxPct || 11) / 100) : sum;
            }, 0)
    );
    const freight = Number(po?.estimated_freight ?? po?.freight ?? 0);
    const grandTotal =
        po?.grand_total !== undefined && po?.grand_total !== null && Number(po.grand_total) > 0
            ? Number(po.grand_total)
            : Math.max(0, subTotal - discount + taxAmount + freight);

    return { subTotal, discount, taxPct, taxAmount, freight, grandTotal };
};

const getPoGrandTotal = (po) => getPoFinancials(po).grandTotal;

function buildPurchaseOrderHtml(po = {}, { logoUrl = '' } = {}) {
    const items = Array.isArray(po.items) ? po.items : [];

    const { subTotal, discount, taxPct, taxAmount, freight } = getPoFinancials(po);
    const total = Number(po.grand_total ?? subTotal - discount + taxAmount + freight);
    const taxLabel = taxPct ? `PPN (${taxPct}%) :` : 'PPN :';

    const hasTaxedItem = items.some((it) => String(it.tax_code || '').toUpperCase() === 'T');
    const taxable = po.vendor_taxable ?? po.is_taxable ?? (hasTaxedItem || taxAmount > 0);
    const taxableText = isYes(taxable) ? 'Yes' : 'No';

    const vendorName = po.customer_name || po.supplier_name || po.vendor_name || '';
    const vendorAddress = po.customer_address || po.supplier_address || '';
    const phone = clean(po.supplier_phone ?? po.customer_phone);
    const fax = clean(po.supplier_fax ?? po.customer_fax);
    const cp = clean(po.contact_person ?? po.supplier_contact ?? po.customer_contact);
    const shipTo = po.ship_to || po.ship_to_address || `${COMPANY.address[0]}\n${COMPANY.address[1]}, ${COMPANY.address[2]}`;

    const meta = [
        ['PO Date', fmtDate(po.date ?? po.po_date)],
        ['PO Number', po.po_number || ''],
        ['Terms', po.terms ?? po.payment_terms ?? ''],
        ['FOB', po.fob ?? po.fob_point ?? ''],
        ['Ship Via', po.ship_via ?? ''],
        ['Expected Date', fmtDate(po.expected_date ?? po.delivery_date)],
        ['Vendor is Taxable', taxableText],
        ['Rate', po.rate ?? po.exchange_rate ?? 1],
    ];

    const rows = items
        .map((it) => {
            const qty = Number(it.qty || it.quantity || 0);
            const price = Number(it.unit_price || 0);
            const disc = Number(it.discount_percent ?? it.disc_percent ?? 0);
            const amount = qty * price * (1 - disc / 100);
            return `
                <tr>
                    <td>${esc(it.part_number || '')}</td>
                    <td>${esc(it.description || '')}</td>
                    <td class="r">${fmtNumber(qty)}</td>
                    <td class="r">${fmtNumber(price)}</td>
                    <td class="r">${fmtNumber(disc)}</td>
                    <td>${esc(String(it.tax_code || '').toUpperCase())}</td>
                    <td class="r">${fmtNumber(amount)}</td>
                </tr>`;
        })
        .join('');

    const fillHeightMm = Math.max(0, 108 - items.length * 5);

    const logoBlock = logoUrl
        ? `<img class="logo" src="${esc(logoUrl)}" alt="PT. Aldigens Putera Persada" onerror="this.style.display='none'" />`
        : '';

    return `<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8" />
    <title>Purchase Order ${esc(po.po_number || '')}</title>
    <style>
        @page { size: A4 portrait; margin: 0; }
        * { box-sizing: border-box; }
        html, body {
            margin: 0;
            padding: 0;
            background: #fff;
            font-family: Tahoma, Verdana, Arial, sans-serif;
            font-size: 10px;
            color: #111;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
        }
        .page { padding: 10mm 12mm; }
        .box { border: 1px solid #444; border-radius: 6px; }
        .top { display: flex; gap: 16px; align-items: flex-start; }
        .top-left { flex: 0 0 62%; }
        .top-right { flex: 1; }
        .company { margin-left: 62px; }
        .company .name { font-weight: 700; padding: 4px 8px; border-bottom: 1px solid #444; }
        .company .addr { padding: 4px 8px; line-height: 1.4; }
        .party { display: flex; margin-top: 8px; }
        .party .lbl { flex: 0 0 62px; text-align: right; padding: 4px 8px 0 0; }
        .party .box { flex: 1; padding: 5px 8px; min-height: 44px; line-height: 1.45; }
        .party .contact { margin-top: 10px; }
        .title { text-align: right; font-size: 24px; margin: 0 0 6px; }
        .meta { display: grid; grid-template-columns: 1fr 1fr; border: 1px solid #444; border-radius: 6px; overflow: hidden; }
        .meta .cell { padding: 3px 6px 5px; min-height: 36px; }
        .meta .cell:nth-child(odd) { border-right: 1px solid #444; }
        .meta .cell:nth-child(-n+6) { border-bottom: 1px solid #444; }
        .meta .k { font-size: 9px; }
        .meta .v { text-align: center; margin-top: 5px; }
        .items { width: 100%; border-collapse: collapse; table-layout: fixed; margin-top: 10px; }
        .items th { border: 1px solid #444; padding: 3px 4px; font-weight: 400; text-align: center; }
        .items td { border-left: 1px solid #444; border-right: 1px solid #444; padding: 2px 5px; vertical-align: top; word-wrap: break-word; }
        .items tr.fill td { border-bottom: 1px solid #444; }
        .items .r { text-align: right; }
        .bottom { display: flex; gap: 14px; margin-top: 6px; align-items: flex-start; }
        .bottom-left { flex: 0 0 62%; }
        .bottom-right { flex: 1; }
        .words { padding: 6px 8px; min-height: 28px; }
        .desc { position: relative; margin-top: 8px; padding: 10px 8px 6px; min-height: 54px; line-height: 1.4; }
        .desc .cap { position: absolute; top: -7px; left: 10px; background: #fff; padding: 0 4px; }
        .sum { padding: 4px 8px; margin-bottom: 6px; }
        .sum .line { display: flex; padding: 2px 0; }
        .sum .l { flex: 1; text-align: right; padding-right: 14px; }
        .sum .l.left { text-align: left; padding-right: 0; }
        .sum .v { flex: 0 0 38%; text-align: right; }
        .sum.total { font-weight: 700; }
        .sign { display: flex; gap: 10px; margin-top: 10px; }
        .sign .col { flex: 1; }
        .sign .space { min-height: 18mm; }
        .logo { width: 58mm; height: auto; display: block; margin: 0 0 3mm 62px; filter: brightness(1.06); }
        .sign .line { border-bottom: 1px solid #444; width: 90%; margin-bottom: 3px; }
    </style>
</head>
<body>
    <div class="page">
        <div class="top">
            <div class="top-left">
                ${logoBlock}
                <div class="box company">
                    <div class="name">${esc(COMPANY.name)}</div>
                    <div class="addr">${COMPANY.address.map(esc).join('<br/>')}</div>
                </div>
                <div class="party">
                    <div class="lbl">Vendor :</div>
                    <div class="box">
                        <strong>${esc(vendorName)}</strong><br/>
                        ${escLines(vendorAddress)}
                        <div class="contact">T. ${esc(phone)} &nbsp; F. ${esc(fax)} &nbsp; CP. ${esc(cp)}</div>
                    </div>
                </div>
                <div class="party">
                    <div class="lbl">Ship To :</div>
                    <div class="box">${escLines(shipTo)}</div>
                </div>
            </div>
            <div class="top-right">
                <div class="title">Purchase Order</div>
                <div class="meta">
                    ${meta.map(([k, v]) => `<div class="cell"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div></div>`).join('')}
                </div>
            </div>
        </div>

        <table class="items">
            <colgroup>
                <col style="width:18%" /><col style="width:33%" /><col style="width:9%" />
                <col style="width:13%" /><col style="width:6%" /><col style="width:4%" /><col style="width:17%" />
            </colgroup>
            <thead>
                <tr><th>Item</th><th>Description</th><th>Qty</th><th>Unit Price</th><th>Disc %</th><th>Tax</th><th>Amount</th></tr>
            </thead>
            <tbody>
                ${rows}
                <tr class="fill"><td style="height:${fillHeightMm}mm"></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
            </tbody>
        </table>

        <div class="bottom">
            <div class="bottom-left">
                <div class="box words">${esc(numberToWordsEn(total))}</div>
                <div class="box desc">
                    <span class="cap">Description</span>
                    ${escLines(po.subject ?? po.notes ?? po.description ?? '')}
                </div>
                <div class="sign">
                    <div class="col">
                        <div>Prepared By</div>
                        <div class="space"></div>
                        <div class="line"></div>
                        <div>Date:</div>
                    </div>
                    <div class="col">
                        <div>Approved By</div>
                        <div class="space"></div>
                        <div class="line"></div>
                        <div>Date:</div>
                    </div>
                </div>
            </div>
            <div class="bottom-right">
                <div class="box sum">
                    <div class="line"><span class="l">Sub Total :</span><span class="v">${fmtNumber(subTotal)}</span></div>
                    <div class="line"><span class="l">Discount :</span><span class="v">${fmtNumber(discount)}</span></div>
                </div>
                <div class="box sum">
                    <div class="line"><span class="l">${esc(taxLabel)}</span><span class="v">${fmtNumber(taxAmount)}</span></div>
                </div>
                <div class="box sum">
                    <div class="line"><span class="l left">Estimated Freight</span><span class="v">${fmtNumber(freight)}</span></div>
                </div>
                <div class="box sum total">
                    <div class="line"><span class="l left">Total Order :</span><span class="v">${fmtNumber(total)}</span></div>
                </div>
            </div>
        </div>
    </div>
</body>
</html>`;
}

function cleanupBlockingOverlays() {
    document.querySelectorAll('.swal2-container').forEach((el) => el.remove());
    document.body.classList.remove('swal2-shown', 'swal2-height-auto', 'swal2-no-backdrop');
    document.body.style.overflow = '';
    document.body.style.paddingRight = '';
}

function printPurchaseOrder(po) {
    cleanupBlockingOverlays();

    const logoUrl = `${window.location.origin}/${encodeURI(LOGO_FILE)}`;
    const htmlContent = buildPurchaseOrderHtml(po, { logoUrl });

    const oldFrame = document.getElementById('print-po-frame');
    if (oldFrame) oldFrame.remove();

    const iframe = document.createElement('iframe');
    iframe.id = 'print-po-frame';
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.visibility = 'hidden';
    document.body.appendChild(iframe);

    const frameWin = iframe.contentWindow;
    const doc = frameWin?.document || iframe.contentDocument;

    if (!doc) {
        swalError('Gagal Cetak', 'Browser tidak mendukung cetak otomatis di perangkat ini.');
        iframe.remove();
        return;
    }

    doc.open();
    doc.write(htmlContent);
    doc.close();

    let printed = false;
    const triggerPrint = () => {
        if (printed) return;
        printed = true;
        try {
            frameWin.focus();
            frameWin.print();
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
}

const getReceivedPoSet = () => {
    try {
        const list = JSON.parse(localStorage.getItem(RECEIVED_PO_CACHE_KEY) || '[]');
        return new Set(list.map((v) => String(v).trim().toLowerCase()));
    } catch {
        return new Set();
    }
};

const addReceivedPoToCache = (poNumbers = []) => {
    try {
        const set = getReceivedPoSet();
        poNumbers.filter(Boolean).forEach((num) => set.add(String(num).trim().toLowerCase()));
        localStorage.setItem(RECEIVED_PO_CACHE_KEY, JSON.stringify(Array.from(set)));
    } catch {
        // abaikan error storage
    }
};

const isPoReceivedStatus = (po) => {
    const st = String(po?.status || '').toLowerCase();
    return st.includes('received') || st === 'processed_to_so' || st === 'sudah diterima';
};

const isPoAlreadyReceived = (po, receivedSet) => {
    if (isPoReceivedStatus(po)) return true;
    const keys = [po?.po_number, po?.customer_po_number, po?.id].filter(Boolean);
    return keys.some((k) => receivedSet.has(String(k).trim().toLowerCase()));
};

function exportPoExcelFile({
    fileName,
    recapSheetName,
    detailSheetName,
    itemSheetName,
    recapRows,
    monthRecords,
    emptyText,
}) {
    const wb = XLSX.utils.book_new();

    const wsRecap = XLSX.utils.json_to_sheet(recapRows);
    wsRecap['!cols'] = [
        { wch: 20 },
        { wch: 18 },
        { wch: 12 },
        { wch: 16 },
        { wch: 12 },
        { wch: 12 },
        { wch: 22 },
    ];
    XLSX.utils.book_append_sheet(wb, wsRecap, recapSheetName);

    const detailRows = monthRecords
        .flatMap((rec) =>
            (rec.orders || []).map((po) => {
                const fin = getPoFinancials(po);
                const statusLabel = isPoReceivedStatus(po) ? 'Received (RI)' : (po.status || 'Pending');
                return {
                    'Periode Bulan': rec.label,
                    'PO Date': extractCleanDate(po) || '-',
                    'Expected Date': po.expected_date ? String(po.expected_date).slice(0, 10) : '-',
                    'No. PO': po.po_number || '-',
                    Supplier: po.customer_name || po.supplier_name || '-',
                    'Subjek / Proyek': po.subject || '-',
                    Terms: po.terms || po.payment_terms || '-',
                    'Jumlah Item': Array.isArray(po.items) ? po.items.length : 0,
                    'Sub Total (Rp)': fin.subTotal,
                    'Diskon (Rp)': fin.discount,
                    'PPN (Rp)': fin.taxAmount,
                    'Ongkir / Freight (Rp)': fin.freight,
                    'Grand Total (Rp)': fin.grandTotal,
                    Status: statusLabel,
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
            { wch: 14 },
            { wch: 18 },
            { wch: 28 },
            { wch: 28 },
            { wch: 10 },
            { wch: 12 },
            { wch: 18 },
            { wch: 14 },
            { wch: 16 },
            { wch: 18 },
            { wch: 18 },
            { wch: 16 },
        ]
        : [{ wch: 48 }];
    XLSX.utils.book_append_sheet(wb, wsDetail, detailSheetName);

    const itemRows = monthRecords
        .flatMap((rec) =>
            (rec.orders || []).flatMap((po) => {
                const statusLabel = isPoReceivedStatus(po) ? 'Received (RI)' : (po.status || 'Pending');
                return (po.items || []).map((it) => {
                    const qty = Number(it.qty ?? it.quantity ?? 0);
                    const price = Number(it.unit_price || 0);
                    const disc = Number(it.discount_percent ?? it.disc_percent ?? 0);
                    const subtotal = qty * price * (1 - disc / 100);
                    return {
                        'Periode Bulan': rec.label,
                        'PO Date': extractCleanDate(po) || '-',
                        'No. PO': po.po_number || '-',
                        Supplier: po.customer_name || po.supplier_name || '-',
                        'Part Number': it.part_number || '-',
                        Deskripsi: it.description || '-',
                        Qty: qty,
                        Satuan: it.unit || 'PCS',
                        'Harga Satuan (Rp)': price,
                        'Disc (%)': disc,
                        Pajak: it.tax_code ? String(it.tax_code).toUpperCase() : '-',
                        'Subtotal (Rp)': subtotal,
                        'Status PO': statusLabel,
                    };
                });
            })
        )
        .map((row, idx) => ({ No: idx + 1, ...row }));

    const wsItems = XLSX.utils.json_to_sheet(
        itemRows.length > 0 ? itemRows : [{ Info: emptyText }]
    );
    wsItems['!cols'] = itemRows.length > 0
        ? [
            { wch: 6 },
            { wch: 18 },
            { wch: 14 },
            { wch: 18 },
            { wch: 26 },
            { wch: 20 },
            { wch: 34 },
            { wch: 10 },
            { wch: 10 },
            { wch: 18 },
            { wch: 10 },
            { wch: 8 },
            { wch: 18 },
            { wch: 16 },
        ]
        : [{ wch: 48 }];
    XLSX.utils.book_append_sheet(wb, wsItems, itemSheetName);

    XLSX.writeFile(wb, fileName);
}

const createEmptyForm = (poList = [], targetDate = '') => {
    const date = String(targetDate || '').trim() || getTodayLocalDate();
    return {
        po_number: generateNextPoNumber(poList, date),
        date,
        expected_date: '',
        supplier_id: '',
        supplier_name: '',
        supplier_address: 'Jakarta',
        supplier_phone: '-',
        supplier_email: '-',
        subject: '',
        terms: 'CASH',
        ship_via: '',
        tax_percentage: 11,
        items: [{ product_id: null, part_number: '', description: '', qty: 1, unit: 'PCS', unit_price: 0, tax_code: '' }],
    };
};

export default function POList() {
    const currentYear = new Date().getFullYear();
    const currentMonth = new Date().getMonth() + 1;

    const [purchaseOrders, setPurchaseOrders] = useState(() => {
        try {
            return JSON.parse(localStorage.getItem(PO_CACHE_KEY) || '[]');
        } catch {
            return [];
        }
    });
    const [inventoryItems, setInventoryItems] = useState(() => {
        try {
            return JSON.parse(localStorage.getItem('aldigens_products_cache') || localStorage.getItem('aldigens_products') || '[]');
        } catch {
            return [];
        }
    });
    const [suppliers, setSuppliers] = useState(() => {
        try {
            return JSON.parse(localStorage.getItem(SUPPLIERS_CACHE_KEY) || '[]');
        } catch {
            return [];
        }
    });
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);

    // Pencarian & Tab aktif
    const [searchTerm, setSearchTerm] = useState('');
    const [activeTab, setActiveTab] = useState('list');
    const [monthFilter, setMonthFilter] = useState('ALL');
    const [selectedHistoryYear, setSelectedHistoryYear] = useState(currentYear);
    const [selectedHistoryMonthKey, setSelectedHistoryMonthKey] = useState(null);

    // Detail & Modal Form
    const [selectedPoDetail, setSelectedPoDetail] = useState(null);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingPo, setEditingPo] = useState(null);
    const [poNumberManuallyEdited, setPoNumberManuallyEdited] = useState(false);
    const [formData, setFormData] = useState(() => createEmptyForm(purchaseOrders));

    const availableMonthOptions = useMemo(() => {
        const set = new Set();
        purchaseOrders.forEach((po) => {
            const ym = extractYearMonth(extractCleanDate(po));
            if (ym) set.add(ym.key);
        });
        return Array.from(set).sort((a, b) => b.localeCompare(a));
    }, [purchaseOrders]);

    const kpiOrders = useMemo(() => {
        if (monthFilter === 'ALL') return purchaseOrders;
        return purchaseOrders.filter((po) => extractYearMonth(extractCleanDate(po))?.key === monthFilter);
    }, [purchaseOrders, monthFilter]);

    const receivedOrders = useMemo(() => kpiOrders.filter(isPoReceivedStatus), [kpiOrders]);
    const receivedPoTotalCount = receivedOrders.length;
    const pendingPoTotalCount = kpiOrders.length - receivedPoTotalCount;
    const totalReceivedPoValue = receivedOrders.reduce((sum, po) => sum + getPoGrandTotal(po), 0);
    const totalAllPoValue = kpiOrders.reduce((sum, po) => sum + getPoGrandTotal(po), 0);

    const filteredPurchaseOrders = useMemo(() => {
        const q = searchTerm.trim().toLowerCase();
        return purchaseOrders
            .filter((po) => {
                if (monthFilter !== 'ALL') {
                    const ym = extractYearMonth(extractCleanDate(po));
                    if (ym?.key !== monthFilter) return false;
                }
                if (!q) return true;
                return (
                    String(po.po_number || '').toLowerCase().includes(q) ||
                    String(po.customer_name || po.supplier_name || '').toLowerCase().includes(q) ||
                    String(po.subject || '').toLowerCase().includes(q)
                );
            })
            .sort(comparePoNewestFirst);
    }, [purchaseOrders, monthFilter, searchTerm]);

    const pagination = usePagination(filteredPurchaseOrders, 10);

    // Rekap History Per Bulan
    const availableYears = useMemo(() => {
        const years = new Set([currentYear]);
        purchaseOrders.forEach((po) => {
            const ym = extractYearMonth(extractCleanDate(po));
            if (ym) years.add(ym.year);
        });
        return Array.from(years).sort((a, b) => b - a);
    }, [purchaseOrders, currentYear]);

    const monthlyHistoryRecords = useMemo(() => {
        const maxMonth = selectedHistoryYear === currentYear ? currentMonth : 12;
        const grouped = new Map();

        purchaseOrders.forEach((po) => {
            const ym = extractYearMonth(extractCleanDate(po));
            if (!ym || ym.year !== selectedHistoryYear) return;
            if (!grouped.has(ym.key)) grouped.set(ym.key, []);
            grouped.get(ym.key).push(po);
        });

        const records = [];
        for (let m = maxMonth; m >= 1; m -= 1) {
            const key = `${selectedHistoryYear}-${String(m).padStart(2, '0')}`;
            const list = (grouped.get(key) || []).sort(comparePoNewestFirst);
            const receivedCount = list.filter(isPoReceivedStatus).length;
            const totalAmount = list.reduce((sum, po) => sum + getPoGrandTotal(po), 0);
            const totalItems = list.reduce((sum, po) => sum + (Array.isArray(po.items) ? po.items.length : 0), 0);

            records.push({
                key,
                month: m,
                year: selectedHistoryYear,
                label: `${MONTHS_ID[m - 1]} ${selectedHistoryYear}`,
                isPastMonth: selectedHistoryYear < currentYear || m < currentMonth,
                orders: list,
                totalPo: list.length,
                receivedCount,
                pendingCount: list.length - receivedCount,
                totalItems,
                totalAmount,
            });
        }
        return records;
    }, [purchaseOrders, selectedHistoryYear, currentYear, currentMonth]);

    const handleExportYearlyExcel = () => {
        try {
            const recapRows = monthlyHistoryRecords.map((rec) => ({
                'Periode Bulan': rec.label,
                'Status Periode': rec.isPastMonth ? 'Arsip Bulan Lalu' : 'Bulan Berjalan',
                'Total PO': rec.totalPo,
                'Sudah Diterima': rec.receivedCount,
                Pending: rec.pendingCount,
                'Total Item': rec.totalItems,
                'Total Nominal PO (Rp)': rec.totalAmount,
            }));

            const totalPo = monthlyHistoryRecords.reduce((sum, r) => sum + r.totalPo, 0);
            const totalReceived = monthlyHistoryRecords.reduce((sum, r) => sum + r.receivedCount, 0);
            const totalPending = monthlyHistoryRecords.reduce((sum, r) => sum + r.pendingCount, 0);
            const totalItems = monthlyHistoryRecords.reduce((sum, r) => sum + r.totalItems, 0);
            const totalAmount = monthlyHistoryRecords.reduce((sum, r) => sum + r.totalAmount, 0);

            recapRows.push({
                'Periode Bulan': `TOTAL ${selectedHistoryYear}`,
                'Status Periode': '-',
                'Total PO': totalPo,
                'Sudah Diterima': totalReceived,
                Pending: totalPending,
                'Total Item': totalItems,
                'Total Nominal PO (Rp)': totalAmount,
            });

            exportPoExcelFile({
                fileName: `Rekap_Purchase_Order_${selectedHistoryYear}.xlsx`,
                recapSheetName: `Rekap ${selectedHistoryYear}`,
                detailSheetName: `Rincian PO ${selectedHistoryYear}`,
                itemSheetName: `Detail Item ${selectedHistoryYear}`,
                recapRows,
                monthRecords: monthlyHistoryRecords,
                emptyText: `Belum ada data Purchase Order di tahun ${selectedHistoryYear}.`,
            });

            swalSuccess('Berhasil', `Rekap Excel tahun ${selectedHistoryYear} berhasil diunduh!`);
        } catch (err) {
            console.error('Gagal export Excel PO:', err);
            swalError('Gagal Export Excel', err.message || 'Terjadi kesalahan saat membuat file Excel.');
        }
    };

    const handleExportMonthExcel = (rec) => {
        if (!rec) return;
        try {
            const recapRows = [{
                'Periode Bulan': rec.label,
                'Status Periode': rec.isPastMonth ? 'Arsip Bulan Lalu' : 'Bulan Berjalan',
                'Total PO': rec.totalPo,
                'Sudah Diterima': rec.receivedCount,
                Pending: rec.pendingCount,
                'Total Item': rec.totalItems,
                'Total Nominal PO (Rp)': rec.totalAmount,
            }];

            const safeLabel = String(rec.label).replace(/\s+/g, '_');
            exportPoExcelFile({
                fileName: `Purchase_Order_${safeLabel}.xlsx`,
                recapSheetName: 'Rekap',
                detailSheetName: 'Rincian PO',
                itemSheetName: 'Detail Item',
                recapRows,
                monthRecords: [rec],
                emptyText: `Belum ada data Purchase Order pada bulan ${rec.label}.`,
            });

            swalSuccess('Berhasil', `Excel ${rec.label} berhasil diunduh!`);
        } catch (err) {
            console.error('Gagal export Excel PO bulanan:', err);
            swalError('Gagal Export Excel', err.message || 'Terjadi kesalahan saat membuat file Excel.');
        }
    };

    const fetchPurchaseOrders = useCallback(async (silent = false) => {
        if (!silent) setLoading(true);
        try {
            const [poRes, riRes] = await Promise.allSettled([
                api.get('/purchase-orders', { timeout: 8000 }),
                api.get('/receive-items', { timeout: 8000 }),
            ]);

            if (poRes.status === 'fulfilled') {
                const apiData = poRes.value?.data?.data || poRes.value?.data || [];
                const receivedSet = getReceivedPoSet();

                if (riRes.status === 'fulfilled') {
                    const riData = riRes.value?.data?.data || riRes.value?.data || [];
                    const localRiList = (() => {
                        try {
                            return JSON.parse(localStorage.getItem(RI_CACHE_KEY) || localStorage.getItem('receive_items') || '[]');
                        } catch {
                            return [];
                        }
                    })();

                    [...(Array.isArray(riData) ? riData : []), ...(Array.isArray(localRiList) ? localRiList : [])].forEach((ri) => {
                        const ref = ri?.poRef || ri?.po_ref || ri?.po_number || ri?.reference_number;
                        if (ref) receivedSet.add(String(ref).trim().toLowerCase());
                        const notes = String(ri?.notes || '');
                        const match = notes.match(/PO Ref:\s*([^|\s]+)/i);
                        if (match && match[1]) receivedSet.add(String(match[1]).trim().toLowerCase());
                    });

                    addReceivedPoToCache(Array.from(receivedSet));
                }

                if (Array.isArray(apiData)) {
                    const normalized = apiData.map((item) => ({
                        ...item,
                        status: isPoAlreadyReceived(item, receivedSet) ? 'Received (RI)' : item.status,
                    }));
                    setPurchaseOrders(normalized);
                    try {
                        localStorage.setItem(PO_CACHE_KEY, JSON.stringify(normalized));
                    } catch {
                        // abaikan kuota penuh
                    }
                }
            } else {
                console.error('Gagal memuat /purchase-orders:', poRes.reason?.response?.data || poRes.reason?.message);
                swalToast('Gagal menyinkronkan Purchase Order dari server. Menampilkan cache lokal.', 'warning');
            }
        } catch (err) {
            console.error(err);
            swalToast('Koneksi ke server bermasalah. Menampilkan cache lokal.', 'warning');
        } finally {
            setLoading(false);
        }
    }, []);

    const fetchSuppliers = useCallback(async () => {
        try {
            const res = await api.get('/suppliers', { timeout: 8000 });
            const rows = res?.data?.data || res?.data || [];
            if (Array.isArray(rows)) {
                setSuppliers(rows);
                try {
                    localStorage.setItem(SUPPLIERS_CACHE_KEY, JSON.stringify(rows));
                } catch {
                    // abaikan kuota penuh
                }
            }
        } catch {
            // abaikan jika offline
        }
    }, []);

    const fetchInventoryParts = useCallback(async () => {
        try {
            const response = await api.get('/inventory/products', { timeout: 8000 });
            const apiData = response?.data?.data || response?.data;
            if (Array.isArray(apiData) && apiData.length > 0) {
                setInventoryItems(apiData);
                try {
                    localStorage.setItem('aldigens_products_cache', JSON.stringify(apiData));
                } catch {
                    // abaikan kuota penuh
                }
                return;
            }
        } catch {
            // lanjut ke fallback lokal
        }

        try {
            const localProducts = JSON.parse(localStorage.getItem('aldigens_products') || '[]');
            const localInventory = JSON.parse(localStorage.getItem('aldigens_inventory') || '[]');
            const localCustomerParts = JSON.parse(localStorage.getItem('aldigens_customer_part_numbers') || '[]');
            const combined = [...localProducts, ...localInventory, ...localCustomerParts];
            const uniqueItems = Array.from(new Map(combined.map(item => [item.part_number || item.product_code || item.id, item])).values());
            setInventoryItems(uniqueItems);
        } catch {
            // abaikan error parse
        }
    }, []);

    useEffect(() => {
        cleanupBlockingOverlays();
        localStorage.removeItem('aldigens_purchase_orders');
        localStorage.removeItem('purchase_orders');
        fetchPurchaseOrders(purchaseOrders.length > 0);
        fetchInventoryParts();
        fetchSuppliers();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Sinkronkan nomor PO berurutan otomatis saat membuat PO baru
    useEffect(() => {
        if (!isModalOpen || editingPo || poNumberManuallyEdited) return;
        const nextNo = generateNextPoNumber(purchaseOrders, formData.date);
        setFormData((prev) => (prev.po_number === nextNo ? prev : { ...prev, po_number: nextNo }));
    }, [isModalOpen, editingPo, poNumberManuallyEdited, purchaseOrders, formData.date]);

    const productOptions = inventoryItems.map((inv) => ({
        value: isValidDbId(inv.id) ? Number(inv.id) : (inv.part_number || inv.product_code),
        db_id: isValidDbId(inv.id) ? Number(inv.id) : null,
        label: `${inv.part_number || inv.product_code} — ${inv.name || inv.description}`,
        description: inv.name || inv.description || '',
        part_number: inv.part_number || inv.product_code || '',
        raw: inv,
    }));

    const calculatedSubTotal = formData.items.reduce((acc, item) => {
        return acc + (Number(item.qty || 0) * Number(item.unit_price || 0));
    }, 0);

    const numericTaxPercent = Number(formData.tax_percentage || 0);

    const calculatedTaxAmount = formData.items.reduce((acc, item) => {
        const itemSubtotal = Number(item.qty || 0) * Number(item.unit_price || 0);
        if (item.tax_code && item.tax_code.toUpperCase() === 'T') {
            return acc + Math.round(itemSubtotal * (numericTaxPercent / 100));
        }
        return acc;
    }, 0);

    const calculatedGrandTotal = calculatedSubTotal + calculatedTaxAmount;

    const handleAddItem = () => {
        setFormData((prev) => ({
            ...prev,
            items: [...prev.items, { product_id: null, part_number: '', description: '', qty: 1, unit: 'PCS', unit_price: 0, tax_code: '' }],
        }));
    };

    const handleRemoveItem = (index) => {
        if (formData.items.length === 1) return;
        setFormData((prev) => ({ ...prev, items: prev.items.filter((_, i) => i !== index) }));
    };

    const handleItemChange = (index, field, value) => {
        setFormData((prev) => {
            const updatedItems = [...prev.items];
            updatedItems[index] = { ...updatedItems[index], [field]: value };
            return { ...prev, items: updatedItems };
        });
    };

    const resetForm = (poListOverride) => {
        const sourceList = Array.isArray(poListOverride) ? poListOverride : purchaseOrders;
        setEditingPo(null);
        setPoNumberManuallyEdited(false);
        setFormData(createEmptyForm(sourceList));
    };

    const handleOpenCreateModal = () => {
        resetForm(purchaseOrders);
        setIsModalOpen(true);
    };

    const handleOpenEditModal = (po) => {
        const rawItems = Array.isArray(po.items) && po.items.length > 0
            ? po.items
            : [{ product_id: null, part_number: '', description: '', qty: 1, unit: 'PCS', unit_price: 0, tax_code: '' }];

        const mappedItems = rawItems.map((it) => ({
            product_id: isValidDbId(it.product_id) ? Number(it.product_id) : null,
            part_number: it.part_number || '',
            description: it.description || '',
            qty: Number(it.qty ?? it.quantity ?? 1),
            unit: it.unit || 'PCS',
            unit_price: Number(it.unit_price || 0),
            tax_code: it.tax_code || '',
        }));

        const cleanDate = extractCleanDate(po) || getTodayLocalDate();
        const cleanExpected = po.expected_date ? String(po.expected_date).slice(0, 10) : '';

        setEditingPo(po);
        setPoNumberManuallyEdited(true);
        setFormData({
            po_number: po.po_number || '',
            date: cleanDate,
            expected_date: cleanExpected,
            supplier_id: '',
            supplier_name: po.customer_name || po.supplier_name || po.vendor_name || '',
            supplier_address: po.customer_address || po.supplier_address || 'Jakarta',
            supplier_phone: po.supplier_phone || '-',
            supplier_email: po.supplier_email || '-',
            subject: po.subject || po.notes || '',
            terms: po.terms || po.payment_terms || 'CASH',
            ship_via: po.ship_via || '',
            tax_percentage: Number(po.tax_percentage ?? 11),
            items: mappedItems,
        });
        setIsModalOpen(true);
    };

    const handleCloseModal = () => {
        setIsModalOpen(false);
        resetForm();
    };

    const handleSelectMasterSupplier = (supId) => {
        if (!supId) {
            setFormData((prev) => ({ ...prev, supplier_id: '' }));
            return;
        }
        const found = suppliers.find((s) => String(s.id) === String(supId));
        if (found) {
            setFormData((prev) => ({
                ...prev,
                supplier_id: String(found.id),
                supplier_name: found.supplier_name || found.name || prev.supplier_name,
                supplier_address: found.address || prev.supplier_address || 'Jakarta',
            }));
        }
    };

    const handleSubmitPO = async (e) => {
        e.preventDefault();
        setSaving(true);
        try {
            const finalPoNumber =
                String(formData.po_number || '').trim() ||
                generateNextPoNumber(purchaseOrders, formData.date);

            const formattedItems = formData.items.map((item) => {
                const amount = Number(item.qty) * Number(item.unit_price);
                return {
                    product_id: isValidDbId(item.product_id) ? Number(item.product_id) : null,
                    part_number: item.part_number || 'PART-GENERAL',
                    description: item.description,
                    qty: Number(item.qty),
                    unit: item.unit || 'PCS',
                    unit_price: Number(item.unit_price),
                    amount: amount,
                    tax_code: item.tax_code ? item.tax_code.toUpperCase() : null,
                };
            });

            const payloadToSend = {
                po_number: finalPoNumber,
                customer_po_number: finalPoNumber,
                date: formData.date,
                po_date: formData.date,
                expected_date: formData.expected_date || null,
                customer_name: formData.supplier_name,
                customer_address: formData.supplier_address,
                subject: formData.subject,
                terms: formData.terms,
                ship_via: formData.ship_via,
                sub_total: calculatedSubTotal,
                tax_amount: calculatedTaxAmount,
                tax_percentage: numericTaxPercent,
                grand_total: calculatedGrandTotal,
                items: formattedItems,
                status: editingPo?.status || 'pending',
            };

            if (editingPo) {
                let updatedPO = { ...editingPo, ...payloadToSend };
                if (isValidDbId(editingPo.id)) {
                    const res = await api.put(`/purchase-orders/${editingPo.id}`, payloadToSend, { timeout: 10000 });
                    if (res?.data?.data) updatedPO = res.data.data;
                }

                setPurchaseOrders((prev) => {
                    const updated = prev.map((item) =>
                        (editingPo.id && item.id === editingPo.id) || item.po_number === editingPo.po_number
                            ? updatedPO
                            : item
                    );
                    try {
                        localStorage.setItem(PO_CACHE_KEY, JSON.stringify(updated));
                    } catch {
                        // abaikan kuota penuh
                    }
                    return updated;
                });

                swalSuccess('Berhasil', `Purchase Order ${finalPoNumber} berhasil diperbarui!`);
            } else {
                const res = await api.post('/purchase-orders', payloadToSend, { timeout: 10000 });
                const savedPO = res?.data?.data || payloadToSend;

                setPurchaseOrders((prev) => {
                    const updated = [savedPO, ...prev];
                    try {
                        localStorage.setItem(PO_CACHE_KEY, JSON.stringify(updated));
                    } catch {
                        // abaikan kuota penuh
                    }
                    return updated;
                });

                swalSuccess('Berhasil', `Purchase Order ${savedPO.po_number || finalPoNumber} berhasil dibuat!`);
            }

            handleCloseModal();
        } catch (err) {
            const msg =
                err?.response?.data?.message ||
                (err?.response?.data?.errors ? Object.values(err.response.data.errors).flat().join(', ') : null) ||
                'Gagal menyimpan ke server. Pastikan server Laravel aktif.';
            swalError('Gagal Menyimpan', msg);
        } finally {
            setSaving(false);
        }
    };

    const handleDeletePO = async (po) => {
        const ok = await swalConfirm(
            'Hapus Purchase Order?',
            `Dokumen ${po.po_number} akan dihapus permanen dari database.`
        );
        cleanupBlockingOverlays();
        if (!ok) return;

        try {
            if (isValidDbId(po.id)) {
                await api.delete(`/purchase-orders/${po.id}`, { timeout: 8000 });
            }
            setPurchaseOrders((prev) => {
                const updated = prev.filter((item) => item.id !== po.id && item.po_number !== po.po_number);
                try {
                    localStorage.setItem(PO_CACHE_KEY, JSON.stringify(updated));
                } catch {
                    // abaikan kuota penuh
                }
                return updated;
            });
            if (selectedPoDetail?.id === po.id) setSelectedPoDetail(null);
            swalSuccess('Terhapus', `Purchase Order ${po.po_number} berhasil dihapus.`);
        } catch (err) {
            swalError('Gagal Menghapus', err?.response?.data?.message || 'Gagal menghapus Purchase Order.');
        }
    };

    const handleConvertToReceiveItem = async (id) => {
        const ok = await swalConfirm(
            'Proses ke Receive Item (RI)?',
            'PO ini akan diterima di gudang dan otomatis mencatat stok masuk ke Database Laravel.'
        );
        cleanupBlockingOverlays();
        if (!ok) return;

        try {
            const targetPO = purchaseOrders.find(po => po.id === id || po.po_number === id);

            if (targetPO) {
                const poItems = targetPO.items || [];
                const poRefNumber = targetPO.po_number || targetPO.customer_po_number;
                const todayDate = getTodayLocalDate();
                const vendorName = targetPO.customer_name || targetPO.supplier_name || targetPO.vendor_name || 'Supplier Umum';

                let existingRIs = [];
                try {
                    const riRes = await api.get('/receive-items', { timeout: 8000 });
                    const riRows = riRes?.data?.data?.data ?? riRes?.data?.data ?? riRes?.data ?? [];
                    existingRIs = Array.isArray(riRows) ? riRows : [];
                } catch {
                    existingRIs = [];
                }

                try {
                    const localRIs = JSON.parse(
                        localStorage.getItem(RI_CACHE_KEY) ||
                        localStorage.getItem('receive_items') ||
                        '[]'
                    );
                    if (Array.isArray(localRIs) && localRIs.length > 0) {
                        existingRIs = [...existingRIs, ...localRIs];
                    }
                } catch {
                    // abaikan error storage
                }

                const nextRiNumber = generateNextRiNumber(existingRIs, todayDate);

                const payload = {
                    document_number: nextRiNumber,
                    receive_no: nextRiNumber,
                    ri_number: nextRiNumber,
                    receiveNo: nextRiNumber,
                    date: todayDate,
                    receive_date: todayDate,
                    vendorName: vendorName,
                    vendor_name: vendorName,
                    supplier_name: vendorName,
                    poRef: poRefNumber,
                    po_ref: poRefNumber,
                    po_reference: poRefNumber,
                    po_id: isValidDbId(targetPO.id) ? Number(targetPO.id) : null,
                    status: 'Completed',
                    notes: `PO Ref: ${poRefNumber || 'PO'} | Vendor: ${vendorName}`,
                    items: poItems.map(item => ({
                        product_id: isValidDbId(item.product_id) ? Number(item.product_id) : null,
                        part_number: item.part_number || '',
                        description: item.description || '',
                        qty: Number(item.qty || item.quantity || 1),
                        unit: item.unit || 'PCS'
                    }))
                };

                const createRes = await api.post('/receive-items', payload, { timeout: 10000 });
                const savedRecord =
                    createRes?.data?.data ||
                    (createRes?.data?.id ? createRes.data : null) ||
                    { ...payload, id: Date.now() };
                const savedRiNo =
                    savedRecord?.receive_no ||
                    savedRecord?.ri_number ||
                    savedRecord?.document_number ||
                    savedRecord?.receiveNo ||
                    createRes?.data?.receiveNo ||
                    nextRiNumber;

                try {
                    const currentLocalRIs = JSON.parse(localStorage.getItem(RI_CACHE_KEY) || '[]');
                    const updatedLocalRIs = [
                        savedRecord,
                        ...(Array.isArray(currentLocalRIs) ? currentLocalRIs : []),
                    ];
                    localStorage.setItem(RI_CACHE_KEY, JSON.stringify(updatedLocalRIs));
                } catch {
                    // abaikan error storage
                }

                let statusUpdated = true;
                if (isValidDbId(targetPO.id)) {
                    try {
                        await api.put(`/purchase-orders/${targetPO.id}`, {
                            status: 'Received (RI)',
                        }, { timeout: 8000 });
                    } catch (statusErr) {
                        statusUpdated = false;
                        console.error('RI terbuat, tapi gagal update status PO:', statusErr?.response?.data || statusErr?.message);
                    }
                }

                if (statusUpdated) {
                    addReceivedPoToCache([targetPO.po_number, targetPO.customer_po_number, targetPO.id]);
                    setPurchaseOrders((prev) => {
                        const updated = prev.map((po) =>
                            (po.id === targetPO.id || po.po_number === targetPO.po_number)
                                ? { ...po, status: 'Received (RI)' }
                                : po
                        );
                        try {
                            localStorage.setItem(PO_CACHE_KEY, JSON.stringify(updated));
                        } catch {
                            // abaikan kuota penuh
                        }
                        return updated;
                    });
                    swalSuccess('Berhasil', `Barang diterima (${savedRiNo}) dan rincian item masuk ke Receive Item!`);
                } else {
                    swalToast(
                        `RI (${savedRiNo}) sudah tercatat, tetapi status PO ${poRefNumber} gagal diperbarui di server. Silakan refresh.`,
                        'warning'
                    );
                }
            }
        } catch (error) {
            console.error(error);
            const errorMsg = error.response?.data?.message || 'Terjadi kesalahan saat memproses penerimaan barang.';
            swalError('Gagal', errorMsg);
        }
    };

    const handlePrintPO = (po) => printPurchaseOrder(po);

    return (
        <div className="p-6 bg-white dark:bg-slate-800 rounded-lg shadow space-y-5">
            {/* KPI Summary Cards & Search Bar */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-between">
                    <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            Menunggu Penerimaan
                        </span>
                        <Clock className="h-5 w-5 text-amber-400" />
                    </div>
                    <div className="mt-2">
                        <p className="text-2xl font-bold text-amber-500 dark:text-amber-400">
                            {pendingPoTotalCount} Dokumen PO
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                            Belum diproses ke Receive Item
                        </p>
                    </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-between">
                    <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            Sudah Diterima
                        </span>
                        <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                    </div>
                    <div className="mt-2">
                        <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                            Rp {totalReceivedPoValue.toLocaleString('id-ID')}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                            {receivedPoTotalCount} dari {kpiOrders.length} PO • Total semua: Rp {totalAllPoValue.toLocaleString('id-ID')}
                        </p>
                    </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-center">
                    <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                        Cari No. PO / Supplier / Subjek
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
                            placeholder="Ketik No. PO, Supplier, Subjek..."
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
                        <span>Daftar Purchase Order</span>
                        <span className="ml-1 px-2 py-0.5 text-xs rounded-full bg-black/20">
                            {filteredPurchaseOrders.length}
                        </span>
                    </button>

                    <button
                        type="button"
                        onClick={() => {
                            setActiveTab('history');
                            setSelectedHistoryMonthKey(null);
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
                        onClick={() => fetchPurchaseOrders(false)}
                        className="p-2 rounded-lg bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
                        title="Muat ulang data"
                    >
                        <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                    </button>

                    <button
                        type="button"
                        onClick={handleOpenCreateModal}
                        className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-medium flex items-center space-x-2 transition cursor-pointer"
                    >
                        <PlusCircle className="h-4 w-4" />
                        <span>Input PO Baru</span>
                    </button>
                </div>
            </div>

            {/* TAB 1: DAFTAR PURCHASE ORDER */}
            {activeTab === 'list' && (
                <div>
                    <div className="flex justify-between items-center mb-3">
                        <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                            {monthFilter === 'ALL'
                                ? 'Semua Transaksi Purchase Order'
                                : `Purchase Order Bulan ${formatMonthLabel(monthFilter)}`}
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
                                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">No. PO / Supplier</th>
                                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">PO Date</th>
                                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Expected Date</th>
                                    <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Grand Total</th>
                                    <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Status</th>
                                    <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Aksi</th>
                                </tr>
                            </thead>
                            <tbody className="bg-white dark:bg-slate-800 divide-y divide-gray-200 dark:divide-slate-700">
                                {loading && purchaseOrders.length === 0 ? (
                                    <tr>
                                        <td colSpan="6" className="px-6 py-8 text-center text-sm text-slate-400">
                                            <RefreshCw className="h-4 w-4 animate-spin inline mr-2" /> Memuat data Purchase Order...
                                        </td>
                                    </tr>
                                ) : pagination.paginatedItems.length > 0 ? (
                                    pagination.paginatedItems.map((po, idx) => {
                                        const alreadyReceived = isPoReceivedStatus(po);
                                        const isCompletedBadge = alreadyReceived || po.status?.includes('Completed') || po.status === 'Sudah Diterima';
                                        return (
                                            <tr key={po.id || idx} className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition">
                                                <td className="px-6 py-4 whitespace-nowrap text-sm">
                                                    <div className="font-mono font-bold text-blue-600 dark:text-blue-400">
                                                        {po.po_number}
                                                    </div>
                                                    <div className="text-xs text-slate-500 dark:text-slate-400">
                                                        {po.customer_name || po.supplier_name}
                                                    </div>
                                                </td>
                                                <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500 dark:text-slate-300">
                                                    {extractCleanDate(po)}
                                                </td>
                                                <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500 dark:text-slate-300">
                                                    {po.expected_date ? String(po.expected_date).slice(0, 10) : '-'}
                                                </td>
                                                <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-bold text-slate-900 dark:text-white">
                                                    Rp {getPoGrandTotal(po).toLocaleString('id-ID')}
                                                </td>
                                                <td className="px-6 py-4 whitespace-nowrap text-center text-sm">
                                                    <span className={`px-2.5 py-1 rounded-full text-xs font-semibold border inline-flex items-center w-max ${
                                                        isCompletedBadge
                                                            ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                                                            : 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/30'
                                                    }`}>
                                                        {alreadyReceived ? 'Received (RI)' : (po.status || 'Pending')}
                                                    </span>
                                                </td>
                                                <td className="px-6 py-4 whitespace-nowrap text-center text-xs font-medium">
                                                    <div className="inline-flex items-center gap-1.5">
                                                        <button
                                                            type="button"
                                                            onClick={() => setSelectedPoDetail(po)}
                                                            className="text-indigo-700 dark:text-indigo-200 bg-indigo-100 dark:bg-indigo-600/30 hover:bg-indigo-200 dark:hover:bg-indigo-600/50 border border-indigo-200 dark:border-indigo-500/40 px-2.5 py-1.5 rounded-md transition cursor-pointer inline-flex items-center gap-1"
                                                            title="Lihat Detail PO"
                                                        >
                                                            <Eye className="h-3.5 w-3.5" /> Detail
                                                        </button>

                                                        {!alreadyReceived && (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleOpenEditModal(po)}
                                                                className="text-amber-700 dark:text-amber-200 bg-amber-100 dark:bg-amber-600/25 hover:bg-amber-200 dark:hover:bg-amber-600/40 border border-amber-200 dark:border-amber-500/40 px-2.5 py-1.5 rounded-md transition cursor-pointer inline-flex items-center gap-1"
                                                                title="Edit PO"
                                                            >
                                                                <Edit3 className="h-3.5 w-3.5" /> Edit
                                                            </button>
                                                        )}

                                                        <button
                                                            type="button"
                                                            onClick={() => handlePrintPO(po)}
                                                            className="text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 px-2.5 py-1.5 rounded-md transition cursor-pointer inline-flex items-center gap-1"
                                                            title="Cetak PO"
                                                        >
                                                            <Printer className="h-3.5 w-3.5" /> Cetak
                                                        </button>

                                                        {!alreadyReceived && (
                                                            <>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleConvertToReceiveItem(po.id || po.po_number)}
                                                                    className="text-white bg-emerald-600 hover:bg-emerald-700 px-2.5 py-1.5 rounded-md transition cursor-pointer"
                                                                    title="Proses ke Receive Item (RI)"
                                                                >
                                                                    Proses ke RI
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleDeletePO(po)}
                                                                    title="Hapus PO"
                                                                    className="text-rose-600 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/20 hover:bg-rose-100 dark:hover:bg-rose-500/35 border border-rose-200 dark:border-rose-500/30 p-1.5 rounded-md transition cursor-pointer inline-flex items-center"
                                                                >
                                                                    <Trash2 className="h-3.5 w-3.5" />
                                                                </button>
                                                            </>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })
                                ) : (
                                    <tr>
                                        <td colSpan="6" className="px-6 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                                            {searchTerm
                                                ? `Tidak ada Purchase Order yang cocok dengan "${searchTerm}".`
                                                : 'Belum ada data Purchase Order.'}
                                        </td>
                                    </tr>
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
            )}

            {/* TAB 2: HISTORY PER BULAN (INLINE ACCORDION) */}
            {activeTab === 'history' && (
                <div className="space-y-4">
                    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                        <div>
                            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                                Catatan History Purchase Order Per Bulan
                            </h2>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                                Rekap otomatis setiap bulan dari Januari hingga bulan berjalan. Klik baris bulan untuk langsung membuka detail PO di bawahnya.
                            </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase">Tahun:</span>
                            <select
                                value={selectedHistoryYear}
                                onChange={(e) => {
                                    setSelectedHistoryYear(Number(e.target.value));
                                    setSelectedHistoryMonthKey(null);
                                }}
                                className="px-3 py-1.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-white rounded-lg text-sm font-semibold cursor-pointer"
                            >
                                {availableYears.map((yr) => (
                                    <option key={yr} value={yr}>
                                        {yr}
                                    </option>
                                ))}
                            </select>

                            <button
                                type="button"
                                onClick={handleExportYearlyExcel}
                                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-sm font-semibold transition cursor-pointer"
                                title={`Export rekap Excel tahun ${selectedHistoryYear}`}
                            >
                                <FileSpreadsheet className="h-4 w-4" />
                                <span>Export Excel</span>
                            </button>
                        </div>
                    </div>

                    <div className="overflow-x-auto border border-gray-200 dark:border-slate-700 rounded-xl">
                        <table className="min-w-full divide-y divide-gray-200 dark:divide-slate-700">
                            <thead className="bg-gray-50 dark:bg-slate-900">
                                <tr>
                                    <th className="px-6 py-3 text-left text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Periode Bulan</th>
                                    <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Total PO</th>
                                    <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Sudah Diterima</th>
                                    <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Pending</th>
                                    <th className="px-6 py-3 text-right text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Total Nominal PO</th>
                                    <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Catatan / Detail</th>
                                </tr>
                            </thead>
                            <tbody className="bg-white dark:bg-slate-800 divide-y divide-gray-200 dark:divide-slate-700">
                                {monthlyHistoryRecords.map((rec) => {
                                    const isSelected = selectedHistoryMonthKey === rec.key;
                                    return (
                                        <React.Fragment key={rec.key}>
                                            <tr
                                                onClick={() => setSelectedHistoryMonthKey(isSelected ? null : rec.key)}
                                                className={`transition cursor-pointer ${
                                                    isSelected
                                                        ? 'bg-indigo-50/70 dark:bg-indigo-950/50'
                                                        : 'hover:bg-gray-50 dark:hover:bg-slate-700/40'
                                                }`}
                                            >
                                                <td className="px-6 py-3.5 whitespace-nowrap text-sm font-semibold text-slate-900 dark:text-white">
                                                    <div className="flex items-center gap-2">
                                                        <Calendar className="h-4 w-4 text-indigo-400" />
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
                                                    {rec.totalPo} PO
                                                </td>
                                                <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-emerald-600 dark:text-emerald-400 font-semibold">
                                                    {rec.receivedCount}
                                                </td>
                                                <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-amber-500 dark:text-amber-400 font-semibold">
                                                    {rec.pendingCount}
                                                </td>
                                                <td className="px-6 py-3.5 whitespace-nowrap text-right text-sm font-bold text-slate-900 dark:text-white">
                                                    Rp {rec.totalAmount.toLocaleString('id-ID')}
                                                </td>
                                                <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm">
                                                    <div className="inline-flex items-center gap-2">
                                                        <button
                                                            type="button"
                                                            disabled={rec.totalPo === 0}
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
                                                                setSelectedHistoryMonthKey(isSelected ? null : rec.key);
                                                            }}
                                                            className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 px-3 py-1 rounded-lg text-xs font-semibold bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30 transition cursor-pointer"
                                                        >
                                                            <FileText className="h-3.5 w-3.5" />
                                                            <span>{isSelected ? 'Tutup Rincian' : 'Lihat Rincian'}</span>
                                                            <ChevronRight
                                                                className={`h-3.5 w-3.5 transition-transform ${
                                                                    isSelected ? 'rotate-90' : ''
                                                                }`}
                                                            />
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
                                                                        Rincian History PO — {rec.label}
                                                                    </h3>
                                                                    <p className="text-xs text-slate-500 dark:text-slate-400">
                                                                        Total {rec.totalPo} dokumen PO ({rec.totalItems} item) • Nilai Keseluruhan: Rp {rec.totalAmount.toLocaleString('id-ID')}
                                                                    </p>
                                                                </div>
                                                                <div className="flex items-center gap-2">
                                                                    <button
                                                                        type="button"
                                                                        disabled={rec.totalPo === 0}
                                                                        onClick={() => handleExportMonthExcel(rec)}
                                                                        className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-white px-2.5 py-1 rounded transition cursor-pointer"
                                                                    >
                                                                        <FileSpreadsheet className="h-3.5 w-3.5" />
                                                                        <span>Export Bulan Ini</span>
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => setSelectedHistoryMonthKey(null)}
                                                                        className="text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white px-2.5 py-1 rounded bg-slate-200 dark:bg-slate-800 cursor-pointer"
                                                                    >
                                                                        Tutup
                                                                    </button>
                                                                </div>
                                                            </div>

                                                            {rec.orders.length === 0 ? (
                                                                <p className="text-sm text-slate-500 dark:text-slate-400 py-4 text-center">
                                                                    Tidak ada catatan transaksi Purchase Order pada bulan {rec.label}.
                                                                </p>
                                                            ) : (
                                                                <div className="overflow-x-auto">
                                                                    <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                                                                        <thead>
                                                                            <tr className="text-left text-xs uppercase text-slate-500 dark:text-slate-400">
                                                                                <th className="py-2 px-3">Tanggal</th>
                                                                                <th className="py-2 px-3">No. PO</th>
                                                                                <th className="py-2 px-3">Supplier</th>
                                                                                <th className="py-2 px-3">Subjek / Item</th>
                                                                                <th className="py-2 px-3 text-right">Grand Total</th>
                                                                                <th className="py-2 px-3 text-center">Status</th>
                                                                                <th className="py-2 px-3 text-center">Aksi</th>
                                                                            </tr>
                                                                        </thead>
                                                                        <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                                                            {rec.orders.map((po, i) => {
                                                                                const received = isPoReceivedStatus(po);
                                                                                return (
                                                                                    <tr key={po.id || i} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                                                                        <td className="py-2 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">{extractCleanDate(po)}</td>
                                                                                        <td className="py-2 px-3 font-mono font-bold text-blue-600 dark:text-blue-400 whitespace-nowrap">{po.po_number}</td>
                                                                                        <td className="py-2 px-3 text-slate-800 dark:text-slate-200">{po.customer_name || po.supplier_name}</td>
                                                                                        <td className="py-2 px-3 text-slate-500 dark:text-slate-400 text-xs">
                                                                                            {po.subject || '-'} ({Array.isArray(po.items) ? po.items.length : 0} item)
                                                                                        </td>
                                                                                        <td className="py-2 px-3 text-right font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                                                                                            Rp {getPoGrandTotal(po).toLocaleString('id-ID')}
                                                                                        </td>
                                                                                        <td className="py-2 px-3 text-center whitespace-nowrap">
                                                                                            <span
                                                                                                className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                                                                                                    received
                                                                                                        ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                                                                                                        : 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                                                                                                }`}
                                                                                            >
                                                                                                {received ? 'Received (RI)' : (po.status || 'Pending')}
                                                                                            </span>
                                                                                        </td>
                                                                                        <td className="py-2 px-3 text-center whitespace-nowrap space-x-2">
                                                                                            <button
                                                                                                type="button"
                                                                                                onClick={() => setSelectedPoDetail(po)}
                                                                                                className="text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                                                                            >
                                                                                                <Eye className="h-3.5 w-3.5" /> Detail
                                                                                            </button>
                                                                                            <button
                                                                                                type="button"
                                                                                                onClick={() => handlePrintPO(po)}
                                                                                                className="text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                                                                            >
                                                                                                <Printer className="h-3.5 w-3.5" /> Cetak
                                                                                            </button>
                                                                                            {!received && (
                                                                                                <button
                                                                                                    type="button"
                                                                                                    onClick={() => handleOpenEditModal(po)}
                                                                                                    className="text-amber-600 dark:text-amber-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                                                                                >
                                                                                                    <Edit3 className="h-3.5 w-3.5" /> Edit
                                                                                                </button>
                                                                                            )}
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

            {/* MODAL DETAIL PURCHASE ORDER */}
            {selectedPoDetail && (
                <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center z-50 p-4 overflow-y-auto">
                    <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-3xl overflow-hidden border border-slate-200 dark:border-slate-700 my-8">
                        <div className="flex justify-between items-center px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
                            <div>
                                <h3 className="font-bold text-slate-900 dark:text-white text-lg">
                                    Detail Purchase Order — <span className="font-mono text-blue-600 dark:text-blue-400">{selectedPoDetail.po_number}</span>
                                </h3>
                                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                                    Tanggal: {extractCleanDate(selectedPoDetail)} • Supplier: {selectedPoDetail.customer_name || selectedPoDetail.supplier_name}
                                </p>
                            </div>
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => handlePrintPO(selectedPoDetail)}
                                    className="inline-flex items-center gap-1.5 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-600 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
                                >
                                    <Printer className="h-3.5 w-3.5" /> Cetak PO
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setSelectedPoDetail(null)}
                                    className="text-slate-400 hover:text-slate-700 dark:hover:text-white p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 transition cursor-pointer"
                                >
                                    <X className="h-5 w-5" />
                                </button>
                            </div>
                        </div>

                        <div className="p-6 space-y-5">
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800 text-sm">
                                <div>
                                    <span className="text-[11px] text-slate-500 dark:text-slate-400 uppercase font-semibold">Supplier &amp; Alamat</span>
                                    <p className="font-semibold text-slate-900 dark:text-white mt-0.5">{selectedPoDetail.customer_name || selectedPoDetail.supplier_name}</p>
                                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{selectedPoDetail.customer_address || selectedPoDetail.supplier_address || '-'}</p>
                                </div>
                                <div>
                                    <span className="text-[11px] text-slate-500 dark:text-slate-400 uppercase font-semibold">Subjek / Proyek</span>
                                    <p className="text-slate-800 dark:text-slate-200 mt-0.5">{selectedPoDetail.subject || '-'}</p>
                                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Terms: {selectedPoDetail.terms || 'CASH'}</p>
                                </div>
                                <div>
                                    <span className="text-[11px] text-slate-500 dark:text-slate-400 uppercase font-semibold">Grand Total</span>
                                    <p className="text-lg font-extrabold text-blue-600 dark:text-blue-400 mt-0.5">
                                        Rp {getPoGrandTotal(selectedPoDetail).toLocaleString('id-ID')}
                                    </p>
                                </div>
                            </div>

                            <div className="border border-gray-200 dark:border-slate-800 rounded-xl overflow-x-auto">
                                <table className="w-full text-left text-sm">
                                    <thead className="bg-gray-50 dark:bg-slate-950 text-gray-500 dark:text-slate-400 text-xs uppercase border-b border-gray-200 dark:border-slate-800">
                                        <tr>
                                            <th className="p-3">#</th>
                                            <th className="p-3">Part Number</th>
                                            <th className="p-3">Deskripsi</th>
                                            <th className="p-3 text-center">Qty</th>
                                            <th className="p-3 text-right">Harga Satuan</th>
                                            <th className="p-3 text-right">Subtotal</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-gray-200 dark:divide-slate-800">
                                        {(selectedPoDetail.items || []).map((it, i) => {
                                            const qty = Number(it.qty ?? it.quantity ?? 0);
                                            const price = Number(it.unit_price || 0);
                                            return (
                                                <tr key={it.id || i}>
                                                    <td className="p-3 text-slate-400">{i + 1}</td>
                                                    <td className="p-3 font-mono text-xs text-blue-600 dark:text-blue-400">{it.part_number || '-'}</td>
                                                    <td className="p-3 text-slate-900 dark:text-white">{it.description || '-'}</td>
                                                    <td className="p-3 text-center text-slate-600 dark:text-slate-200">{qty} {it.unit || 'PCS'}</td>
                                                    <td className="p-3 text-right text-slate-600 dark:text-slate-300">Rp {price.toLocaleString('id-ID')}</td>
                                                    <td className="p-3 text-right font-semibold text-slate-900 dark:text-white">Rp {(qty * price).toLocaleString('id-ID')}</td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* MODAL INPUT / EDIT PURCHASE ORDER */}
            {isModalOpen && (
                <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center z-50 p-4 overflow-y-auto">
                    <div className="bg-slate-900 rounded-2xl shadow-xl w-full max-w-3xl overflow-hidden border border-slate-700 my-8">
                        <div className="flex justify-between items-center px-6 py-4 border-b border-slate-800 bg-slate-950">
                            <h3 className="font-bold text-white text-lg">
                                {editingPo ? `Edit Purchase Order (${editingPo.po_number})` : 'Input Purchase Order (PO) ke Supplier'}
                            </h3>
                            <button type="button" onClick={handleCloseModal} className="text-slate-400 hover:text-white p-1 rounded-lg transition cursor-pointer"><X className="h-5 w-5" /></button>
                        </div>
                        <form onSubmit={handleSubmitPO} className="p-6 space-y-4">
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                <div>
                                    <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">Nomor PO</label>
                                    <input
                                        type="text"
                                        required
                                        placeholder="Contoh: 26120001"
                                        value={formData.po_number}
                                        onChange={(e) => {
                                            setPoNumberManuallyEdited(true);
                                            setFormData({ ...formData, po_number: e.target.value });
                                        }}
                                        className="w-full px-3 py-2 bg-slate-800 border border-slate-700 text-white rounded-lg text-sm font-mono font-bold"
                                    />
                                </div>
                                <div>
                                    <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">PO Date</label>
                                    <input type="date" required value={formData.date} onChange={(e) => setFormData({ ...formData, date: e.target.value })} className="w-full px-3 py-2 bg-slate-800 border border-slate-700 text-white rounded-lg text-sm" />
                                </div>
                                <div>
                                    <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">Expected Date</label>
                                    <input type="date" value={formData.expected_date} onChange={(e) => setFormData({ ...formData, expected_date: e.target.value })} className="w-full px-3 py-2 bg-slate-800 border border-slate-700 text-white rounded-lg text-sm" />
                                </div>
                            </div>

                            {suppliers.length > 0 && (
                                <div>
                                    <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">Ambil dari Master Supplier (Opsional)</label>
                                    <select
                                        value={formData.supplier_id}
                                        onChange={(e) => handleSelectMasterSupplier(e.target.value)}
                                        className="w-full px-3 py-2 bg-slate-800 border border-slate-700 text-white rounded-lg text-sm cursor-pointer"
                                    >
                                        <option value="">-- Pilih Supplier untuk isi otomatis ({suppliers.length}) --</option>
                                        {suppliers.map((sup) => (
                                            <option key={sup.id} value={sup.id}>
                                                {sup.supplier_name || sup.name}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            )}

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">Nama Supplier / Vendor</label>
                                    <input type="text" required placeholder="Contoh: PT. Sumber Baja Perkasa" value={formData.supplier_name} onChange={(e) => setFormData({ ...formData, supplier_name: e.target.value })} className="w-full px-3 py-2 bg-slate-800 border border-slate-700 text-white rounded-lg text-sm" />
                                </div>
                                <div>
                                    <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">Subjek / Proyek</label>
                                    <input type="text" required placeholder="Contoh: Pengadaan Material" value={formData.subject} onChange={(e) => setFormData({ ...formData, subject: e.target.value })} className="w-full px-3 py-2 bg-slate-800 border border-slate-700 text-white rounded-lg text-sm" />
                                </div>
                            </div>
                            <div>
                                <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">Alamat Supplier</label>
                                <input type="text" required placeholder="Alamat lengkap supplier" value={formData.supplier_address} onChange={(e) => setFormData({ ...formData, supplier_address: e.target.value })} className="w-full px-3 py-2 bg-slate-800 border border-slate-700 text-white rounded-lg text-sm" />
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">Terms (Ketentuan)</label>
                                    <select
                                        value={formData.terms}
                                        onChange={(e) => setFormData({ ...formData, terms: e.target.value })}
                                        className="w-full px-3 py-2 bg-slate-800 border border-slate-700 text-white rounded-lg text-sm"
                                    >
                                        <option value="CASH">CASH</option>
                                        <option value="NET 7">NET 7</option>
                                        <option value="NET 14">NET 14</option>
                                        <option value="NET 21">NET 21</option>
                                        <option value="NET 30">NET 30</option>
                                        <option value="NET 45">NET 45</option>
                                        <option value="NET 60">NET 60</option>
                                        <option value="FOB">FOB</option>
                                    </select>
                                </div>
                                <div>
                                    <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">Ship Via (Pengiriman)</label>
                                    <input type="text" placeholder="Contoh: Kurir Internal, Ekspedisi" value={formData.ship_via} onChange={(e) => setFormData({ ...formData, ship_via: e.target.value })} className="w-full px-3 py-2 bg-slate-800 border border-slate-700 text-white rounded-lg text-sm" />
                                </div>
                            </div>

                            <div className="border-t border-slate-800 pt-4 mt-2">
                                <div className="flex justify-between items-center mb-3">
                                    <h4 className="font-semibold text-sm text-slate-300">Daftar Item / Part Number</h4>
                                    <button type="button" onClick={handleAddItem} className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs px-3 py-1.5 rounded-lg font-medium flex items-center space-x-1 cursor-pointer">
                                        <Plus className="h-3.5 w-3.5" /><span>Tambah Baris Item</span>
                                    </button>
                                </div>
                                <div className="space-y-3">
                                    {formData.items.map((item, index) => (
                                        <div key={index} className="p-4 bg-slate-800/60 border border-slate-700 rounded-xl space-y-3 relative">
                                            <div className="flex justify-between items-center">
                                                <span className="text-xs font-bold text-slate-400">Item #{index + 1}</span>
                                                {formData.items.length > 1 && (
                                                    <button type="button" onClick={() => handleRemoveItem(index)} className="text-rose-400 hover:text-rose-300 p-1 cursor-pointer"><Trash2 className="h-4 w-4" /></button>
                                                )}
                                            </div>
                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                                <div style={{ position: 'relative', zIndex: (formData.items.length - index) * 10 }}>
                                                    <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">Pilih Part Number / Inventory</label>
                                                    <Select
                                                        options={productOptions}
                                                        value={productOptions.find(opt => (opt.db_id && opt.db_id === item.product_id) || opt.part_number === item.part_number) || (item.part_number ? { value: item.part_number, label: item.part_number } : null)}
                                                        onChange={(selectedOption) => {
                                                            setFormData((prev) => {
                                                                const updatedItems = [...prev.items];
                                                                if (selectedOption) {
                                                                    updatedItems[index] = {
                                                                        ...updatedItems[index],
                                                                        product_id: selectedOption.db_id ?? null,
                                                                        part_number: selectedOption.part_number || String(selectedOption.value || ''),
                                                                        description: selectedOption.description || updatedItems[index].description,
                                                                        unit: selectedOption.raw?.unit || updatedItems[index].unit || 'PCS',
                                                                    };
                                                                } else {
                                                                    updatedItems[index] = {
                                                                        ...updatedItems[index],
                                                                        product_id: null,
                                                                        part_number: '',
                                                                        description: '',
                                                                        unit: 'PCS',
                                                                    };
                                                                }
                                                                return { ...prev, items: updatedItems };
                                                            });
                                                        }}
                                                        placeholder="Cari & Pilih Part Number..."
                                                        isSearchable={true}
                                                        isClearable={true}
                                                        className="text-sm"
                                                        styles={{
                                                            control: (provided, state) => ({
                                                                ...provided,
                                                                backgroundColor: '#1e293b',
                                                                borderColor: state.isFocused ? '#3b82f6' : '#334155',
                                                                borderRadius: '0.5rem',
                                                                padding: '2px',
                                                                boxShadow: 'none',
                                                                '&:hover': { borderColor: '#64748b' }
                                                            }),
                                                            menu: (provided) => ({
                                                                ...provided,
                                                                backgroundColor: '#1e293b',
                                                                borderRadius: '0.5rem',
                                                                border: '1px solid #334155',
                                                                boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.5)',
                                                                zIndex: 9999
                                                            }),
                                                            option: (provided, state) => ({
                                                                ...provided,
                                                                backgroundColor: state.isSelected ? '#3b82f6' : state.isFocused ? '#334155' : '#1e293b',
                                                                color: '#ffffff',
                                                                cursor: 'pointer',
                                                                fontSize: '0.875rem',
                                                            }),
                                                            singleValue: (provided) => ({
                                                                ...provided,
                                                                color: '#ffffff',
                                                            }),
                                                            input: (provided) => ({
                                                                ...provided,
                                                                color: '#ffffff',
                                                            }),
                                                            placeholder: (provided) => ({
                                                                ...provided,
                                                                color: '#94a3b8',
                                                            }),
                                                        }}
                                                    />
                                                </div>
                                                <div>
                                                    <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">Deskripsi / Spesifikasi</label>
                                                    <input
                                                        type="text"
                                                        required
                                                        placeholder="Deskripsi barang"
                                                        value={item.description}
                                                        onChange={(e) => handleItemChange(index, 'description', e.target.value)}
                                                        className="w-full px-3 py-2 bg-slate-800 border border-slate-700 text-white rounded-lg text-sm"
                                                    />
                                                </div>
                                            </div>
                                            <div className="grid grid-cols-4 gap-4">
                                                <div>
                                                    <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">Kuantitas (QTY)</label>
                                                    <input type="number" min="0.01" step="any" required value={item.qty} onChange={(e) => handleItemChange(index, 'qty', e.target.value)} className="w-full px-3 py-2 bg-slate-800 border border-slate-700 text-white rounded-lg text-sm" />
                                                </div>
                                                <div>
                                                    <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">Satuan (Unit)</label>
                                                    <select value={item.unit} onChange={(e) => handleItemChange(index, 'unit', e.target.value)} className="w-full px-3 py-2 bg-slate-800 border border-slate-700 text-white rounded-lg text-sm">
                                                        <option value="PCS">PCS</option>
                                                        <option value="KG">KG</option>
                                                        <option value="SET">SET</option>
                                                        <option value="METER">METER</option>
                                                        <option value="LITER">LITER</option>
                                                        <option value="BOX">BOX</option>
                                                        <option value="UNIT">UNIT</option>
                                                    </select>
                                                </div>
                                                <div>
                                                    <label className="block text-xs font-semibold text-slate-400 uppercase mb-1">Harga Satuan (IDR)</label>
                                                    <input type="number" min="0" required placeholder="0" value={item.unit_price} onChange={(e) => handleItemChange(index, 'unit_price', e.target.value)} className="w-full px-3 py-2 bg-slate-800 border border-slate-700 text-white rounded-lg text-sm" />
                                                </div>
                                                <div>
                                                    <label className="block text-xs font-semibold text-emerald-400 uppercase mb-1 text-center">Pajak (T)</label>
                                                    <input
                                                        type="text"
                                                        maxLength="1"
                                                        placeholder="T"
                                                        value={item.tax_code || ''}
                                                        onChange={(e) => handleItemChange(index, 'tax_code', e.target.value)}
                                                        className="w-full px-3 py-2 bg-slate-800 border border-slate-700 text-white rounded-lg text-sm text-center font-bold uppercase placeholder-slate-600 focus:border-emerald-500 outline-none"
                                                    />
                                                </div>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            <div className="bg-slate-800/80 border border-slate-700 p-4 rounded-xl space-y-3">
                                <div className="flex justify-between text-sm">
                                    <span className="text-slate-400 font-medium">Sub Total:</span>
                                    <span className="font-bold text-white">Rp {calculatedSubTotal.toLocaleString('id-ID')}</span>
                                </div>
                                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 border-t border-slate-700 pt-3">
                                    <div className="flex items-center gap-2">
                                        <label className="text-sm font-semibold text-slate-300">PPN (%):</label>
                                        <div className="flex gap-1">
                                            <button type="button" onClick={() => setFormData({ ...formData, tax_percentage: 11 })} className="px-2 py-0.5 text-xs bg-blue-900/60 text-blue-300 border border-blue-700 rounded hover:bg-blue-800 cursor-pointer">11%</button>
                                            <button type="button" onClick={() => setFormData({ ...formData, tax_percentage: 0 })} className="px-2 py-0.5 text-xs bg-slate-700 text-slate-300 rounded hover:bg-slate-600 cursor-pointer">0%</button>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-3 w-full sm:w-auto">
                                        <input
                                            type="number"
                                            min="0"
                                            max="100"
                                            placeholder="0"
                                            value={formData.tax_percentage}
                                            onChange={(e) => setFormData({ ...formData, tax_percentage: e.target.value === '' ? 0 : Number(e.target.value) })}
                                            className="w-20 px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-sm text-center font-bold text-white"
                                        />
                                        <span className="text-sm font-medium text-slate-400 w-32 text-right">
                                            (+ Rp {calculatedTaxAmount.toLocaleString('id-ID')})
                                        </span>
                                    </div>
                                </div>
                                <div className="flex justify-between text-base border-t border-slate-700 pt-3">
                                    <span className="font-bold text-white">Grand Total:</span>
                                    <span className="font-extrabold text-blue-400">Rp {calculatedGrandTotal.toLocaleString('id-ID')}</span>
                                </div>
                            </div>

                            <div className="flex justify-end space-x-3 pt-4 border-t border-slate-800">
                                <button type="button" onClick={handleCloseModal} className="px-4 py-2 border border-slate-700 text-slate-300 rounded-lg text-sm font-medium hover:bg-slate-800 cursor-pointer">Batal</button>
                                <button type="submit" disabled={saving} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-lg text-sm font-medium cursor-pointer">
                                    {saving ? 'Menyimpan...' : (editingPo ? 'Simpan Perubahan' : 'Simpan PO')}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
}