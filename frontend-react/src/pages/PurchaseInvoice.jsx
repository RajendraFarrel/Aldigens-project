import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import api from '../services/api';
import { swalConfirm, swalSuccess, swalError } from '../utils/swal';
import {
    PlusCircle, X, Trash2, Plus, Printer,
    List, History, Calendar, ChevronRight, FileText, FileSpreadsheet,
    Eye, Pencil, Search, Clock, CheckCircle2, ChevronDown, AlertCircle
} from 'lucide-react';
import Pagination from '../components/Pagination';
import usePagination from '../hooks/usePagination';
import logoAldigens from '../../LOGO ALDIGENS2.jpeg';

const PI_STORAGE_KEY = 'aldigens_purchase_invoices';
const PO_STORAGE_KEY = 'aldigens_purchase_orders_v2';
const RI_STORAGE_KEY = 'aldigens_receive_items';
const SUPPLIER_STORAGE_KEY = 'aldigens_suppliers';
const PRODUCT_STORAGE_KEY = 'aldigens_products';

const INACTIVE_INVOICE_STATUSES = ['cancelled', 'canceled', 'batal', 'void', 'rejected'];
const INACTIVE_PO_STATUSES = ['cancelled', 'canceled', 'batal', 'void', 'rejected', 'invoiced', 'billed', 'closed'];
const UNIT_OPTIONS = ['PCS', 'SET', 'UNIT', 'BOX', 'KG', 'LITER', 'METER', 'ROLL', 'PACK', 'LOT', 'EA'];
const NEW_SUPPLIER = '__new__';

const MONTHS_ID = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

const isValidDbId = (id) => {
    const num = Number(id);
    return Number.isInteger(num) && num > 0 && num < 2147483647;
};

const parseTaxPercentage = (val, fallback = 11) => {
    if (val === undefined || val === null || val === '') return fallback;
    const num = Number(val);
    return Number.isNaN(num) ? fallback : Math.max(0, Math.min(100, num));
};

const extractCleanDate = (inv) => {
    const raw = String(inv?.invoice_date || inv?.date || inv?.created_at || '');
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

const formatRupiah = (value) => `Rp ${Math.round(Number(value || 0)).toLocaleString('id-ID')}`;

const isInvoicePaid = (inv) => {
    const st = String(inv?.status || '').toUpperCase();
    return st === 'LUNAS' || st === 'PAID';
};

const isInvoiceInactive = (inv) => {
    const st = String(inv?.status || '').trim().toLowerCase();
    return INACTIVE_INVOICE_STATUSES.includes(st);
};

const extractPoRaw = (inv) => {
    const directRef = String(inv?.po_reference || inv?.purchase_order?.po_number || '').trim();
    if (directRef && directRef !== '-') {
        return directRef.replace(/^\s*Re(?:f|ff)\.?\s*PO\.?(?:\s*No\.?)?\s*:?\s*/i, '').trim();
    }

    const notes = String(inv?.notes || '').trim();
    if (!notes || notes === '-') return '';

    const match = notes.match(/Re(?:f|ff)\.?\s*PO\.?(?:\s*No\.?)?\s*:?\s*([^|,;\n]+)/i);
    if (match && match[1]) {
        const extracted = match[1].trim();
        return extracted === '-' ? '' : extracted;
    }

    if (!/\s/.test(notes)) return notes;
    return '';
};

const normalizePoCode = (val) => {
    const clean = String(val ?? '')
        .replace(/^\s*Re(?:f|ff)\.?\s*PO\.?(?:\s*No\.?)?\s*:?\s*/i, '')
        .trim()
        .toLowerCase();
    if (!clean || clean === '-') return '';
    return clean.replace(/^po[-/\s]+/, '');
};

const extractPoKey = (inv) => normalizePoCode(extractPoRaw(inv));

const generateInvoiceNumber = (dateStr, existingInvoices = []) => {
    const fallbackDate = new Date().toISOString().split('T')[0];
    const match = String(dateStr || fallbackDate).match(/^(\d{4})-(\d{2})/);
    const now = new Date();
    const yy = match ? match[1].slice(2) : String(now.getFullYear()).slice(2);
    const mm = match ? match[2] : String(now.getMonth() + 1).padStart(2, '0');
    const prefix = `PI-${yy}${mm}`;

    let maxSeq = 0;
    existingInvoices.forEach((inv) => {
        [inv?.invoice_number, inv?.supplier_invoice_number].forEach((raw) => {
            const text = String(raw || '').trim().toUpperCase();
            if (text.startsWith(prefix)) {
                const seqPart = text.slice(prefix.length).replace(/^[-/\s]+/, '');
                if (/^\d+$/.test(seqPart)) {
                    maxSeq = Math.max(maxSeq, Number(seqPart));
                }
            }
        });
    });

    return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
};

const buildInvoiceDedupeKey = (inv) => {
    const invNo = String(inv?.supplier_invoice_number || inv?.invoice_number || '').trim().toLowerCase();
    if (invNo && !/^f-\d+\/inv$/i.test(invNo)) {
        return `no:${invNo}`;
    }
    const poKey = extractPoKey(inv);
    const dateKey = extractCleanDate(inv);
    const totalKey = Number(inv?.grand_total || 0);
    if (poKey && totalKey > 0) {
        return `po:${poKey}|date:${dateKey}|total:${totalKey}`;
    }
    return `id:${inv?.id ?? ''}|no:${invNo}`;
};

const mergeAndSortInvoices = (apiList = [], localList = [], trustApi = false) => {
    const map = new Map();
    const localPaidMap = new Map();

    localList.forEach((inv) => {
        if (isInvoicePaid(inv)) {
            localPaidMap.set(buildInvoiceDedupeKey(inv), inv.status);
        }
    });

    apiList.forEach((inv) => {
        const key = buildInvoiceDedupeKey(inv);
        if (!map.has(key)) {
            const preservedPaidStatus = !isInvoicePaid(inv) && localPaidMap.has(key) ? localPaidMap.get(key) : inv.status;
            map.set(key, { ...inv, status: preservedPaidStatus });
        }
    });

    localList.forEach((inv) => {
        if (trustApi && isValidDbId(inv?.id)) return;

        const key = buildInvoiceDedupeKey(inv);
        const poKey = extractPoKey(inv);
        const dateKey = extractCleanDate(inv);
        const totalKey = Number(inv?.grand_total || 0);

        const alreadyExistsByContent =
            poKey &&
            totalKey > 0 &&
            Array.from(map.values()).some(
                (existing) =>
                    extractPoKey(existing) === poKey &&
                    extractCleanDate(existing) === dateKey &&
                    Number(existing?.grand_total || 0) === totalKey
            );

        if (!map.has(key) && !alreadyExistsByContent) {
            map.set(key, inv);
        }
    });

    return Array.from(map.values()).sort((a, b) => {
        const dateA = new Date(extractCleanDate(a) || 0).getTime();
        const dateB = new Date(extractCleanDate(b) || 0).getTime();
        if (dateB !== dateA) return dateB - dateA;
        return Number(b?.id || 0) - Number(a?.id || 0);
    });
};

const normName = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const findSupplierByName = (list, name) => {
    const key = normName(name);
    return key ? list.find((s) => normName(s.supplier_name) === key) : undefined;
};

const getPoSupplierLabel = (po) =>
    po?.supplier?.supplier_name || po?.supplier_name || po?.vendor_name || po?.customer_name || 'Supplier';

const getPoSupplierAddress = (po) =>
    po?.supplier?.address || po?.supplier_address || po?.customer_address || '';

const getItemLineTotal = (item) => {
    const qty = Number(item?.qty ?? item?.quantity ?? 0);
    const price = Number(item?.unit_price ?? item?.price ?? 0);
    const disc = Number(item?.discount ?? item?.discount_percent ?? item?.disc_percent ?? 0);
    const storedAmount = item?.amount != null ? Number(item.amount) : null;
    if (storedAmount != null && !Number.isNaN(storedAmount) && qty * price > 0) {
        return storedAmount;
    }
    return qty * price * (1 - disc / 100);
};

const emptyItem = () => ({ part_number: '', description: '', qty: 1, unit: 'PCS', unit_price: 0, discount: 0 });

const createEmptyForm = (existingInvoices = []) => {
    const today = new Date().toISOString().split('T')[0];
    const due = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    return {
        supplier_id: '',
        new_supplier_name: '',
        new_supplier_address: '',
        invoice_number: generateInvoiceNumber(today, existingInvoices),
        purchase_order_id: '',
        po_reference: '',
        date: today,
        due_date: due,
        tax_percentage: 11,
        items: [emptyItem()],
    };
};

function terbilang(nilai) {
    const angka = Math.round(Math.abs(Number(nilai) || 0));
    if (angka === 0) return 'Nol Rupiah';
    const huruf = ['', 'Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 'Enam', 'Tujuh', 'Delapan', 'Sembilan', 'Sepuluh', 'Sebelas'];
    const bagi = (n) => {
        if (n < 12) return ' ' + huruf[n];
        if (n < 20) return bagi(n - 10) + ' Belas';
        if (n < 100) return bagi(Math.floor(n / 10)) + ' Puluh' + bagi(n % 10);
        if (n < 200) return ' Seratus' + bagi(n - 100);
        if (n < 1000) return bagi(Math.floor(n / 100)) + ' Ratus' + bagi(n % 100);
        if (n < 2000) return ' Seribu' + bagi(n - 1000);
        if (n < 1000000) return bagi(Math.floor(n / 1000)) + ' Ribu' + bagi(n % 1000);
        if (n < 1000000000) return bagi(Math.floor(n / 1000000)) + ' Juta' + bagi(n % 1000000);
        if (n < 1000000000000) return bagi(Math.floor(n / 1000000000)) + ' Miliar' + bagi(n % 1000000000);
        return '';
    };
    return bagi(angka).trim() + ' Rupiah';
}

const PRINT_COMPANY = {
    name: 'PT. ALDIGENS PUTERA PERSADA',
    address: ['Ruko Bekasi Mas Blok C-25', 'Jl. Jend Ahmad Yani, Margajaya', 'Bekasi Selatan - 17141'],
};
const PRINT_DOC_TITLE = 'INVOICE';
const PRINT_PARTY_LABEL = 'Pelanggan';
const PRINT_TERBILANG_LANG = 'en';
const PRINT_SHOW_PAYMENT_INFO = true;
const PRINT_PAYMENT_INFO = { accountName: 'PT. ALDIGENS PUTERA PERSADA', bankName: 'BANK PERMATA', accountNo: '' };
const PRINT_SIGNER = { name: 'KHAFID YUSUF', title: 'Direktur' };

const P_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const P_ONES = [
    '', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven',
    'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
];
const P_TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const P_SCALES = ['', 'thousand', 'million', 'billion', 'trillion'];

const pEsc = (v) =>
    String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pLines = (v) => pEsc(v).replace(/\r?\n/g, '<br/>');
const pFmt = (n) => Number(n || 0).toLocaleString('id-ID', { maximumFractionDigits: 2 });

const pDate = (value) => {
    if (!value) return '-';
    const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return String(value);
    return `${Number(m[3])} ${P_MONTHS[Number(m[2]) - 1]} ${m[1]}`;
};

const pDaysBetween = (a, b) => {
    const d1 = Date.parse(String(a || '').slice(0, 10));
    const d2 = Date.parse(String(b || '').slice(0, 10));
    return Number.isNaN(d1) || Number.isNaN(d2) ? null : Math.round((d2 - d1) / 86400000);
};

const pBelow1000 = (num) => {
    const words = [];
    let n = num;
    if (n >= 100) {
        words.push(`${P_ONES[Math.floor(n / 100)]} hundred`);
        n %= 100;
    }
    if (n >= 20) {
        words.push(P_TENS[Math.floor(n / 10)] + (n % 10 ? `-${P_ONES[n % 10]}` : ''));
    } else if (n > 0) {
        words.push(P_ONES[n]);
    }
    return words.join(' ');
};

const pWords = (value) => {
    let n = Math.floor(Math.abs(Number(value) || 0));
    if (n === 0) return 'Zero Rupiah';
    const chunks = [];
    let scale = 0;
    while (n > 0) {
        const chunk = n % 1000;
        if (chunk) chunks.unshift(`${pBelow1000(chunk)}${P_SCALES[scale] ? ` ${P_SCALES[scale]}` : ''}`);
        n = Math.floor(n / 1000);
        scale += 1;
    }
    const text = chunks.join(' ');
    return `${text.charAt(0).toUpperCase()}${text.slice(1)} Rupiah`;
};

const pTerbilang = (value) => (PRINT_TERBILANG_LANG === 'id' ? terbilang(value) : pWords(value));

const normalizeInvoiceForPrint = (inv = {}) => {
    const rawItems = inv.items || inv.details || inv.lines || [];
    const items = rawItems.map((it) => {
        const qty = Number(it.qty ?? it.quantity ?? 0);
        const price = Number(it.unit_price ?? it.price ?? 0);
        const gross = qty * price;
        const storedAmount = it.amount != null ? Number(it.amount) : null;
        let disc = Number(it.discount ?? it.discount_percent ?? it.disc_percent ?? 0);

        if (disc === 0 && storedAmount != null && gross > 0 && storedAmount < gross) {
            disc = Math.round((1 - storedAmount / gross) * 10000) / 100;
        }

        const total = storedAmount != null ? storedAmount : Number(gross * (1 - disc / 100));

        return {
            code: it.part_number || it.code || '',
            name: it.description || it.name || '',
            unit: it.unit || it.satuan || 'PCS',
            qty,
            price,
            disc,
            total,
        };
    });

    const taxPct = parseTaxPercentage(inv.tax_percentage, 11);
    let subTotal = inv.sub_total ?? inv.subtotal ?? (items.length ? items.reduce((s, i) => s + i.total, 0) : null);
    let tax = inv.tax_amount ?? inv.tax ?? null;
    let grand = inv.grand_total ?? null;
    if (subTotal == null) {
        subTotal = grand != null
            ? (tax != null ? Number(grand) - Number(tax) : Math.round(Number(grand) / (1 + taxPct / 100)))
            : 0;
    }
    if (tax == null) tax = Math.round(Number(subTotal) * (taxPct / 100));
    if (grand == null) grand = Number(subTotal) + Number(tax);

    const invoiceDate = inv.invoice_date || inv.date;
    const days = pDaysBetween(invoiceDate, inv.due_date);
    const refPo = extractPoRaw(inv);

    return {
        number: inv.supplier_invoice_number || inv.invoice_number || '-',
        date: pDate(invoiceDate),
        dueDate: pDate(inv.due_date),
        term: days == null ? 'Net 30' : days > 0 ? `Net ${days}` : 'Tunai',
        refPo: refPo || '-',
        partyName: inv.supplier?.supplier_name || inv.supplier_name || '-',
        partyAddress: inv.supplier?.address || inv.supplier_address || '',
        items,
        subTotal: Number(subTotal),
        tax: Number(tax),
        taxPct,
        grand: Number(grand),
    };
};

function exportPiExcelFile({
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
        { wch: 14 },
        { wch: 10 },
        { wch: 14 },
        { wch: 20 },
        { wch: 22 },
        { wch: 20 },
    ];
    XLSX.utils.book_append_sheet(wb, wsRecap, recapSheetName);

    const detailRows = monthRecords
        .flatMap((rec) =>
            (rec.items || []).map((inv) => {
                const norm = normalizeInvoiceForPrint(inv);
                const cleanDueDate = String(inv?.due_date || '').slice(0, 10) || '-';
                return {
                    'Periode Bulan': rec.label,
                    'Tanggal Invoice': extractCleanDate(inv) || '-',
                    'Jatuh Tempo': cleanDueDate,
                    'No. Invoice': norm.number,
                    Supplier: norm.partyName,
                    'Ref. PO': norm.refPo,
                    'Sub Total (Rp)': Math.round(norm.subTotal),
                    'PPN (%)': norm.taxPct,
                    'PPN (Rp)': Math.round(norm.tax),
                    'Grand Total (Rp)': Math.round(norm.grand),
                    Status: inv.status || 'UNPAID',
                    Catatan: inv.notes || '-',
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
            { wch: 15 },
            { wch: 14 },
            { wch: 18 },
            { wch: 26 },
            { wch: 18 },
            { wch: 18 },
            { wch: 10 },
            { wch: 16 },
            { wch: 18 },
            { wch: 14 },
            { wch: 30 },
        ]
        : [{ wch: 48 }];
    XLSX.utils.book_append_sheet(wb, wsDetail, detailSheetName);

    const itemRows = monthRecords
        .flatMap((rec) =>
            (rec.items || []).flatMap((inv) => {
                const norm = normalizeInvoiceForPrint(inv);
                const cleanDate = extractCleanDate(inv) || '-';
                const statusLabel = inv.status || 'UNPAID';
                return norm.items.map((it) => ({
                    'Periode Bulan': rec.label,
                    'Tanggal Invoice': cleanDate,
                    'No. Invoice': norm.number,
                    Supplier: norm.partyName,
                    'Ref. PO': norm.refPo,
                    'Part Number': it.code || '-',
                    'Deskripsi Barang': it.name || '-',
                    Qty: it.qty,
                    Satuan: it.unit || 'PCS',
                    'Harga Satuan (Rp)': Math.round(it.price),
                    'Disc (%)': it.disc,
                    'Total (Rp)': Math.round(it.total),
                    'Status Invoice': statusLabel,
                }));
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
            { wch: 15 },
            { wch: 18 },
            { wch: 26 },
            { wch: 18 },
            { wch: 20 },
            { wch: 34 },
            { wch: 10 },
            { wch: 10 },
            { wch: 18 },
            { wch: 10 },
            { wch: 18 },
            { wch: 14 },
        ]
        : [{ wch: 48 }];
    XLSX.utils.book_append_sheet(wb, wsItems, itemSheetName);

    XLSX.writeFile(wb, fileName);
}

const PRINT_INVOICE_STYLE = `
    @media screen {
        #aldigens-print-root { display: none !important; }
    }
    @media print {
        @page { size: A4 portrait; margin: 0; }
        body > *:not(#aldigens-print-root) { display: none !important; }
        html, body {
            margin: 0 !important;
            padding: 0 !important;
            background: #fff !important;
            visibility: visible !important;
            height: auto !important;
            overflow: visible !important;
        }
        #aldigens-print-root,
        #aldigens-print-root * {
            visibility: visible !important;
            opacity: 1 !important;
        }
        #aldigens-print-root {
            display: block !important;
            position: static !important;
            width: 100% !important;
            font-family: Arial, Helvetica, sans-serif;
            font-size: 10px;
            color: #000;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
        }
        #aldigens-print-root * { box-sizing: border-box; }
        #aldigens-print-root .page { padding: 10mm 14mm; }
        #aldigens-print-root .script { font-family: 'Comic Sans MS', 'Comic Sans', 'Comic Neue', cursive; }

        #aldigens-print-root .head { display: flex; justify-content: space-between; align-items: flex-start; }
        #aldigens-print-root .logo { width: 62mm; height: auto; display: block; margin-bottom: 2mm; filter: brightness(1.06); }
        #aldigens-print-root .co-name { font-weight: 700; }
        #aldigens-print-root .co-addr { line-height: 1.35; }
        #aldigens-print-root .head-right { text-align: right; padding-top: 9mm; }
        #aldigens-print-root .doc-title { font-size: 17px; font-weight: 700; text-decoration: underline; letter-spacing: .4px; }
        #aldigens-print-root .doc-no { font-size: 12px; font-weight: 700; margin-top: 2px; }

        #aldigens-print-root .party { display: flex; justify-content: space-between; margin-top: 10mm; }
        #aldigens-print-root .party-left { flex: 0 0 56%; line-height: 1.4; }
        #aldigens-print-root .party-left .name { font-weight: 700; margin: 3px 0 7px; }
        #aldigens-print-root .meta { text-align: right; line-height: 2; }

        #aldigens-print-root .items { width: 100%; border-collapse: collapse; table-layout: fixed; margin-top: 2mm; }
        #aldigens-print-root .items th { border: 1px solid #000; padding: 4px; font-weight: 700; text-align: center; background: #ececec; }
        #aldigens-print-root .items td { border-left: 1px solid #000; border-right: 1px solid #000; padding: 1px 5px; vertical-align: top; word-wrap: break-word; }
        #aldigens-print-root .items tr.fill td { border-bottom: 1px solid #000; }
        #aldigens-print-root .items .r { text-align: right; }
        #aldigens-print-root .items .c { text-align: center; }

        #aldigens-print-root .totals { width: 100%; border-collapse: collapse; table-layout: fixed; }
        #aldigens-print-root .totals td { border: 1px solid #000; padding: 3px 8px; height: 6.2mm; }
        #aldigens-print-root .totals tr.last td { height: 9mm; }
        #aldigens-print-root .totals .l { width: 20.5%; text-align: right; }
        #aldigens-print-root .totals .v { width: 21%; text-align: right; }
        #aldigens-print-root .totals .words { width: 58.5%; vertical-align: middle; }
        #aldigens-print-root .totals .strong { font-weight: 700; }

        #aldigens-print-root .pay { margin-top: 3mm; line-height: 1.7; page-break-inside: avoid; }
        #aldigens-print-root .pay table { border-collapse: collapse; }
        #aldigens-print-root .pay td { padding: 2px 6px 2px 0; }
        #aldigens-print-root .sign { margin-top: 10mm; page-break-inside: avoid; }
        #aldigens-print-root .sign .space { height: 22mm; }
        #aldigens-print-root .sign .line { border-top: 1px dashed #000; width: 52mm; margin: 2px 0; }
    }
`;

function buildInvoiceHtml(rawInvoice, { logoUrl = '' } = {}) {
    const d = normalizeInvoiceForPrint(rawInvoice);

    const rows = d.items
        .map(
            (it, idx) => `
                <tr>
                    <td class="c">${idx + 1}</td>
                    <td>${pEsc(it.code)}</td>
                    <td>${pEsc(it.name)}</td>
                    <td class="c">${pFmt(it.qty)}</td>
                    <td class="r">${pFmt(it.price)}</td>
                    <td class="c">${pFmt(it.disc)}</td>
                    <td class="r">${pFmt(it.total)}</td>
                </tr>`
        )
        .join('');

    const fillHeightMm = Math.max(0, 78 - d.items.length * 5);

    const logoTag = logoUrl
        ? `<img class="logo" src="${pEsc(logoUrl)}" alt="PT. Aldigens Putera Persada" onerror="this.style.display='none'" />`
        : '';

    const paymentBlock = PRINT_SHOW_PAYMENT_INFO
        ? `<div class="pay script">
                Mohon Pembayaran dilakukan ke Account kami sbb :
                <table class="script">
                    <tr><td>Nama Account</td><td>: ${pEsc(PRINT_PAYMENT_INFO.accountName)}</td></tr>
                    <tr><td>Nama Bank</td><td>: ${pEsc(PRINT_PAYMENT_INFO.bankName)}</td></tr>
                    <tr><td>Account No</td><td>: ${pEsc(PRINT_PAYMENT_INFO.accountNo || '......................')}</td></tr>
                </table>
            </div>`
        : '';

    return `
<div class="page">
    <div class="head">
        <div class="head-left">
            ${logoTag}
            <div class="co-name">${pEsc(PRINT_COMPANY.name)}</div>
            <div class="co-addr">${PRINT_COMPANY.address.map(pEsc).join('<br/>')}</div>
        </div>
        <div class="head-right">
            <div class="doc-title">${pEsc(PRINT_DOC_TITLE)}</div>
            <div class="doc-no">No. ${pEsc(d.number)}</div>
        </div>
    </div>

    <div class="party">
        <div class="party-left">
            <div>${pEsc(PRINT_PARTY_LABEL)} :</div>
            <div class="name">${pEsc(d.partyName)}</div>
            <div>${pLines(d.partyAddress)}</div>
        </div>
        <div class="meta">
            <div>Tanggal : ${pEsc(d.date)}</div>
            <div>Term Pembayaran : ${pEsc(d.term)}</div>
            <div>Ref. PO : ${pEsc(d.refPo)}</div>
            <div>Mata Uang : Rupiah</div>
        </div>
    </div>

    <table class="items">
        <colgroup>
            <col style="width:5.5%" /><col style="width:29%" /><col style="width:26.5%" />
            <col style="width:6%" /><col style="width:12.5%" /><col style="width:6.5%" /><col style="width:14%" />
        </colgroup>
        <thead>
            <tr><th>No.</th><th>Kode Barang</th><th>Nama Barang</th><th>Qty</th><th>Harga @</th><th>Disc %</th><th>Total</th></tr>
        </thead>
        <tbody>
            ${rows}
            <tr class="fill"><td style="height:${fillHeightMm}mm"></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
        </tbody>
    </table>

    <table class="totals">
        <tr><td class="words"></td><td class="l">Sub Total :</td><td class="v">${pFmt(d.subTotal)}</td></tr>
        <tr><td class="words"></td><td class="l">PPN ${pEsc(d.taxPct)} % :</td><td class="v">${pFmt(d.tax)}</td></tr>
        <tr class="last"><td class="words">${pEsc(pTerbilang(d.grand))}</td><td class="l strong">TOTAL :</td><td class="v">${pFmt(d.grand)}</td></tr>
    </table>

    ${paymentBlock}

    <div class="sign script">
        <div>${pEsc(PRINT_COMPANY.name)}</div>
        <div class="space"></div>
        <div>${pEsc(PRINT_SIGNER.name)}</div>
        <div class="line"></div>
        <div>${pEsc(PRINT_SIGNER.title)}</div>
    </div>
</div>`;
}

function cleanupBlockingOverlays() {
    document.querySelectorAll('.swal2-container').forEach((el) => el.remove());
    document.body.classList.remove('swal2-shown', 'swal2-height-auto', 'swal2-no-backdrop');
    document.body.style.overflow = '';
    document.body.style.paddingRight = '';
}

function printInvoiceDocument(invoice, logoUrl) {
    cleanupBlockingOverlays();

    let printRoot = document.getElementById('aldigens-print-root');
    if (!printRoot) {
        printRoot = document.createElement('div');
        printRoot.id = 'aldigens-print-root';
        printRoot.setAttribute('data-gramm', 'false');
        printRoot.setAttribute('data-gramm_editor', 'false');
        document.body.appendChild(printRoot);
    }

    printRoot.innerHTML = buildInvoiceHtml(invoice, { logoUrl });

    const disabledRules = [];
    const disablePrintRules = (rules) => {
        for (const rule of Array.from(rules || [])) {
            if (rule.type === CSSRule.MEDIA_RULE && rule.conditionText?.includes('print')) {
                disabledRules.push({ rule, media: rule.media.mediaText });
                rule.media.mediaText = 'not all';
            } else if (rule.cssRules) {
                disablePrintRules(rule.cssRules);
            }
        }
    };

    for (const sheet of Array.from(document.styleSheets)) {
        if (sheet.ownerNode?.id === 'aldigens-print-style') continue;
        try {
            disablePrintRules(sheet.cssRules);
        } catch {
            // abaikan stylesheet cross-origin
        }
    }

    let styleEl = document.getElementById('aldigens-print-style');
    if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = 'aldigens-print-style';
        document.head.appendChild(styleEl);
    }
    styleEl.textContent = PRINT_INVOICE_STYLE;

    const restore = () => {
        disabledRules.forEach(({ rule, media }) => {
            rule.media.mediaText = media;
        });
        window.removeEventListener('afterprint', restore);
    };
    window.addEventListener('afterprint', restore);

    let printed = false;
    const triggerPrint = () => {
        if (printed) return;
        printed = true;
        window.print();
    };

    const img = printRoot.querySelector('img.logo');
    if (img && !img.complete) {
        img.onload = triggerPrint;
        img.onerror = triggerPrint;
        setTimeout(triggerPrint, 300);
    } else {
        requestAnimationFrame(triggerPrint);
    }
}

function PartNumberSelect({ value, options, onChangeCode, onSelectProduct }) {
    const [open, setOpen] = useState(false);
    const wrapperRef = useRef(null);

    useEffect(() => {
        const handleOutside = (e) => {
            if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
                setOpen(false);
            }
        };
        document.addEventListener('mousedown', handleOutside);
        return () => document.removeEventListener('mousedown', handleOutside);
    }, []);

    const filteredOptions = useMemo(() => {
        const q = String(value || '').trim().toLowerCase();
        if (!q) return options.slice(0, 40);
        return options
            .filter(
                (opt) =>
                    opt.part_number.toLowerCase().includes(q) ||
                    opt.description.toLowerCase().includes(q)
            )
            .slice(0, 40);
    }, [options, value]);

    return (
        <div ref={wrapperRef} className="relative">
            <div className="relative flex items-center">
                <input
                    type="text"
                    value={value}
                    onFocus={() => setOpen(true)}
                    onChange={(e) => {
                        onChangeCode(e.target.value);
                        setOpen(true);
                    }}
                    onKeyDown={(e) => {
                        if (e.key === 'Escape') setOpen(false);
                        if (e.key === 'Enter' && open) {
                            e.preventDefault();
                            setOpen(false);
                        }
                    }}
                    placeholder="Cari part number / nama barang..."
                    className="w-full pl-3 pr-9 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-slate-100 rounded-lg text-sm focus:outline-none focus:border-blue-500"
                />
                <button
                    type="button"
                    onClick={() => setOpen((prev) => !prev)}
                    className="absolute right-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 cursor-pointer"
                    tabIndex={-1}
                >
                    <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} />
                </button>
            </div>

            {open && (
                <div className="absolute left-0 right-0 mt-1 max-h-52 overflow-y-auto bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600 rounded-lg shadow-xl z-40">
                    {filteredOptions.length > 0 ? (
                        filteredOptions.map((opt) => (
                            <button
                                key={`${opt.part_number}|${opt.description}`}
                                type="button"
                                onMouseDown={(e) => {
                                    e.preventDefault();
                                    onSelectProduct(opt);
                                    setOpen(false);
                                }}
                                className="w-full text-left px-3 py-2 text-sm hover:bg-blue-50 dark:hover:bg-slate-700 transition border-b border-slate-100 dark:border-slate-700/60 last:border-b-0 cursor-pointer"
                            >
                                <div className="flex justify-between items-center gap-2">
                                    <span className="font-mono font-semibold text-blue-600 dark:text-blue-400 text-xs">
                                        {opt.part_number || '-'}
                                    </span>
                                    <span className="text-[11px] text-slate-400">
                                        {opt.unit || 'PCS'}
                                    </span>
                                </div>
                                <div className="text-slate-700 dark:text-slate-200 text-xs truncate">
                                    {opt.description}
                                </div>
                            </button>
                        ))
                    ) : (
                        <div className="px-3 py-2.5 text-xs text-slate-400">
                            Tidak ditemukan di master barang. Tetap bisa diketik manual.
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

export default function PurchaseInvoice() {
    const currentYear = new Date().getFullYear();
    const currentMonth = new Date().getMonth() + 1;

    const [invoices, setInvoices] = useState(() => {
        try {
            const saved = JSON.parse(localStorage.getItem(PI_STORAGE_KEY) || '[]');
            return Array.isArray(saved) ? mergeAndSortInvoices([], saved) : [];
        } catch {
            return [];
        }
    });
    const [purchaseOrders, setPurchaseOrders] = useState(() => {
        try {
            const saved = JSON.parse(localStorage.getItem(PO_STORAGE_KEY) || localStorage.getItem('aldigens_purchase_orders') || '[]');
            return Array.isArray(saved) ? saved : [];
        } catch {
            return [];
        }
    });
    const [receiveItems, setReceiveItems] = useState(() => {
        try {
            const saved = JSON.parse(localStorage.getItem(RI_STORAGE_KEY) || '[]');
            return Array.isArray(saved) ? saved : [];
        } catch {
            return [];
        }
    });
    const [suppliers, setSuppliers] = useState(() => {
        try {
            const saved = JSON.parse(localStorage.getItem(SUPPLIER_STORAGE_KEY) || '[]');
            return Array.isArray(saved) ? saved : [];
        } catch {
            return [];
        }
    });
    const [masterProducts, setMasterProducts] = useState(() => {
        try {
            const saved = JSON.parse(localStorage.getItem(PRODUCT_STORAGE_KEY) || '[]');
            return Array.isArray(saved) ? saved : [];
        } catch {
            return [];
        }
    });
    const [loading, setLoading] = useState(false);
    const [exporting, setExporting] = useState(false);

    const [activeTab, setActiveTab] = useState('list');
    const [monthFilter, setMonthFilter] = useState('ALL');
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedHistoryYear, setSelectedHistoryYear] = useState(currentYear);
    const [expandedHistoryMonthKey, setExpandedHistoryMonthKey] = useState(null);

    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingInvoice, setEditingInvoice] = useState(null);
    const [isManualInvNumber, setIsManualInvNumber] = useState(false);
    const [detailInvoice, setDetailInvoice] = useState(null);
    const [formData, setFormData] = useState(() => createEmptyForm([]));

    // Cross-reference status Receive Item (RI) untuk setiap PO
    const receivedPoRefs = useMemo(() => {
        const ids = new Set();
        const codes = new Set();

        receiveItems.forEach((ri) => {
            const poId = Number(ri?.purchase_order_id || ri?.po_id || 0);
            if (poId > 0) ids.add(poId);

            [ri?.po_number, ri?.po_reference, ri?.purchase_order?.po_number].forEach((ref) => {
                const normalized = normalizePoCode(ref);
                if (normalized) codes.add(normalized);
            });

            const extracted = extractPoKey(ri);
            if (extracted) codes.add(extracted);
        });

        return { ids, codes };
    }, [receiveItems]);

    const getPoReceiveStatus = (po) => {
        const poId = Number(po?.id || 0);
        const poNoCode = normalizePoCode(po?.po_number);
        const custPoCode = normalizePoCode(po?.customer_po_number);
        const statusLower = String(po?.status || '').trim().toLowerCase();

        if (
            (poId > 0 && receivedPoRefs.ids.has(poId)) ||
            (poNoCode && receivedPoRefs.codes.has(poNoCode)) ||
            (custPoCode && receivedPoRefs.codes.has(custPoCode)) ||
            statusLower.includes('received') ||
            statusLower.includes('diterima') ||
            statusLower.includes('completed') ||
            statusLower.includes('selesai')
        ) {
            return { received: true, label: '[Received (RI)]' };
        }
        if (statusLower.includes('partial') || statusLower.includes('sebagian')) {
            return { received: false, label: '[Partial (RI)]' };
        }
        return {
            received: false,
            label: po?.status ? `[${po.status}]` : '[Belum RI]',
        };
    };

    // Opsi barang gabungan dari Master Barang + riwayat PO/Invoice (agar selalu kaya pilihan)
    const productOptions = useMemo(() => {
        const map = new Map();

        const register = (item) => {
            const partNumber = String(item?.part_number || item?.product_code || item?.code || item?.sku || '').trim();
            const description = String(item?.description || item?.product_name || item?.item_name || item?.name || '').trim();
            if (!partNumber && !description) return;
            const key = `${partNumber.toLowerCase()}|${description.toLowerCase()}`;
            if (map.has(key)) return;
            map.set(key, {
                part_number: partNumber,
                description: description || partNumber,
                unit: String(item?.unit || item?.satuan || item?.uom || 'PCS').toUpperCase(),
                unit_price: Number(item?.purchase_price ?? item?.unit_price ?? item?.price ?? item?.cost ?? 0),
            });
        };

        masterProducts.forEach(register);
        purchaseOrders.forEach((po) => {
            (po?.items || po?.details || po?.product_items || []).forEach(register);
        });
        invoices.forEach((inv) => {
            (inv?.items || inv?.details || inv?.lines || []).forEach(register);
        });

        return Array.from(map.values()).sort((a, b) =>
            (a.part_number || a.description).localeCompare(b.part_number || b.description)
        );
    }, [masterProducts, purchaseOrders, invoices]);

    // Filter PO aktif & belum memiliki Purchase Invoice aktif (kecuali PO milik invoice yang sedang diedit)
    const availablePOs = useMemo(() => {
        const usedPoIds = new Set();
        const usedPoCodes = new Set();

        invoices.forEach((inv) => {
            if (isInvoiceInactive(inv)) return;
            if (editingInvoice && String(inv.id) === String(editingInvoice.id)) return;

            const poId = Number(inv?.purchase_order_id || 0);
            if (poId > 0) usedPoIds.add(poId);

            const poCode = extractPoKey(inv);
            if (poCode) usedPoCodes.add(poCode);

            const relPoCode = normalizePoCode(inv?.purchase_order?.po_number);
            if (relPoCode) usedPoCodes.add(relPoCode);
        });

        const editingPoId = Number(editingInvoice?.purchase_order_id || 0);
        const editingPoCode = extractPoKey(editingInvoice);

        const filtered = purchaseOrders.filter((po) => {
            const poId = Number(po?.id || 0);
            const poNoCode = normalizePoCode(po?.po_number);
            const custPoCode = normalizePoCode(po?.customer_po_number);

            const isEditingOwnPo =
                editingInvoice &&
                ((editingPoId > 0 && poId === editingPoId) ||
                    (editingPoCode && (poNoCode === editingPoCode || custPoCode === editingPoCode)));

            if (isEditingOwnPo) return true;

            const poStatus = String(po?.status || '').trim().toLowerCase();
            if (INACTIVE_PO_STATUSES.includes(poStatus)) return false;
            if (poId > 0 && usedPoIds.has(poId)) return false;
            if (poNoCode && usedPoCodes.has(poNoCode)) return false;
            if (custPoCode && usedPoCodes.has(custPoCode)) return false;

            return true;
        });

        return filtered.sort((a, b) => {
            const dateA = new Date(a?.po_date || a?.order_date || a?.date || a?.created_at || 0).getTime();
            const dateB = new Date(b?.po_date || b?.order_date || b?.date || b?.created_at || 0).getTime();
            if (dateB !== dateA) return dateB - dateA;
            return Number(b?.id || 0) - Number(a?.id || 0);
        });
    }, [purchaseOrders, invoices, editingInvoice]);

    const availableMonthOptions = useMemo(() => {
        const set = new Set();
        invoices.forEach((inv) => {
            const ym = extractYearMonth(extractCleanDate(inv));
            if (ym) set.add(ym.key);
        });
        return Array.from(set).sort((a, b) => b.localeCompare(a));
    }, [invoices]);

    const monthFilteredInvoices = useMemo(() => {
        if (monthFilter === 'ALL') return invoices;
        return invoices.filter((inv) => extractYearMonth(extractCleanDate(inv))?.key === monthFilter);
    }, [invoices, monthFilter]);

    const filteredInvoices = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        if (!q) return monthFilteredInvoices;
        return monthFilteredInvoices.filter((inv) => {
            const invNo = String(inv?.invoice_number || inv?.supplier_invoice_number || '').toLowerCase();
            const supName = String(inv?.supplier?.supplier_name || inv?.supplier_name || '').toLowerCase();
            const poRef = extractPoRaw(inv).toLowerCase();
            const notes = String(inv?.notes || '').toLowerCase();
            return invNo.includes(q) || supName.includes(q) || poRef.includes(q) || notes.includes(q);
        });
    }, [monthFilteredInvoices, searchQuery]);

    const kpiStats = useMemo(() => {
        const active = monthFilteredInvoices.filter((inv) => !isInvoiceInactive(inv));
        const unpaidItems = active.filter((inv) => !isInvoicePaid(inv));
        const paidItems = active.filter((inv) => isInvoicePaid(inv));
        const unpaidTotal = unpaidItems.reduce((sum, inv) => sum + Number(inv.grand_total || 0), 0);
        const paidTotal = paidItems.reduce((sum, inv) => sum + Number(inv.grand_total || 0), 0);
        return {
            totalCount: active.length,
            unpaidCount: unpaidItems.length,
            paidCount: paidItems.length,
            unpaidTotal,
            paidTotal,
            grandTotal: unpaidTotal + paidTotal,
        };
    }, [monthFilteredInvoices]);

    const pagination = usePagination(filteredInvoices, 10);

    const availableYears = useMemo(() => {
        const years = new Set([currentYear]);
        invoices.forEach((inv) => {
            const ym = extractYearMonth(extractCleanDate(inv));
            if (ym) years.add(ym.year);
        });
        return Array.from(years).sort((a, b) => b - a);
    }, [invoices, currentYear]);

    const monthlyHistoryRecords = useMemo(() => {
        const maxMonth = selectedHistoryYear === currentYear ? currentMonth : 12;
        const grouped = new Map();

        invoices.forEach((inv) => {
            const ym = extractYearMonth(extractCleanDate(inv));
            if (!ym || ym.year !== selectedHistoryYear) return;
            if (!grouped.has(ym.key)) grouped.set(ym.key, []);
            grouped.get(ym.key).push(inv);
        });

        const records = [];
        for (let m = maxMonth; m >= 1; m -= 1) {
            const key = `${selectedHistoryYear}-${String(m).padStart(2, '0')}`;
            const list = grouped.get(key) || [];
            const paidItems = list.filter(isInvoicePaid);
            const paidCount = paidItems.length;
            const totalAmount = list.reduce((sum, inv) => sum + Number(inv.grand_total || 0), 0);
            const paidAmount = paidItems.reduce((sum, inv) => sum + Number(inv.grand_total || 0), 0);
            const unpaidAmount = totalAmount - paidAmount;

            records.push({
                key,
                month: m,
                year: selectedHistoryYear,
                label: `${MONTHS_ID[m - 1]} ${selectedHistoryYear}`,
                isPastMonth: selectedHistoryYear < currentYear || m < currentMonth,
                items: list,
                totalInv: list.length,
                paidCount,
                unpaidCount: list.length - paidCount,
                paidAmount,
                unpaidAmount,
                totalAmount,
            });
        }
        return records;
    }, [invoices, selectedHistoryYear, currentYear, currentMonth]);

    const formTotals = useMemo(() => {
        const subTotal = Math.round(
            formData.items.reduce((sum, item) => {
                const qty = Number(item.qty || 0);
                const price = Number(item.unit_price || 0);
                const disc = Number(item.discount || 0);
                return sum + qty * price * (1 - disc / 100);
            }, 0)
        );
        const taxPct = parseTaxPercentage(formData.tax_percentage, 0);
        const taxAmount = Math.round(subTotal * (taxPct / 100));
        return {
            subTotal,
            taxPct,
            taxAmount,
            grandTotal: subTotal + taxAmount,
        };
    }, [formData.items, formData.tax_percentage]);

    const selectedPoInfo = useMemo(() => {
        if (!formData.po_reference && !formData.purchase_order_id) return null;
        const target = normalizePoCode(formData.po_reference);
        const matched = purchaseOrders.find(
            (po) =>
                (formData.purchase_order_id && String(po.id) === String(formData.purchase_order_id)) ||
                (target && (normalizePoCode(po.po_number) === target || normalizePoCode(po.customer_po_number) === target))
        );
        if (!matched) return null;
        return { po: matched, status: getPoReceiveStatus(matched) };
    }, [formData.po_reference, formData.purchase_order_id, purchaseOrders, receivedPoRefs]);

    useEffect(() => {
        cleanupBlockingOverlays();
        fetchInvoices();
        fetchPurchaseOrders();
        fetchReceiveItems();
        fetchSuppliers();
        fetchProducts();
    }, []);

    const fetchInvoices = async () => {
        if (invoices.length === 0) setLoading(true);
        try {
            const response = await api.get('/purchase-invoices').catch(() => null);
            const raw = response?.data?.data?.data ?? response?.data?.data ?? response?.data;
            const localData = JSON.parse(localStorage.getItem(PI_STORAGE_KEY) || '[]');
            const safeLocal = Array.isArray(localData) ? localData : [];

            if (Array.isArray(raw)) {
                const merged = mergeAndSortInvoices(raw, safeLocal, true);
                setInvoices(merged);
                localStorage.setItem(PI_STORAGE_KEY, JSON.stringify(merged));
            } else {
                setInvoices(mergeAndSortInvoices([], safeLocal, false));
            }
        } catch {
            const localData = JSON.parse(localStorage.getItem(PI_STORAGE_KEY) || '[]');
            setInvoices(mergeAndSortInvoices([], Array.isArray(localData) ? localData : [], false));
        } finally {
            setLoading(false);
        }
    };

    const fetchPurchaseOrders = async () => {
        const dedupePOs = (list) => {
            const map = new Map();
            list.forEach((po) => {
                if (!po || typeof po !== 'object') return;
                const codeKey = normalizePoCode(po.po_number || po.customer_po_number);
                const key = codeKey ? `po:${codeKey}` : `id:${po.id}`;
                if (!map.has(key) || (isValidDbId(po.id) && !isValidDbId(map.get(key)?.id))) {
                    map.set(key, po);
                }
            });
            return Array.from(map.values());
        };

        try {
            const response = await api.get('/purchase-orders').catch(() => null);
            const raw = response?.data?.data?.data ?? response?.data?.data ?? response?.data;
            if (Array.isArray(raw)) {
                const syncedPOs = dedupePOs(raw);
                setPurchaseOrders(syncedPOs);
                localStorage.setItem(PO_STORAGE_KEY, JSON.stringify(syncedPOs));
                return;
            }
        } catch { /* abaikan, fallback lokal */ }

        const possibleKeys = [PO_STORAGE_KEY, 'aldigens_purchase_orders', 'purchase_orders', 'po_list'];
        let localPOs = [];
        possibleKeys.forEach((key) => {
            const stored = localStorage.getItem(key);
            if (stored) {
                try {
                    const parsed = JSON.parse(stored);
                    if (Array.isArray(parsed)) localPOs = [...localPOs, ...parsed];
                } catch { /* abaikan */ }
            }
        });
        setPurchaseOrders(dedupePOs(localPOs));
    };

    const fetchReceiveItems = async () => {
        try {
            const response = await api.get('/receive-items').catch(() => null);
            const raw = response?.data?.data?.data ?? response?.data?.data ?? response?.data;
            if (Array.isArray(raw)) {
                setReceiveItems(raw);
                localStorage.setItem(RI_STORAGE_KEY, JSON.stringify(raw));
                return;
            }
        } catch { /* abaikan */ }

        try {
            const localRI = JSON.parse(localStorage.getItem(RI_STORAGE_KEY) || '[]');
            setReceiveItems(Array.isArray(localRI) ? localRI : []);
        } catch { /* abaikan */ }
    };

    const fetchSuppliers = async () => {
        try {
            const response = await api.get('/suppliers').catch(() => null);
            const raw = response?.data?.data?.data ?? response?.data?.data ?? response?.data;
            if (Array.isArray(raw) && raw.length > 0) {
                setSuppliers(raw);
                localStorage.setItem(SUPPLIER_STORAGE_KEY, JSON.stringify(raw));
                return raw;
            }
        } catch { /* abaikan */ }

        const localSuppliers = JSON.parse(localStorage.getItem(SUPPLIER_STORAGE_KEY) || '[]');
        setSuppliers(Array.isArray(localSuppliers) ? localSuppliers : []);
        return Array.isArray(localSuppliers) ? localSuppliers : [];
    };

    const fetchProducts = async () => {
        try {
            const response = await api.get('/products').catch(() => null);
            const raw = response?.data?.data?.data ?? response?.data?.data ?? response?.data;
            if (Array.isArray(raw) && raw.length > 0) {
                setMasterProducts(raw);
                localStorage.setItem(PRODUCT_STORAGE_KEY, JSON.stringify(raw));
                return;
            }
        } catch { /* abaikan */ }

        try {
            const localProd = JSON.parse(
                localStorage.getItem(PRODUCT_STORAGE_KEY) || localStorage.getItem('aldigens_items') || '[]'
            );
            setMasterProducts(Array.isArray(localProd) ? localProd : []);
        } catch { /* abaikan */ }
    };

    const registerSupplier = async (name, address) => {
        const latest = await fetchSuppliers();
        const existing = findSupplierByName(latest, name);
        if (existing) return existing.id;

        const maxNo = latest.reduce((max, s) => {
            const m = String(s.supplier_code || '').match(/(\d+)$/);
            return m ? Math.max(max, Number(m[1])) : max;
        }, 0);
        const codes = [`SUP-${String(maxNo + 1).padStart(3, '0')}`, `SUP-${String(Date.now()).slice(-6)}`];

        for (const code of codes) {
            try {
                const res = await api.post('/suppliers', {
                    supplier_code: code,
                    supplier_name: name,
                    address: address || null,
                    status: 'AKTIF',
                });
                const created = res?.data?.data ?? res?.data;
                await fetchSuppliers();
                return created?.id;
            } catch {
                // coba kode berikutnya
            }
        }

        const localNew = {
            id: Date.now(),
            supplier_code: codes[1],
            supplier_name: name,
            address: address || '',
            status: 'AKTIF',
        };
        const updatedSuppliers = [localNew, ...latest];
        setSuppliers(updatedSuppliers);
        localStorage.setItem(SUPPLIER_STORAGE_KEY, JSON.stringify(updatedSuppliers));
        return localNew.id;
    };

    const hydrateInvoiceRecord = async (inv) => {
        const hasItems = Array.isArray(inv?.items || inv?.details || inv?.lines) &&
            (inv?.items || inv?.details || inv?.lines).length > 0;
        if (!hasItems && isValidDbId(inv?.id)) {
            const res = await api.get(`/purchase-invoices/${inv.id}`).catch(() => null);
            const full = res?.data?.data ?? res?.data;
            if (full && typeof full === 'object' && !Array.isArray(full)) {
                return { ...inv, ...full };
            }
        }
        return inv;
    };

    const hydrateInvoicesForExport = async (monthRecords) => {
        return Promise.all(
            monthRecords.map(async (rec) => {
                const hydratedItems = await Promise.all(
                    (rec.items || []).map((inv) => hydrateInvoiceRecord(inv))
                );
                return { ...rec, items: hydratedItems };
            })
        );
    };

    const handleExportYearlyExcel = async () => {
        if (exporting) return;
        setExporting(true);
        try {
            const hydratedRecords = await hydrateInvoicesForExport(monthlyHistoryRecords);

            const recapRows = hydratedRecords.map((rec) => ({
                'Periode Bulan': rec.label,
                'Status Periode': rec.isPastMonth ? 'Arsip Bulan Lalu' : 'Bulan Berjalan',
                'Total Invoice': rec.totalInv,
                Lunas: rec.paidCount,
                'Belum Lunas': rec.unpaidCount,
                'Total Lunas (Rp)': Math.round(rec.paidAmount),
                'Total Belum Lunas (Rp)': Math.round(rec.unpaidAmount),
                'Total Tagihan (Rp)': Math.round(rec.totalAmount),
            }));

            const totalInv = hydratedRecords.reduce((sum, r) => sum + r.totalInv, 0);
            const totalPaidCount = hydratedRecords.reduce((sum, r) => sum + r.paidCount, 0);
            const totalUnpaidCount = hydratedRecords.reduce((sum, r) => sum + r.unpaidCount, 0);
            const totalPaidAmount = hydratedRecords.reduce((sum, r) => sum + r.paidAmount, 0);
            const totalUnpaidAmount = hydratedRecords.reduce((sum, r) => sum + r.unpaidAmount, 0);
            const totalAmount = hydratedRecords.reduce((sum, r) => sum + r.totalAmount, 0);

            recapRows.push({
                'Periode Bulan': `TOTAL ${selectedHistoryYear}`,
                'Status Periode': '-',
                'Total Invoice': totalInv,
                Lunas: totalPaidCount,
                'Belum Lunas': totalUnpaidCount,
                'Total Lunas (Rp)': Math.round(totalPaidAmount),
                'Total Belum Lunas (Rp)': Math.round(totalUnpaidAmount),
                'Total Tagihan (Rp)': Math.round(totalAmount),
            });

            exportPiExcelFile({
                fileName: `Rekap_Purchase_Invoice_${selectedHistoryYear}.xlsx`,
                recapSheetName: `Rekap ${selectedHistoryYear}`,
                detailSheetName: `Rincian PI ${selectedHistoryYear}`,
                itemSheetName: `Detail Item ${selectedHistoryYear}`,
                recapRows,
                monthRecords: hydratedRecords,
                emptyText: `Belum ada data Purchase Invoice di tahun ${selectedHistoryYear}.`,
            });

            swalSuccess('Berhasil', `Rekap Excel tahun ${selectedHistoryYear} berhasil diunduh!`);
        } catch (err) {
            console.error('Gagal export Excel PI:', err);
            swalError('Gagal Export Excel', err.message || 'Terjadi kesalahan saat membuat file Excel.');
        } finally {
            setExporting(false);
        }
    };

    const handleExportMonthExcel = async (rec) => {
        if (!rec || exporting) return;
        setExporting(true);
        try {
            const [hydratedRec] = await hydrateInvoicesForExport([rec]);

            const recapRows = [{
                'Periode Bulan': hydratedRec.label,
                'Status Periode': hydratedRec.isPastMonth ? 'Arsip Bulan Lalu' : 'Bulan Berjalan',
                'Total Invoice': hydratedRec.totalInv,
                Lunas: hydratedRec.paidCount,
                'Belum Lunas': hydratedRec.unpaidCount,
                'Total Lunas (Rp)': Math.round(hydratedRec.paidAmount),
                'Total Belum Lunas (Rp)': Math.round(hydratedRec.unpaidAmount),
                'Total Tagihan (Rp)': Math.round(hydratedRec.totalAmount),
            }];

            const safeLabel = String(hydratedRec.label).replace(/\s+/g, '_');
            exportPiExcelFile({
                fileName: `Purchase_Invoice_${safeLabel}.xlsx`,
                recapSheetName: 'Rekap',
                detailSheetName: 'Rincian PI',
                itemSheetName: 'Detail Item',
                recapRows,
                monthRecords: [hydratedRec],
                emptyText: `Belum ada data Purchase Invoice pada bulan ${hydratedRec.label}.`,
            });

            swalSuccess('Berhasil', `Excel ${hydratedRec.label} berhasil diunduh!`);
        } catch (err) {
            console.error('Gagal export Excel PI bulanan:', err);
            swalError('Gagal Export Excel', err.message || 'Terjadi kesalahan saat membuat file Excel.');
        } finally {
            setExporting(false);
        }
    };

    const openCreateModal = () => {
        setEditingInvoice(null);
        setIsManualInvNumber(false);
        setFormData(createEmptyForm(invoices));
        fetchInvoices();
        fetchPurchaseOrders();
        fetchReceiveItems();
        fetchSuppliers();
        fetchProducts();
        setIsModalOpen(true);
    };

    const openDetailModal = async (inv) => {
        setDetailInvoice(inv);
        const full = await hydrateInvoiceRecord(inv);
        setDetailInvoice(full);
    };

    const openEditModal = async (inv) => {
        if (isInvoicePaid(inv)) {
            swalError('Tidak Bisa Diedit', 'Invoice yang sudah berstatus Lunas tidak dapat diubah.');
            return;
        }
        const full = await hydrateInvoiceRecord(inv);
        const rawItems = full.items || full.details || full.lines || [];
        const formattedItems = rawItems.length > 0
            ? rawItems.map((it) => ({
                part_number: it.part_number || it.code || '',
                description: it.description || it.name || '',
                qty: Number(it.qty ?? it.quantity ?? 1),
                unit: String(it.unit || it.satuan || 'PCS').toUpperCase(),
                unit_price: Number(it.unit_price ?? it.price ?? 0),
                discount: Number(it.discount ?? it.discount_percent ?? it.disc_percent ?? 0),
            }))
            : [emptyItem()];

        const invDate = extractCleanDate(full) || new Date().toISOString().split('T')[0];
        const dueDate = String(full.due_date || '').slice(0, 10) || invDate;
        const supName = full.supplier?.supplier_name || full.supplier_name || '';
        const matchedSup =
            (full.supplier_id && suppliers.find((s) => String(s.id) === String(full.supplier_id))) ||
            findSupplierByName(suppliers, supName);

        setDetailInvoice(null);
        setEditingInvoice(full);
        setIsManualInvNumber(true);
        setFormData({
            supplier_id: matchedSup ? String(matchedSup.id) : (full.supplier_id ? String(full.supplier_id) : ''),
            new_supplier_name: matchedSup ? '' : supName,
            new_supplier_address: matchedSup ? '' : (full.supplier?.address || full.supplier_address || ''),
            invoice_number: full.invoice_number || full.supplier_invoice_number || '',
            purchase_order_id: isValidDbId(full.purchase_order_id) ? String(full.purchase_order_id) : '',
            po_reference: extractPoRaw(full),
            date: invDate,
            due_date: dueDate < invDate ? invDate : dueDate,
            tax_percentage: parseTaxPercentage(full.tax_percentage, 11),
            items: formattedItems,
        });
        fetchPurchaseOrders();
        fetchReceiveItems();
        fetchSuppliers();
        fetchProducts();
        setIsModalOpen(true);
    };

    const closeFormModal = () => {
        setIsModalOpen(false);
        setEditingInvoice(null);
        setIsManualInvNumber(false);
    };

    const handleSelectPO = (poIdentifier) => {
        if (!poIdentifier) {
            setFormData((prev) => ({ ...prev, po_reference: '', purchase_order_id: '' }));
            return;
        }

        const targetCode = normalizePoCode(poIdentifier);
        const selectedPO = availablePOs.find(
            (po) =>
                String(po.po_number) === String(poIdentifier) ||
                String(po.customer_po_number) === String(poIdentifier) ||
                String(po.id) === String(poIdentifier) ||
                (targetCode && (normalizePoCode(po.po_number) === targetCode || normalizePoCode(po.customer_po_number) === targetCode))
        );

        if (selectedPO) {
            const rawItems = selectedPO.items || selectedPO.details || selectedPO.product_items || [];
            const formattedItems = rawItems.length > 0
                ? rawItems.map((i) => ({
                    part_number: i.part_number || i.code || i.product_code || '',
                    description: i.description || i.name || i.item_name || '',
                    qty: Number(i.qty || i.quantity || 1),
                    unit: String(i.unit || i.satuan || i.uom || 'PCS').toUpperCase(),
                    unit_price: Number(i.unit_price || i.price || i.cost || 0),
                    discount: Number(i.discount ?? i.discount_percent ?? i.disc_percent ?? 0),
                }))
                : [emptyItem()];

            const supName = getPoSupplierLabel(selectedPO);
            const resolvedSupName = supName === 'Supplier' ? '' : supName;
            const supAddress = getPoSupplierAddress(selectedPO);

            let matchedSupplier = null;
            if (selectedPO.supplier_id) {
                matchedSupplier = suppliers.find((s) => String(s.id) === String(selectedPO.supplier_id));
            }
            if (!matchedSupplier) {
                matchedSupplier = findSupplierByName(suppliers, resolvedSupName);
            }

            setFormData((prev) => ({
                ...prev,
                purchase_order_id: isValidDbId(selectedPO.id) ? String(selectedPO.id) : '',
                po_reference: selectedPO.po_number || selectedPO.customer_po_number || poIdentifier,
                supplier_id: matchedSupplier ? String(matchedSupplier.id) : '',
                new_supplier_name: matchedSupplier ? '' : resolvedSupName,
                new_supplier_address: matchedSupplier ? '' : supAddress,
                tax_percentage: parseTaxPercentage(
                    selectedPO.tax_percentage ?? selectedPO.ppn_percent,
                    parseTaxPercentage(prev.tax_percentage, 11)
                ),
                items: formattedItems,
            }));
        }
    };

    const handleSelectSupplier = (value) => {
        if (value === NEW_SUPPLIER) return;
        setFormData((prev) => ({ ...prev, supplier_id: value, new_supplier_name: '', new_supplier_address: '' }));
    };

    const handleAddItem = () => {
        setFormData((prev) => ({ ...prev, items: [...prev.items, emptyItem()] }));
    };

    const handleRemoveItem = (index) => {
        setFormData((prev) => {
            if (prev.items.length === 1) return prev;
            return { ...prev, items: prev.items.filter((_, i) => i !== index) };
        });
    };

    const handleItemChange = (index, field, value) => {
        setFormData((prev) => ({
            ...prev,
            items: prev.items.map((item, i) => (i === index ? { ...item, [field]: value } : item)),
        }));
    };

    const handleSelectProduct = (index, product) => {
        setFormData((prev) => ({
            ...prev,
            items: prev.items.map((item, i) =>
                i === index
                    ? {
                        ...item,
                        part_number: product.part_number || item.part_number,
                        description: product.description || item.description,
                        unit: product.unit || item.unit || 'PCS',
                        unit_price: product.unit_price > 0 ? product.unit_price : item.unit_price,
                    }
                    : item
            ),
        }));
    };

    const handleSubmitInvoice = async (e) => {
        e.preventDefault();
        try {
            if (formData.due_date && formData.date && formData.due_date < formData.date) {
                swalError('Tanggal Tidak Valid', 'Jatuh tempo tidak boleh lebih awal dari tanggal invoice.');
                return;
            }

            let supplierId = Number(formData.supplier_id);
            if (!supplierId && formData.new_supplier_name) {
                supplierId = Number(await registerSupplier(formData.new_supplier_name, formData.new_supplier_address));
            }
            if (!supplierId) {
                swalError('Supplier belum dipilih', 'Pilih supplier atau pilih PO terlebih dahulu.');
                return;
            }

            const matchedPO =
                (formData.purchase_order_id && purchaseOrders.find((po) => String(po.id) === String(formData.purchase_order_id))) ||
                (formData.po_reference && purchaseOrders.find((po) => {
                    const target = normalizePoCode(formData.po_reference);
                    return (
                        target &&
                        (normalizePoCode(po.po_number) === target || normalizePoCode(po.customer_po_number) === target)
                    );
                })) ||
                null;

            const resolvedPoId =
                (formData.purchase_order_id && isValidDbId(formData.purchase_order_id) ? Number(formData.purchase_order_id) : null) ||
                (matchedPO && isValidDbId(matchedPO.id) ? Number(matchedPO.id) : null);

            const resolvedPoRef = String(
                formData.po_reference || matchedPO?.po_number || matchedPO?.customer_po_number || ''
            ).trim();

            const matchedSupplierObj = suppliers.find((s) => Number(s.id) === supplierId);
            const { subTotal, taxPct, taxAmount, grandTotal } = formTotals;

            const payload = {
                supplier_id: supplierId,
                supplier_invoice_number: formData.invoice_number.trim(),
                purchase_order_id: resolvedPoId,
                po_reference: resolvedPoRef || null,
                invoice_date: formData.date,
                due_date: formData.due_date,
                tax_percentage: taxPct,
                debit_account_id: editingInvoice?.debit_account_id || 1,
                notes: `Ref. PO: ${resolvedPoRef || '-'}`,
                items: formData.items.map((item) => ({
                    part_number: item.part_number || null,
                    description: item.description,
                    qty: Number(item.qty),
                    unit: item.unit || 'PCS',
                    unit_price: Number(item.unit_price),
                    discount: Number(item.discount || 0),
                })),
            };

            const baseLocalRecord = {
                ...payload,
                id: editingInvoice ? editingInvoice.id : Date.now(),
                invoice_number: formData.invoice_number.trim(),
                supplier_name: matchedSupplierObj?.supplier_name || formData.new_supplier_name || '-',
                supplier_address: matchedSupplierObj?.address || formData.new_supplier_address || '',
                supplier: matchedSupplierObj || {
                    supplier_name: formData.new_supplier_name || '-',
                    address: formData.new_supplier_address || '',
                },
                sub_total: subTotal,
                tax_amount: taxAmount,
                grand_total: grandTotal,
                status: editingInvoice?.status || 'UNPAID',
            };

            let recordToSave = baseLocalRecord;
            let savedToApi = false;

            if (editingInvoice) {
                if (isValidDbId(editingInvoice.id)) {
                    try {
                        const apiRes = await api.put(`/purchase-invoices/${editingInvoice.id}`, payload);
                        const updatedApi = apiRes?.data?.data || apiRes?.data;
                        if (updatedApi && typeof updatedApi === 'object' && !Array.isArray(updatedApi)) {
                            recordToSave = {
                                ...baseLocalRecord,
                                ...updatedApi,
                                invoice_number: updatedApi.invoice_number || updatedApi.supplier_invoice_number || baseLocalRecord.invoice_number,
                                purchase_order_id: updatedApi.purchase_order_id ?? baseLocalRecord.purchase_order_id,
                                supplier: updatedApi.supplier || baseLocalRecord.supplier,
                                supplier_name: updatedApi.supplier?.supplier_name || updatedApi.supplier_name || baseLocalRecord.supplier_name,
                                tax_percentage: parseTaxPercentage(updatedApi.tax_percentage, baseLocalRecord.tax_percentage),
                                grand_total: updatedApi.grand_total ?? baseLocalRecord.grand_total,
                            };
                        }
                        savedToApi = true;
                    } catch (apiErr) {
                        if (apiErr?.response) throw apiErr;
                        savedToApi = false;
                    }
                }

                const existingLocal = JSON.parse(localStorage.getItem(PI_STORAGE_KEY) || '[]');
                const safeExisting = Array.isArray(existingLocal) ? existingLocal : [];
                const updatedList = safeExisting.some((it) => String(it.id) === String(editingInvoice.id))
                    ? safeExisting.map((it) => (String(it.id) === String(editingInvoice.id) ? recordToSave : it))
                    : [recordToSave, ...safeExisting];

                const sorted = mergeAndSortInvoices(updatedList, [], false);
                localStorage.setItem(PI_STORAGE_KEY, JSON.stringify(sorted));
                setInvoices(sorted);

                closeFormModal();
                swalSuccess(
                    'Berhasil',
                    savedToApi
                        ? 'Perubahan Purchase Invoice berhasil disimpan!'
                        : 'Perubahan Purchase Invoice disimpan ke penyimpanan lokal!'
                );
            } else {
                try {
                    const apiRes = await api.post('/purchase-invoices', payload);
                    const createdApi = apiRes?.data?.data || apiRes?.data;
                    if (createdApi && typeof createdApi === 'object' && !Array.isArray(createdApi)) {
                        recordToSave = {
                            ...baseLocalRecord,
                            ...createdApi,
                            invoice_number: createdApi.invoice_number || createdApi.supplier_invoice_number || baseLocalRecord.invoice_number,
                            purchase_order_id: createdApi.purchase_order_id ?? baseLocalRecord.purchase_order_id,
                            supplier: createdApi.supplier || baseLocalRecord.supplier,
                            supplier_name: createdApi.supplier?.supplier_name || createdApi.supplier_name || baseLocalRecord.supplier_name,
                            tax_percentage: parseTaxPercentage(createdApi.tax_percentage, baseLocalRecord.tax_percentage),
                            grand_total: createdApi.grand_total ?? baseLocalRecord.grand_total,
                        };
                    }
                    savedToApi = true;
                } catch (apiErr) {
                    if (apiErr?.response) throw apiErr;
                    savedToApi = false;
                }

                const existingLocal = JSON.parse(localStorage.getItem(PI_STORAGE_KEY) || '[]');
                const updatedList = mergeAndSortInvoices(
                    [recordToSave],
                    Array.isArray(existingLocal) ? existingLocal : [],
                    false
                );

                localStorage.setItem(PI_STORAGE_KEY, JSON.stringify(updatedList));
                setInvoices(updatedList);
                pagination.setCurrentPage(1);

                closeFormModal();
                swalSuccess(
                    'Berhasil',
                    savedToApi
                        ? 'Purchase Invoice berhasil disimpan!'
                        : 'Purchase Invoice berhasil disimpan ke penyimpanan lokal!'
                );
            }

            await fetchInvoices();
            await fetchPurchaseOrders();
        } catch (error) {
            console.error(error);
            if (error?.response?.status === 422) {
                fetchInvoices();
                fetchPurchaseOrders();
            }
            const validationErrors = error?.response?.data?.errors;
            const detailMsg = validationErrors
                ? Object.values(validationErrors).flat().join(', ')
                : (error?.response?.data?.message || 'Periksa kembali inputan Anda.');
            swalError('Gagal Menyimpan', detailMsg);
        }
    };

    const handleMarkAsPaid = async (id) => {
        const ok = await swalConfirm({
            title: 'Lunasi Invoice?',
            text: 'Status invoice akan diubah menjadi Lunas (Dibayar).',
            confirmText: 'Ya, Lunas',
            cancelText: 'Batal',
            icon: 'question',
        });
        cleanupBlockingOverlays();
        if (!ok) return;

        let newStatus = 'Lunas';

        if (isValidDbId(id)) {
            try {
                const res = await api.put(`/purchase-invoices/${id}`, { status: 'PAID' });
                if (res?.data?.data?.status) {
                    newStatus = res.data.data.status;
                }
            } catch {
                // Tetap simpan status Lunas di penyimpanan lokal jika offline
            }
        }

        const updated = invoices.map((inv) => (inv.id === id ? { ...inv, status: newStatus } : inv));
        setInvoices(updated);
        if (detailInvoice?.id === id) {
            setDetailInvoice((prev) => (prev ? { ...prev, status: newStatus } : null));
        }
        localStorage.setItem(PI_STORAGE_KEY, JSON.stringify(updated));
        swalSuccess('Berhasil', 'Status invoice diperbarui menjadi Lunas.');
    };

    const handleDeleteInvoice = async (inv) => {
        const ok = await swalConfirm({
            title: 'Hapus Invoice?',
            text: `Tagihan ${inv.invoice_number || inv.supplier_invoice_number} akan dihapus.`,
            confirmText: 'Ya, Hapus',
            cancelText: 'Batal',
            icon: 'warning',
        });
        cleanupBlockingOverlays();
        if (!ok) return;

        try {
            if (isValidDbId(inv.id)) {
                await api.delete(`/purchase-invoices/${inv.id}`);
            }

            const updated = invoices.filter((item) => item.id !== inv.id);
            setInvoices(updated);
            if (detailInvoice?.id === inv.id) setDetailInvoice(null);
            localStorage.setItem(PI_STORAGE_KEY, JSON.stringify(updated));
            fetchPurchaseOrders();
            swalSuccess('Terhapus', 'Purchase Invoice berhasil dihapus.');
        } catch (error) {
            swalError('Gagal Menghapus', error?.response?.data?.message || 'Invoice tidak dapat dihapus.');
        }
    };

    const handlePrintInvoice = (inv) => {
        const logoUrl = new URL(logoAldigens, window.location.href).href;
        printInvoiceDocument(inv, logoUrl);
    };

    if (loading) {
        return <div className="p-6 text-slate-600 dark:text-slate-300">Memuat data Purchase Invoice...</div>;
    }

    return (
        <div className="p-6 bg-white dark:bg-slate-800 rounded-lg shadow space-y-5">
            {/* KPI Summary Cards & Search Bar */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-between">
                    <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            Belum Lunas (Unpaid)
                        </span>
                        <Clock className="h-5 w-5 text-amber-400" />
                    </div>
                    <div className="mt-2">
                        <p className="text-2xl font-bold text-amber-500 dark:text-amber-400">
                            {formatRupiah(kpiStats.unpaidTotal)}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                            {kpiStats.unpaidCount} dari {kpiStats.totalCount} Invoice
                        </p>
                    </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-between">
                    <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            Sudah Lunas (Paid)
                        </span>
                        <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                    </div>
                    <div className="mt-2">
                        <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                            {formatRupiah(kpiStats.paidTotal)}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                            {kpiStats.paidCount} Invoice • Total: {formatRupiah(kpiStats.grandTotal)}
                        </p>
                    </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-center">
                    <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                        Cari No. Invoice / Supplier / PO
                    </label>
                    <div className="relative">
                        <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => {
                                setSearchQuery(e.target.value);
                                pagination.setCurrentPage(1);
                                if (activeTab !== 'list') setActiveTab('list');
                            }}
                            placeholder="Ketik No. PI, Supplier, Ref. PO..."
                            className="w-full pl-9 pr-8 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-slate-100 rounded-lg text-sm focus:outline-none focus:border-blue-500"
                        />
                        {searchQuery && (
                            <button
                                type="button"
                                onClick={() => {
                                    setSearchQuery('');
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

            {/* Header & Switcher Tab */}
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
                        <span>Daftar Purchase Invoice</span>
                        <span className="ml-1 px-2 py-0.5 text-xs rounded-full bg-black/20">
                            {filteredInvoices.length}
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
                        onClick={openCreateModal}
                        className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-medium flex items-center space-x-2 transition cursor-pointer"
                    >
                        <PlusCircle className="h-4 w-4" />
                        <span>Buat Invoice Baru</span>
                    </button>
                </div>
            </div>

            {/* TAB 1: DAFTAR PURCHASE INVOICE */}
            {activeTab === 'list' ? (
                <div>
                    <div className="flex justify-between items-center mb-3">
                        <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                            {monthFilter === 'ALL'
                                ? 'Semua Purchase Invoice'
                                : `Purchase Invoice Bulan ${formatMonthLabel(monthFilter)}`}
                        </h2>
                        {(monthFilter !== 'ALL' || searchQuery) && (
                            <button
                                type="button"
                                onClick={() => {
                                    setMonthFilter('ALL');
                                    setSearchQuery('');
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
                                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">No. Invoice / Supplier</th>
                                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Tanggal</th>
                                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Ref. PO</th>
                                    <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Total Tagihan</th>
                                    <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Status</th>
                                    <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 dark:text-slate-400 uppercase tracking-wider">Aksi</th>
                                </tr>
                            </thead>
                            <tbody className="bg-white dark:bg-slate-800 divide-y divide-gray-200 dark:divide-slate-700">
                                {pagination.paginatedItems.length > 0 ? (
                                    pagination.paginatedItems.map((inv, idx) => {
                                        const poRef = extractPoRaw(inv);
                                        const paid = isInvoicePaid(inv);
                                        return (
                                            <tr key={inv.id || idx} className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition">
                                                <td className="px-6 py-4 whitespace-nowrap text-sm">
                                                    <div className="font-mono font-bold text-blue-600 dark:text-blue-400">
                                                        {inv.invoice_number || inv.supplier_invoice_number}
                                                    </div>
                                                    <div className="text-xs text-slate-500 dark:text-slate-400">
                                                        {inv.supplier?.supplier_name || inv.supplier_name || '-'}
                                                    </div>
                                                </td>
                                                <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500 dark:text-slate-300">
                                                    {extractCleanDate(inv) || '-'}
                                                </td>
                                                <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500 dark:text-slate-300">
                                                    {poRef ? `Ref. PO: ${poRef}` : '-'}
                                                </td>
                                                <td className="px-6 py-4 whitespace-nowrap text-sm text-right font-semibold text-slate-900 dark:text-white">
                                                    {formatRupiah(inv.grand_total)}
                                                </td>
                                                <td className="px-6 py-4 whitespace-nowrap text-center text-sm">
                                                    <span className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${
                                                        paid
                                                            ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                                                            : 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/30'
                                                    }`}>
                                                        {inv.status || 'UNPAID'}
                                                    </span>
                                                </td>
                                                <td className="px-6 py-4 whitespace-nowrap text-center text-xs font-medium">
                                                    <div className="inline-flex items-center gap-1.5">
                                                        <button
                                                            type="button"
                                                            onClick={() => openDetailModal(inv)}
                                                            className="text-indigo-700 dark:text-indigo-200 bg-indigo-100 dark:bg-indigo-600/30 hover:bg-indigo-200 dark:hover:bg-indigo-600/50 border border-indigo-200 dark:border-indigo-500/40 px-2.5 py-1.5 rounded-md transition cursor-pointer inline-flex items-center gap-1"
                                                            title="Lihat Detail Invoice"
                                                        >
                                                            <Eye className="h-3.5 w-3.5" /> Detail
                                                        </button>
                                                        {!paid && (
                                                            <button
                                                                type="button"
                                                                onClick={() => openEditModal(inv)}
                                                                className="text-amber-700 dark:text-amber-200 bg-amber-100 dark:bg-amber-600/25 hover:bg-amber-200 dark:hover:bg-amber-600/40 border border-amber-200 dark:border-amber-500/40 px-2.5 py-1.5 rounded-md transition cursor-pointer inline-flex items-center gap-1"
                                                                title="Edit Invoice"
                                                            >
                                                                <Pencil className="h-3.5 w-3.5" /> Edit
                                                            </button>
                                                        )}
                                                        <button
                                                            type="button"
                                                            onClick={() => handlePrintInvoice(inv)}
                                                            className="text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 px-2.5 py-1.5 rounded-md transition cursor-pointer inline-flex items-center gap-1"
                                                            title="Cetak Invoice"
                                                        >
                                                            <Printer className="h-3.5 w-3.5" /> Cetak
                                                        </button>
                                                        {!paid && (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleMarkAsPaid(inv.id)}
                                                                className="text-white bg-emerald-600 hover:bg-emerald-700 px-2.5 py-1.5 rounded-md transition cursor-pointer"
                                                            >
                                                                Tandai Lunas
                                                            </button>
                                                        )}
                                                        {!paid && inv.journal_status !== 'POSTED' && (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleDeleteInvoice(inv)}
                                                                className="text-rose-600 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/20 hover:bg-rose-100 dark:hover:bg-rose-500/35 border border-rose-200 dark:border-rose-500/30 p-1.5 rounded-md transition cursor-pointer inline-flex items-center"
                                                                title="Hapus Invoice"
                                                            >
                                                                <Trash2 className="h-3.5 w-3.5" />
                                                            </button>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })
                                ) : (
                                    <tr>
                                        <td colSpan="6" className="px-6 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                                            {searchQuery
                                                ? `Tidak ada invoice yang cocok dengan "${searchQuery}".`
                                                : 'Belum ada data Purchase Invoice.'}
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                        <Pagination
                            currentPage={pagination.currentPage}
                            onPageChange={pagination.setCurrentPage}
                            onPageSizeChange={pagination.setPageSize}
                            pageSize={pagination.pageSize}
                            totalItems={pagination.totalItems}
                        />
                    </div>
                </div>
            ) : (
                /* TAB 2: HISTORY PER BULAN */
                <div className="space-y-4">
                    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                        <div>
                            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                                Catatan History Purchase Invoice Per Bulan
                            </h2>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                                Rekap faktur pembelian otomatis dari Januari hingga bulan berjalan. Klik baris bulan untuk langsung melihat rinciannya.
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
                                    <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Total Invoice</th>
                                    <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Lunas</th>
                                    <th className="px-6 py-3 text-center text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Belum Lunas</th>
                                    <th className="px-6 py-3 text-right text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase">Total Tagihan</th>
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
                                                    {rec.totalInv} Invoice
                                                </td>
                                                <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-emerald-600 dark:text-emerald-400 font-semibold">
                                                    {rec.paidCount}
                                                </td>
                                                <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm text-amber-600 dark:text-amber-400 font-semibold">
                                                    {rec.unpaidCount}
                                                </td>
                                                <td className="px-6 py-3.5 whitespace-nowrap text-right text-sm font-bold text-slate-900 dark:text-white">
                                                    {formatRupiah(rec.totalAmount)}
                                                </td>
                                                <td className="px-6 py-3.5 whitespace-nowrap text-center text-sm">
                                                    <div className="inline-flex items-center gap-2">
                                                        <button
                                                            type="button"
                                                            disabled={rec.totalInv === 0 || exporting}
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
                                                                        Rincian Purchase Invoice — {rec.label}
                                                                    </h3>
                                                                    <p className="text-xs text-slate-500 dark:text-slate-400">
                                                                        Total {rec.totalInv} faktur • Nilai Tagihan: {formatRupiah(rec.totalAmount)}
                                                                    </p>
                                                                </div>
                                                                <div className="flex items-center gap-2">
                                                                    <button
                                                                        type="button"
                                                                        disabled={rec.totalInv === 0 || exporting}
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
                                                                    Tidak ada catatan Purchase Invoice pada bulan {rec.label}.
                                                                </p>
                                                            ) : (
                                                                <div className="overflow-x-auto">
                                                                    <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                                                                        <thead>
                                                                            <tr className="text-left text-xs uppercase text-slate-500 dark:text-slate-400">
                                                                                <th className="py-2 px-3">Tanggal</th>
                                                                                <th className="py-2 px-3">No. Invoice</th>
                                                                                <th className="py-2 px-3">Supplier</th>
                                                                                <th className="py-2 px-3">Ref. PO</th>
                                                                                <th className="py-2 px-3 text-right">Total Tagihan</th>
                                                                                <th className="py-2 px-3 text-center">Status</th>
                                                                                <th className="py-2 px-3 text-center">Aksi</th>
                                                                            </tr>
                                                                        </thead>
                                                                        <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                                                            {rec.items.map((inv, i) => {
                                                                                const paid = isInvoicePaid(inv);
                                                                                const poRef = extractPoRaw(inv);
                                                                                return (
                                                                                    <tr key={inv.id || i} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                                                                        <td className="py-2 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">{extractCleanDate(inv)}</td>
                                                                                        <td className="py-2 px-3 font-mono font-bold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                                                                                            {inv.invoice_number || inv.supplier_invoice_number}
                                                                                        </td>
                                                                                        <td className="py-2 px-3 text-slate-700 dark:text-slate-200">
                                                                                            {inv.supplier?.supplier_name || inv.supplier_name || '-'}
                                                                                        </td>
                                                                                        <td className="py-2 px-3 text-slate-500 dark:text-slate-400 text-xs">
                                                                                            {poRef ? `Ref. PO: ${poRef}` : '-'}
                                                                                        </td>
                                                                                        <td className="py-2 px-3 text-right font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                                                                                            {formatRupiah(inv.grand_total)}
                                                                                        </td>
                                                                                        <td className="py-2 px-3 text-center whitespace-nowrap">
                                                                                            <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                                                                                                paid
                                                                                                    ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                                                                                                    : 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                                                                                            }`}>
                                                                                                {inv.status || 'UNPAID'}
                                                                                            </span>
                                                                                        </td>
                                                                                        <td className="py-2 px-3 text-center whitespace-nowrap">
                                                                                            <div className="inline-flex items-center gap-2">
                                                                                                <button
                                                                                                    type="button"
                                                                                                    onClick={() => openDetailModal(inv)}
                                                                                                    className="text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                                                                                >
                                                                                                    <Eye className="h-3.5 w-3.5" /> Detail
                                                                                                </button>
                                                                                                {!paid && (
                                                                                                    <button
                                                                                                        type="button"
                                                                                                        onClick={() => openEditModal(inv)}
                                                                                                        className="text-amber-600 dark:text-amber-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                                                                                    >
                                                                                                        <Pencil className="h-3.5 w-3.5" /> Edit
                                                                                                    </button>
                                                                                                )}
                                                                                                <button
                                                                                                    type="button"
                                                                                                    onClick={() => handlePrintInvoice(inv)}
                                                                                                    className="text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                                                                                >
                                                                                                    <Printer className="h-3.5 w-3.5" /> Cetak
                                                                                                </button>
                                                                                                {!paid && (
                                                                                                    <button
                                                                                                        type="button"
                                                                                                        onClick={() => handleMarkAsPaid(inv.id)}
                                                                                                        className="text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                                                                                                    >
                                                                                                        Tandai Lunas
                                                                                                    </button>
                                                                                                )}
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

            {/* MODAL BUAT / EDIT PURCHASE INVOICE */}
            {isModalOpen && (
                <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center z-50 p-4">
                    <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl w-full max-w-3xl overflow-hidden border border-slate-200 dark:border-slate-700">
                        <div className="flex justify-between items-center px-6 py-4 border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60">
                            <h3 className="font-bold text-slate-900 dark:text-white text-lg">
                                {editingInvoice ? 'Edit Purchase Invoice' : 'Buat Purchase Invoice (Faktur Pembelian)'}
                            </h3>
                            <button
                                type="button"
                                onClick={closeFormModal}
                                className="text-slate-400 hover:text-slate-600 dark:hover:text-white p-1 rounded-lg transition cursor-pointer"
                            >
                                <X className="h-5 w-5" />
                            </button>
                        </div>

                        <form onSubmit={handleSubmitInvoice} className="p-6 space-y-4 max-h-[82vh] overflow-y-auto">
                            <div>
                                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase mb-1">
                                    Ambil Data dari Purchase Order (Opsional)
                                </label>
                                <select
                                    value={formData.po_reference}
                                    onChange={(e) => handleSelectPO(e.target.value)}
                                    className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-slate-100 rounded-lg text-sm focus:outline-none focus:border-blue-500"
                                >
                                    <option value="">
                                        {availablePOs.length === 0
                                            ? '-- Semua PO sudah dibuatkan Invoice --'
                                            : '-- Pilih PO untuk Tarik Otomatis --'}
                                    </option>
                                    {availablePOs.map((po) => {
                                        const poNo = po.po_number || po.customer_po_number || `PO ID: ${po.id}`;
                                        const supLabel = getPoSupplierLabel(po);
                                        const riInfo = getPoReceiveStatus(po);
                                        return (
                                            <option key={po.id || poNo} value={po.po_number || po.customer_po_number || po.id}>
                                                {poNo} - {supLabel} {riInfo.label}
                                            </option>
                                        );
                                    })}
                                </select>
                                {selectedPoInfo && !selectedPoInfo.status.received && (
                                    <p className="mt-1.5 text-xs text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
                                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                                        <span>PO ini belum tercatat penuh di Receive Item ({selectedPoInfo.status.label}). Pastikan barang sudah diterima sebelum menagih.</span>
                                    </p>
                                )}
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase mb-1">
                                        Pilih Supplier
                                    </label>
                                    <select
                                        required
                                        value={formData.supplier_id || (formData.new_supplier_name ? NEW_SUPPLIER : '')}
                                        onChange={(e) => handleSelectSupplier(e.target.value)}
                                        className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-slate-100 rounded-lg text-sm focus:outline-none focus:border-blue-500"
                                    >
                                        <option value="">-- Pilih Supplier yang Terdaftar --</option>
                                        {formData.new_supplier_name && (
                                            <option value={NEW_SUPPLIER}>{formData.new_supplier_name} (dari PO)</option>
                                        )}
                                        {suppliers.map((sup) => (
                                            <option key={sup.id} value={sup.id}>{sup.supplier_name}</option>
                                        ))}
                                    </select>
                                    {formData.new_supplier_name && (
                                        <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">
                                            Supplier &quot;{formData.new_supplier_name}&quot; belum ada di Master Data, akan otomatis didaftarkan saat invoice disimpan.
                                        </p>
                                    )}
                                </div>
                                <div>
                                    <div className="flex justify-between items-center mb-1">
                                        <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase">
                                            Nomor Invoice
                                        </label>
                                        {!editingInvoice && isManualInvNumber && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setIsManualInvNumber(false);
                                                    setFormData((prev) => ({
                                                        ...prev,
                                                        invoice_number: generateInvoiceNumber(prev.date, invoices),
                                                    }));
                                                }}
                                                className="text-[11px] text-blue-500 dark:text-blue-400 hover:underline cursor-pointer"
                                            >
                                                Reset Auto
                                            </button>
                                        )}
                                    </div>
                                    <input
                                        type="text"
                                        required
                                        value={formData.invoice_number}
                                        onChange={(e) => {
                                            setIsManualInvNumber(true);
                                            setFormData((prev) => ({ ...prev, invoice_number: e.target.value }));
                                        }}
                                        placeholder="PI-26120001"
                                        className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-white font-mono font-bold rounded-lg text-sm focus:outline-none focus:border-blue-500"
                                    />
                                </div>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase mb-1">
                                        Tanggal Invoice
                                    </label>
                                    <input
                                        type="date"
                                        required
                                        value={formData.date}
                                        onChange={(e) => {
                                            const nextDate = e.target.value;
                                            setFormData((prev) => ({
                                                ...prev,
                                                date: nextDate,
                                                invoice_number:
                                                    !editingInvoice && !isManualInvNumber
                                                        ? generateInvoiceNumber(nextDate, invoices)
                                                        : prev.invoice_number,
                                                due_date: prev.due_date && prev.due_date < nextDate ? nextDate : prev.due_date,
                                            }));
                                        }}
                                        className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-slate-100 rounded-lg text-sm focus:outline-none focus:border-blue-500"
                                    />
                                </div>
                                <div>
                                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase mb-1">
                                        Jatuh Tempo (Due Date)
                                    </label>
                                    <input
                                        type="date"
                                        required
                                        min={formData.date}
                                        value={formData.due_date}
                                        onChange={(e) => setFormData((prev) => ({ ...prev, due_date: e.target.value }))}
                                        className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-slate-100 rounded-lg text-sm focus:outline-none focus:border-blue-500"
                                    />
                                </div>
                            </div>

                            <div className="border-t border-slate-200 dark:border-slate-700 pt-4 mt-2">
                                <div className="flex justify-between items-center mb-3">
                                    <h4 className="font-semibold text-sm text-slate-800 dark:text-slate-200">
                                        Daftar Item Tagihan
                                    </h4>
                                    <button
                                        type="button"
                                        onClick={handleAddItem}
                                        className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs px-3 py-1.5 rounded-lg font-medium flex items-center space-x-1 cursor-pointer transition"
                                    >
                                        <Plus className="h-3.5 w-3.5" />
                                        <span>Tambah Baris</span>
                                    </button>
                                </div>

                                <div className="space-y-3">
                                    {formData.items.map((item, index) => {
                                        const lineTotal = getItemLineTotal(item);
                                        const unitSelectOptions = UNIT_OPTIONS.includes(item.unit)
                                            ? UNIT_OPTIONS
                                            : [item.unit, ...UNIT_OPTIONS];

                                        return (
                                            <div
                                                key={index}
                                                className="p-4 bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 rounded-xl space-y-3"
                                            >
                                                <div className="flex justify-between items-center">
                                                    <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                                                        Item #{index + 1}
                                                    </span>
                                                    <div className="flex items-center gap-3">
                                                        <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                                                            {formatRupiah(lineTotal)}
                                                        </span>
                                                        {formData.items.length > 1 && (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleRemoveItem(index)}
                                                                className="text-rose-500 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300 p-1 cursor-pointer"
                                                                title="Hapus baris"
                                                            >
                                                                <Trash2 className="h-4 w-4" />
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>

                                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                                    <div>
                                                        <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase mb-1">
                                                            Pilih Part Number / Barang
                                                        </label>
                                                        <PartNumberSelect
                                                            value={item.part_number}
                                                            options={productOptions}
                                                            onChangeCode={(val) => handleItemChange(index, 'part_number', val)}
                                                            onSelectProduct={(opt) => handleSelectProduct(index, opt)}
                                                        />
                                                    </div>
                                                    <div>
                                                        <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase mb-1">
                                                            Nama Barang
                                                        </label>
                                                        <input
                                                            type="text"
                                                            required
                                                            value={item.description}
                                                            onChange={(e) => handleItemChange(index, 'description', e.target.value)}
                                                            placeholder="Nama barang"
                                                            className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-slate-100 rounded-lg text-sm focus:outline-none focus:border-blue-500"
                                                        />
                                                    </div>
                                                </div>

                                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                                    <div>
                                                        <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase mb-1">
                                                            QTY
                                                        </label>
                                                        <input
                                                            type="number"
                                                            min="1"
                                                            step="any"
                                                            required
                                                            value={item.qty}
                                                            onChange={(e) => handleItemChange(index, 'qty', e.target.value)}
                                                            className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-slate-100 rounded-lg text-sm focus:outline-none focus:border-blue-500"
                                                        />
                                                    </div>
                                                    <div>
                                                        <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase mb-1">
                                                            Satuan
                                                        </label>
                                                        <select
                                                            value={item.unit || 'PCS'}
                                                            onChange={(e) => handleItemChange(index, 'unit', e.target.value)}
                                                            className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-slate-100 rounded-lg text-sm focus:outline-none focus:border-blue-500"
                                                        >
                                                            {unitSelectOptions.map((u) => (
                                                                <option key={u} value={u}>{u}</option>
                                                            ))}
                                                        </select>
                                                    </div>
                                                    <div>
                                                        <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase mb-1">
                                                            Harga Satuan (Rp)
                                                        </label>
                                                        <input
                                                            type="number"
                                                            min="0"
                                                            required
                                                            value={item.unit_price}
                                                            onChange={(e) => handleItemChange(index, 'unit_price', e.target.value)}
                                                            className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-slate-100 rounded-lg text-sm focus:outline-none focus:border-blue-500"
                                                        />
                                                    </div>
                                                    <div>
                                                        <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase mb-1">
                                                            Disc %
                                                        </label>
                                                        <input
                                                            type="number"
                                                            min="0"
                                                            max="100"
                                                            step="any"
                                                            value={item.discount}
                                                            onChange={(e) => handleItemChange(index, 'discount', e.target.value)}
                                                            className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-slate-100 rounded-lg text-sm focus:outline-none focus:border-blue-500"
                                                        />
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>

                                {/* Ringkasan Sub Total, PPN, dan Grand Total */}
                                <div className="mt-4 p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 space-y-2.5">
                                    <div className="flex justify-between items-center text-sm">
                                        <span className="text-slate-600 dark:text-slate-300">Sub Total:</span>
                                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                                            {formatRupiah(formTotals.subTotal)}
                                        </span>
                                    </div>

                                    <div className="flex flex-wrap justify-between items-center gap-2 text-sm">
                                        <div className="flex items-center gap-2">
                                            <span className="text-slate-600 dark:text-slate-300">PPN (%):</span>
                                            <button
                                                type="button"
                                                onClick={() => setFormData((prev) => ({ ...prev, tax_percentage: 11 }))}
                                                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition cursor-pointer ${
                                                    Number(formTotals.taxPct) === 11
                                                        ? 'bg-blue-600 text-white'
                                                        : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-slate-600'
                                                }`}
                                            >
                                                11%
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setFormData((prev) => ({ ...prev, tax_percentage: 0 }))}
                                                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition cursor-pointer ${
                                                    Number(formTotals.taxPct) === 0
                                                        ? 'bg-blue-600 text-white'
                                                        : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-slate-600'
                                                }`}
                                            >
                                                0%
                                            </button>
                                            <input
                                                type="number"
                                                min="0"
                                                max="100"
                                                step="any"
                                                value={formData.tax_percentage}
                                                onChange={(e) => setFormData((prev) => ({ ...prev, tax_percentage: e.target.value }))}
                                                className="w-16 px-2 py-1 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-slate-100 rounded-md text-xs text-center focus:outline-none focus:border-blue-500"
                                            />
                                        </div>
                                        <span className="text-slate-500 dark:text-slate-400">
                                            (+ {formatRupiah(formTotals.taxAmount)})
                                        </span>
                                    </div>

                                    <div className="border-t border-slate-200 dark:border-slate-700 pt-2.5 flex justify-between items-center">
                                        <span className="text-sm font-bold text-slate-900 dark:text-white">Grand Total:</span>
                                        <span className="text-base font-bold text-blue-600 dark:text-blue-400">
                                            {formatRupiah(formTotals.grandTotal)}
                                        </span>
                                    </div>
                                </div>
                            </div>

                            <div className="flex justify-end space-x-3 pt-4 border-t border-slate-200 dark:border-slate-700">
                                <button
                                    type="button"
                                    onClick={closeFormModal}
                                    className="px-4 py-2 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 rounded-lg text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer transition"
                                >
                                    Batal
                                </button>
                                <button
                                    type="submit"
                                    className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-medium cursor-pointer transition"
                                >
                                    {editingInvoice ? 'Simpan Perubahan' : 'Simpan Invoice'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* MODAL DETAIL INVOICE */}
            {detailInvoice && (() => {
                const d = normalizeInvoiceForPrint(detailInvoice);
                const paid = isInvoicePaid(detailInvoice);
                return (
                    <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center z-50 p-4">
                        <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl w-full max-w-3xl overflow-hidden border border-slate-200 dark:border-slate-700">
                            <div className="flex justify-between items-center px-6 py-4 border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60">
                                <div className="flex items-center gap-3">
                                    <h3 className="font-bold text-slate-900 dark:text-white text-lg">
                                        Detail Invoice — <span className="font-mono text-blue-600 dark:text-blue-400">{d.number}</span>
                                    </h3>
                                    <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${
                                        paid
                                            ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                                            : 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/30'
                                    }`}>
                                        {detailInvoice.status || 'UNPAID'}
                                    </span>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setDetailInvoice(null)}
                                    className="text-slate-400 hover:text-slate-600 dark:hover:text-white p-1 rounded-lg transition cursor-pointer"
                                >
                                    <X className="h-5 w-5" />
                                </button>
                            </div>

                            <div className="p-6 space-y-5 max-h-[78vh] overflow-y-auto">
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 text-sm">
                                    <div className="space-y-1">
                                        <p className="text-[11px] uppercase font-semibold text-slate-400">Supplier</p>
                                        <p className="font-bold text-slate-900 dark:text-white">{d.partyName}</p>
                                        {d.partyAddress && (
                                            <p className="text-xs text-slate-500 dark:text-slate-400 whitespace-pre-line">{d.partyAddress}</p>
                                        )}
                                    </div>
                                    <div className="grid grid-cols-2 gap-2 text-xs">
                                        <div>
                                            <span className="text-slate-400 block">Tanggal Invoice</span>
                                            <span className="font-semibold text-slate-800 dark:text-slate-200">{d.date}</span>
                                        </div>
                                        <div>
                                            <span className="text-slate-400 block">Jatuh Tempo</span>
                                            <span className="font-semibold text-slate-800 dark:text-slate-200">{d.dueDate}</span>
                                        </div>
                                        <div>
                                            <span className="text-slate-400 block">Term</span>
                                            <span className="font-semibold text-slate-800 dark:text-slate-200">{d.term}</span>
                                        </div>
                                        <div>
                                            <span className="text-slate-400 block">Ref. PO</span>
                                            <span className="font-semibold text-slate-800 dark:text-slate-200">{d.refPo}</span>
                                        </div>
                                    </div>
                                </div>

                                <div className="overflow-x-auto border border-slate-200 dark:border-slate-700 rounded-xl">
                                    <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-700 text-sm">
                                        <thead className="bg-slate-50 dark:bg-slate-900 text-xs uppercase text-slate-500 dark:text-slate-400">
                                            <tr>
                                                <th className="px-3 py-2.5 text-center w-10">No</th>
                                                <th className="px-3 py-2.5 text-left">Kode Barang</th>
                                                <th className="px-3 py-2.5 text-left">Nama Barang</th>
                                                <th className="px-3 py-2.5 text-center">Qty</th>
                                                <th className="px-3 py-2.5 text-right">Harga @</th>
                                                <th className="px-3 py-2.5 text-center">Disc</th>
                                                <th className="px-3 py-2.5 text-right">Total</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
                                            {d.items.length > 0 ? (
                                                d.items.map((it, idx) => (
                                                    <tr key={idx}>
                                                        <td className="px-3 py-2 text-center text-slate-500 dark:text-slate-400">{idx + 1}</td>
                                                        <td className="px-3 py-2 font-mono text-xs text-slate-600 dark:text-slate-300">{it.code || '-'}</td>
                                                        <td className="px-3 py-2 text-slate-800 dark:text-slate-100">{it.name}</td>
                                                        <td className="px-3 py-2 text-center text-slate-700 dark:text-slate-300 whitespace-nowrap">
                                                            {pFmt(it.qty)} {it.unit}
                                                        </td>
                                                        <td className="px-3 py-2 text-right text-slate-700 dark:text-slate-300 whitespace-nowrap">
                                                            {formatRupiah(it.price)}
                                                        </td>
                                                        <td className="px-3 py-2 text-center text-slate-500 dark:text-slate-400">{pFmt(it.disc)}%</td>
                                                        <td className="px-3 py-2 text-right font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                                                            {formatRupiah(it.total)}
                                                        </td>
                                                    </tr>
                                                ))
                                            ) : (
                                                <tr>
                                                    <td colSpan={7} className="px-4 py-6 text-center text-slate-400">
                                                        Rincian item belum tersedia.
                                                    </td>
                                                </tr>
                                            )}
                                        </tbody>
                                    </table>
                                </div>

                                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 space-y-2 text-sm">
                                    <div className="flex justify-between">
                                        <span className="text-slate-500 dark:text-slate-400">Sub Total</span>
                                        <span className="font-semibold text-slate-800 dark:text-slate-200">{formatRupiah(d.subTotal)}</span>
                                    </div>
                                    <div className="flex justify-between">
                                        <span className="text-slate-500 dark:text-slate-400">PPN ({d.taxPct}%)</span>
                                        <span className="font-semibold text-slate-800 dark:text-slate-200">{formatRupiah(d.tax)}</span>
                                    </div>
                                    <div className="border-t border-slate-200 dark:border-slate-700 pt-2 flex justify-between items-center">
                                        <span className="font-bold text-slate-900 dark:text-white">Grand Total</span>
                                        <span className="text-lg font-bold text-blue-600 dark:text-blue-400">{formatRupiah(d.grand)}</span>
                                    </div>
                                    <p className="text-xs italic text-slate-500 dark:text-slate-400 pt-1">
                                        Terbilang: {terbilang(d.grand)}
                                    </p>
                                </div>
                            </div>

                            <div className="flex justify-end items-center gap-2 px-6 py-4 border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60">
                                <button
                                    type="button"
                                    onClick={() => setDetailInvoice(null)}
                                    className="px-4 py-2 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 rounded-lg text-sm font-medium hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                                >
                                    Tutup
                                </button>
                                {!paid && (
                                    <button
                                        type="button"
                                        onClick={() => openEditModal(detailInvoice)}
                                        className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer"
                                    >
                                        <Pencil className="h-4 w-4" /> Edit
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={() => handlePrintInvoice(detailInvoice)}
                                    className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                    <Printer className="h-4 w-4" /> Cetak
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}
        </div>
    );
}