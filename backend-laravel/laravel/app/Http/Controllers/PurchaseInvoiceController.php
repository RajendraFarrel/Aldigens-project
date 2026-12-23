<?php

namespace App\Http\Controllers;

use App\Models\Account;
use App\Models\PurchaseInvoice;
use App\Models\PurchaseInvoiceItem;
use App\Models\Supplier;
use App\Services\ReceivablePayableService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Validation\ValidationException;

class PurchaseInvoiceController extends Controller
{
    private const INACTIVE_INVOICE_STATUSES = ['cancelled', 'canceled', 'batal', 'void', 'rejected'];
    private const INACTIVE_PO_STATUSES = ['cancelled', 'canceled', 'batal', 'void', 'rejected'];

    public function __construct(private ReceivablePayableService $rp) {}

    public function index(Request $request)
    {
        $data = PurchaseInvoice::with(['supplier', 'items'])
            ->when($request->query('supplier_id'), fn($q, $s) => $q->where('supplier_id', $s))
            ->when($request->query('journal_status'), fn($q, $s) => $q->where('journal_status', $s))
            ->when($request->query('search'), function ($q, $s) {
                $q->where(function ($w) use ($s) {
                    $w->where('invoice_number', 'like', "%{$s}%")
                        ->orWhere('supplier_invoice_number', 'like', "%{$s}%");
                });
            })
            ->orderByDesc('invoice_date')
            ->orderByDesc('id')
            ->get();

        return response()->json($data);
    }

    public function show(PurchaseInvoice $purchaseInvoice)
    {
        return response()->json($purchaseInvoice->load(['supplier', 'items', 'allocations.payment']));
    }

    public function store(Request $request)
    {
        $data = $request->validate([
            'supplier_id'             => ['required', 'integer'], // Dihapus exists:suppliers,id untuk bypass
            'supplier_invoice_number' => ['nullable', 'string', 'max:191'],
            'purchase_order_id'       => ['nullable', 'integer'],
            'po_reference'            => ['nullable', 'string', 'max:191'],
            'receive_item_id'         => ['nullable', 'integer'],
            'invoice_date'            => ['required', 'date'],
            'due_date'                => ['nullable', 'date', 'after_or_equal:invoice_date'],
            'tax_percentage'          => ['nullable', 'numeric', 'min:0', 'max:100'],

            // Hapus required dan exists agar bisa menyimpan form tanpa pilih akun
            'debit_account_id'        => ['nullable'],

            'notes'                   => ['nullable', 'string', 'max:1000'],
            'items'                   => ['required', 'array', 'min:1'],
            'items.*.part_number'     => ['nullable', 'string', 'max:191'],
            'items.*.description'     => ['required', 'string', 'max:255'],
            'items.*.qty'             => ['required', 'numeric', 'gt:0'],
            'items.*.unit'            => ['nullable', 'string', 'max:50'],
            'items.*.unit_price'      => ['required', 'numeric', 'min:0'],
            'items.*.discount'        => ['nullable', 'numeric', 'min:0', 'max:100'],
        ], [], [
            'supplier_id'      => 'Supplier',
            'invoice_date'     => 'Tanggal Invoice',
            'debit_account_id' => 'Akun Debit Tagihan',
            'items'            => 'Rincian Tagihan',
        ]);

        return DB::transaction(function () use ($request, $data) {
            // Cegah duplikasi nomor faktur supplier aktif
            $supplierInvNo = trim((string) ($data['supplier_invoice_number'] ?? ''));
            if ($supplierInvNo !== '' && $supplierInvNo !== '-') {
                $dupInv = PurchaseInvoice::whereRaw('LOWER(TRIM(supplier_invoice_number)) = ?', [strtolower($supplierInvNo)])
                    ->whereNotIn(DB::raw("LOWER(COALESCE(status, ''))"), self::INACTIVE_INVOICE_STATUSES)
                    ->lockForUpdate()
                    ->first();

                if ($dupInv) {
                    return response()->json([
                        'message' => "Nomor Invoice {$supplierInvNo} sudah digunakan pada tagihan {$dupInv->invoice_number}.",
                    ], 422);
                }
            }

            $rawPoRef = $this->extractPoReference($data['po_reference'] ?? null, $data['notes'] ?? null);
            $requestedPoId = !empty($data['purchase_order_id']) ? (int) $data['purchase_order_id'] : null;

            $purchaseOrder = $this->resolvePurchaseOrder($requestedPoId, $rawPoRef);
            if ($purchaseOrder && isset($purchaseOrder->status)) {
                $poStatusLower = strtolower(trim((string) $purchaseOrder->status));
                if (in_array($poStatusLower, self::INACTIVE_PO_STATUSES, true)) {
                    $label = $rawPoRef !== '' ? $rawPoRef : ($purchaseOrder->po_number ?? $purchaseOrder->customer_po_number ?? "ID {$purchaseOrder->id}");
                    return response()->json([
                        'message' => "Purchase Order {$label} berstatus {$purchaseOrder->status} dan tidak dapat dibuatkan Invoice.",
                    ], 422);
                }
            }

            $resolvedPoId = $purchaseOrder
                ? (int) $purchaseOrder->id
                : $requestedPoId;

            $resolvedPoRef = $rawPoRef !== ''
                ? $rawPoRef
                : trim((string) ($purchaseOrder->po_number ?? $purchaseOrder->customer_po_number ?? ''));

            // Cegah duplikasi: 1 PO hanya boleh memiliki 1 Purchase Invoice aktif (cocokkan ID dan kode tanpa prefix "PO-")
            $existingInvoice = $this->findActiveInvoiceForPo($resolvedPoId, $resolvedPoRef);
            if ($existingInvoice) {
                $label = $resolvedPoRef !== '' ? $resolvedPoRef : "PO ID {$resolvedPoId}";
                return response()->json([
                    'message' => "Referensi PO {$label} sudah memiliki Purchase Invoice aktif ({$existingInvoice->invoice_number}) dengan status {$existingInvoice->status}.",
                ], 422);
            }

            $subTotal = 0.0;
            $preparedItems = [];

            foreach ($data['items'] as $item) {
                $qty = (float) $item['qty'];
                $price = (float) $item['unit_price'];
                $disc = (float) ($item['discount'] ?? 0);
                $lineAmount = round($qty * $price * (1 - ($disc / 100)), 2);

                $subTotal += $lineAmount;
                $preparedItems[] = [
                    'part_number' => $item['part_number'] ?? null,
                    'description' => $item['description'],
                    'qty'         => $qty,
                    'unit'        => $item['unit'] ?? 'PCS',
                    'unit_price'  => $price,
                    'discount'    => $disc,
                    'amount'      => $lineAmount,
                ];
            }

            $subTotal = round($subTotal, 2);
            $taxPct = (float) ($data['tax_percentage'] ?? 0);
            $taxAmount = round($subTotal * ($taxPct / 100), 2);
            $hasDiscountColumn = Schema::hasColumn('purchase_invoice_items', 'discount');
            $hasPoRefColumn = Schema::hasColumn('purchase_invoices', 'po_reference');

            $notesToSave = !empty(trim((string) ($data['notes'] ?? '')))
                ? $data['notes']
                : ($resolvedPoRef !== '' ? "Reff PO. No. : {$resolvedPoRef}" : null);

            $invoicePayload = [
                'invoice_number'          => $this->rp->nomorBerikut('PI', PurchaseInvoice::class, 'invoice_number'),
                'supplier_invoice_number' => $data['supplier_invoice_number'] ?? null,
                'supplier_id'             => $data['supplier_id'],
                'purchase_order_id'       => $resolvedPoId,
                'receive_item_id'         => $data['receive_item_id'] ?? null,
                'invoice_date'            => $data['invoice_date'],
                'due_date'                => $data['due_date'] ?? null,
                'sub_total'               => $subTotal,
                'tax_percentage'          => $taxPct,
                'tax_amount'              => $taxAmount,
                'grand_total'             => round($subTotal + $taxAmount, 2),
                'debit_account_id'        => is_numeric($data['debit_account_id'] ?? null) ? (int) $data['debit_account_id'] : 1,
                'status'                  => 'UNPAID',
                'journal_status'          => 'UNPOSTED',
                'notes'                   => $notesToSave,
                'created_by'              => $request->user()?->id,
                'updated_by'              => $request->user()?->id,
            ];

            if ($hasPoRefColumn) {
                $invoicePayload['po_reference'] = $resolvedPoRef !== '' ? $resolvedPoRef : null;
            }

            // Matikan pengecekan foreign key sementara dan pastikan selalu diaktifkan kembali
            Schema::disableForeignKeyConstraints();

            try {
                $invoice = PurchaseInvoice::create($invoicePayload);

                foreach ($preparedItems as $itemRow) {
                    $payloadItem = [
                        'purchase_invoice_id' => $invoice->id,
                        'part_number'         => $itemRow['part_number'],
                        'description'         => $itemRow['description'],
                        'qty'                 => $itemRow['qty'],
                        'unit'                => $itemRow['unit'],
                        'unit_price'          => $itemRow['unit_price'],
                        'amount'              => $itemRow['amount'],
                    ];

                    if ($hasDiscountColumn) {
                        $payloadItem['discount'] = $itemRow['discount'];
                    }

                    PurchaseInvoiceItem::create($payloadItem);
                }
            } finally {
                Schema::enableForeignKeyConstraints();
            }

            return response()->json($invoice->load(['supplier', 'items']), 201);
        });
    }

    public function update(Request $request, PurchaseInvoice $purchaseInvoice)
    {
        // Izinkan pembaruan status pelunasan (Tandai Lunas) dari halaman Purchase Invoice
        if ($request->has('status')) {
            $incomingStatus = strtoupper(trim((string) $request->input('status')));
            if (!in_array($incomingStatus, ['UNPAID', 'PARTIAL', 'PAID', 'LUNAS', 'CANCELLED'], true)) {
                return response()->json(['message' => 'Status tagihan tidak valid.'], 422);
            }
            $normalizedStatus = $incomingStatus === 'LUNAS' ? 'PAID' : $incomingStatus;
            $newStatusLower = strtolower($normalizedStatus);

            DB::beginTransaction();
            try {
                $locked = PurchaseInvoice::whereKey($purchaseInvoice->id)->lockForUpdate()->firstOrFail();
                $oldStatus = strtolower(trim((string) ($locked->status ?? '')));

                // Cegah reaktivasi faktur Cancelled jika PO-nya sudah diambil faktur aktif lain
                if (
                    in_array($oldStatus, self::INACTIVE_INVOICE_STATUSES, true) &&
                    !in_array($newStatusLower, self::INACTIVE_INVOICE_STATUSES, true)
                ) {
                    $poRef = $this->extractPoReference(
                        Schema::hasColumn('purchase_invoices', 'po_reference') ? ($locked->po_reference ?? null) : null,
                        $locked->notes
                    );
                    $poId = !empty($locked->purchase_order_id) ? (int) $locked->purchase_order_id : null;
                    $conflict = $this->findActiveInvoiceForPo($poId, $poRef, $locked->id);
                    if ($conflict) {
                        DB::rollBack();
                        $label = $poRef !== '' ? $poRef : "PO ID {$poId}";
                        return response()->json([
                            'message' => "Referensi PO {$label} sudah memiliki Purchase Invoice aktif lain ({$conflict->invoice_number}).",
                        ], 422);
                    }
                }

                $locked->update([
                    'status'     => $normalizedStatus,
                    'updated_by' => $request->user()?->id,
                ]);

                DB::commit();

                return response()->json([
                    'message' => "Status tagihan {$locked->invoice_number} diperbarui menjadi {$normalizedStatus}.",
                    'data'    => $locked->fresh()->load(['supplier', 'items']),
                ]);
            } catch (\Throwable $e) {
                DB::rollBack();
                throw $e;
            }
        }

        if ($purchaseInvoice->journal_status === 'POSTED') {
            return response()->json([
                'message' => "Tagihan {$purchaseInvoice->invoice_number} sudah diposting. Gunakan pembatalan/koreksi, bukan edit.",
            ], 422);
        }

        return response()->json(['message' => 'Tagihan yang belum diposting dapat dihapus lalu dibuat ulang.'], 422);
    }

    public function destroy(PurchaseInvoice $purchaseInvoice)
    {
        if ($purchaseInvoice->journal_status === 'POSTED') {
            return response()->json(['message' => 'Tagihan yang sudah diposting tidak dapat dihapus.'], 422);
        }
        if ($purchaseInvoice->allocations()->exists()) {
            return response()->json(['message' => 'Tagihan sudah memiliki pembayaran dan tidak dapat dihapus.'], 422);
        }

        DB::transaction(function () use ($purchaseInvoice) {
            $purchaseInvoice->items()->delete();
            $purchaseInvoice->delete();
        });

        return response()->json(['message' => 'Tagihan dihapus.']);
    }

    public function post(Request $request, PurchaseInvoice $purchaseInvoice)
    {
        DB::beginTransaction();

        try {
            $invoice = PurchaseInvoice::whereKey($purchaseInvoice->id)->lockForUpdate()->firstOrFail();

            if ($invoice->journal_status === 'POSTED') {
                DB::rollBack();
                return response()->json(['message' => "Tagihan {$invoice->invoice_number} sudah diposting."], 422);
            }
            if ($invoice->status === 'CANCELLED') {
                DB::rollBack();
                return response()->json(['message' => 'Tagihan dibatalkan.'], 422);
            }
            if ((float) $invoice->grand_total <= 0) {
                DB::rollBack();
                return response()->json(['message' => 'Nilai tagihan harus lebih dari nol.'], 422);
            }

            $utang = $this->rp->akunKontrolOrFail('utang');
            $debitAkun = $invoice->debitAccount ?: Account::selectable()->find($invoice->debit_account_id);

            if (! $debitAkun || ! $debitAkun->is_active || $debitAkun->is_header) {
                DB::rollBack();
                return response()->json(['message' => 'Akun debit tagihan tidak valid/aktif.'], 422);
            }

            $subTotal  = round((float) $invoice->sub_total, 2);
            $taxAmount = round((float) $invoice->tax_amount, 2);
            $grand     = round((float) $invoice->grand_total, 2);

            $pajakKode = config('accounting.pajak_masukan_kode');
            $pajak = ($taxAmount > 0 && $pajakKode)
                ? Account::selectable()->where('nomor_akun', $pajakKode)->first()
                : null;

            $debitUtama = $pajak ? $subTotal : round($subTotal + $taxAmount, 2);

            $lines = [[
                'account_id' => $debitAkun->id,
                'debit'      => $debitUtama,
                'kredit'     => 0,
                'memo'       => "Tagihan {$invoice->invoice_number}",
            ]];

            if ($pajak && $taxAmount > 0) {
                $lines[] = [
                    'account_id' => $pajak->id,
                    'debit'      => $taxAmount,
                    'kredit'     => 0,
                    'memo'       => 'Pajak Masukan',
                ];
            }

            $lines[] = [
                'account_id' => $utang->id,
                'debit'      => 0,
                'kredit'     => $grand,
                'memo'       => "Utang {$invoice->invoice_number}",
            ];

            $totalDebit = round(array_sum(array_column($lines, 'debit')), 2);

            if (abs($totalDebit - $grand) > 0.009) {
                $lines = [
                    ['account_id' => $debitAkun->id, 'debit' => $grand, 'kredit' => 0, 'memo' => "Tagihan {$invoice->invoice_number}"],
                    ['account_id' => $utang->id, 'debit' => 0, 'kredit' => $grand, 'memo' => "Utang {$invoice->invoice_number}"],
                ];
            }

            $supplier = Supplier::find($invoice->supplier_id);

            $voucher = $this->rp->buatDanPostingJurnal($request, [
                'tanggal'       => optional($invoice->invoice_date)->toDateString() ?: now()->toDateString(),
                'jenis'         => 'Voucher Pembelian',
                'keterangan'    => "Pengakuan utang tagihan {$invoice->invoice_number}"
                    . ($invoice->supplier_invoice_number ? " (Faktur supplier: {$invoice->supplier_invoice_number})" : ''),
                'no_referensi'  => $invoice->supplier_invoice_number ?: $invoice->invoice_number,
                'pihak_terkait' => $supplier?->supplier_name,
                'kas_bank'      => null,
                'lines'         => $lines,
            ]);

            $invoice->update([
                'journal_status'     => 'POSTED',
                'journal_voucher_id' => $voucher->id,
                'updated_by'         => $request->user()?->id,
            ]);

            DB::commit();

            return response()->json([
                'message' => "Tagihan {$invoice->invoice_number} berhasil diposting.",
                'data'    => $invoice->fresh()->load(['supplier', 'items']),
            ]);
        } catch (\Throwable $e) {
            DB::rollBack();
            throw $e;
        }
    }

    private function extractPoReference(?string $directRef, ?string $notes): string
    {
        $cleanDirect = trim((string) $directRef);
        if ($cleanDirect !== '' && $cleanDirect !== '-') {
            return $cleanDirect;
        }

        $cleanNotes = trim((string) $notes);
        if ($cleanNotes === '' || $cleanNotes === '-') {
            return '';
        }

        if (preg_match('/Re(?:f|ff)\.?\s*PO\.?(?:\s*No\.?)?\s*:?\s*([^|,;\n]+)/i', $cleanNotes, $matches)) {
            $extracted = trim($matches[1]);
            return $extracted === '-' ? '' : $extracted;
        }

        if (!preg_match('/\s/', $cleanNotes)) {
            return $cleanNotes;
        }

        return '';
    }

    private function normalizePoCode(?string $value): string
    {
        $clean = trim((string) preg_replace('/^\s*Re(?:f|ff)\.?\s*PO\.?(?:\s*No\.?)?\s*:?\s*/i', '', (string) $value));
        $clean = strtolower($clean);
        if ($clean === '' || $clean === '-') {
            return '';
        }

        return (string) preg_replace('/^po[-\/\s]+/', '', $clean);
    }

    private function resolvePurchaseOrder(?int $purchaseOrderId, string $rawPoRef): ?object
    {
        if (!Schema::hasTable('purchase_orders')) {
            return null;
        }

        $hasPoNoCol = Schema::hasColumn('purchase_orders', 'po_number');
        $hasCustPoNoCol = Schema::hasColumn('purchase_orders', 'customer_po_number');

        if ($purchaseOrderId && $purchaseOrderId > 0) {
            $po = DB::table('purchase_orders')->where('id', $purchaseOrderId)->first();
            if ($po) {
                return $po;
            }
        }

        $normalizedRef = $this->normalizePoCode($rawPoRef);
        if ($normalizedRef === '' || (!$hasPoNoCol && !$hasCustPoNoCol)) {
            return null;
        }

        $escaped = addcslashes($normalizedRef, '%_\\');
        $candidates = DB::table('purchase_orders')
            ->where(function ($query) use ($escaped, $hasPoNoCol, $hasCustPoNoCol) {
                $added = false;
                if ($hasPoNoCol) {
                    $query->where('po_number', 'like', "%{$escaped}%");
                    $added = true;
                }
                if ($hasCustPoNoCol) {
                    $method = $added ? 'orWhere' : 'where';
                    $query->{$method}('customer_po_number', 'like', "%{$escaped}%");
                }
            })
            ->get();

        foreach ($candidates as $candidate) {
            $poNo = $hasPoNoCol ? (string) ($candidate->po_number ?? '') : '';
            $custPoNo = $hasCustPoNoCol ? (string) ($candidate->customer_po_number ?? '') : '';
            if (
                ($poNo !== '' && $this->normalizePoCode($poNo) === $normalizedRef) ||
                ($custPoNo !== '' && $this->normalizePoCode($custPoNo) === $normalizedRef)
            ) {
                return $candidate;
            }
        }

        return null;
    }

    private function findActiveInvoiceForPo(?int $purchaseOrderId, string $poRef, ?int $excludeId = null): ?PurchaseInvoice
    {
        $normalizedRef = $this->normalizePoCode($poRef);
        $hasPoId = $purchaseOrderId !== null && $purchaseOrderId > 0;
        $hasPoIdCol = Schema::hasColumn('purchase_invoices', 'purchase_order_id');
        $hasPoRefCol = Schema::hasColumn('purchase_invoices', 'po_reference');

        if ((!$hasPoId || !$hasPoIdCol) && $normalizedRef === '') {
            return null;
        }

        $likePattern = null;
        if ($normalizedRef !== '') {
            $escaped = addcslashes($normalizedRef, '%_\\');
            $likePattern = "%{$escaped}%";
        }

        $candidates = PurchaseInvoice::query()
            ->when($excludeId, fn($q) => $q->where('id', '!=', $excludeId))
            ->whereNotIn(DB::raw("LOWER(COALESCE(status, ''))"), self::INACTIVE_INVOICE_STATUSES)
            ->where(function ($query) use ($hasPoId, $hasPoIdCol, $purchaseOrderId, $likePattern, $hasPoRefCol) {
                $added = false;
                if ($hasPoId && $hasPoIdCol) {
                    $query->where('purchase_order_id', $purchaseOrderId);
                    $added = true;
                }
                if ($likePattern !== null) {
                    $method = $added ? 'orWhere' : 'where';
                    $query->{$method}('notes', 'like', $likePattern);
                    if ($hasPoRefCol) {
                        $query->orWhere('po_reference', 'like', $likePattern);
                    }
                }
            })
            ->lockForUpdate()
            ->get();

        foreach ($candidates as $candidate) {
            if ($hasPoId && $hasPoIdCol && (int) ($candidate->purchase_order_id ?? 0) === $purchaseOrderId) {
                return $candidate;
            }
            if ($normalizedRef !== '') {
                $candRef = $this->extractPoReference(
                    $hasPoRefCol ? ($candidate->po_reference ?? null) : null,
                    $candidate->notes ?? null
                );
                if ($candRef !== '' && $this->normalizePoCode($candRef) === $normalizedRef) {
                    return $candidate;
                }
            }
        }

        return null;
    }
}