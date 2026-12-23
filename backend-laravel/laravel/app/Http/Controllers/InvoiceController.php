<?php

namespace App\Http\Controllers;

use Illuminate\Http\Request;
use App\Models\Invoice;
use App\Models\InvoiceItem;
use App\Models\SalesOrder;
use App\Models\DeliveryOrder;
use App\Models\InventoryTransaction;
use App\Models\Account;
use App\Models\Customer;
use App\Services\ReceivablePayableService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Validation\ValidationException;

class InvoiceController extends Controller
{
    private const INACTIVE_INVOICE_STATUSES = ['cancelled', 'batal', 'void', 'rejected'];
    private const BILLABLE_DO_STATUSES = ['ready', 'ready to ship', 'shipped', 'delivered', 'approved', 'bast signed'];
    private const INACTIVE_DO_STATUSES = ['cancelled', 'batal', 'void', 'rejected', 'waiting production', 'in production'];

    public function __construct(private ReceivablePayableService $rp)
    {
    }

    public function index()
    {
        $invoices = Invoice::with(['salesOrder', 'deliveryOrder', 'items'])
            ->latest()
            ->orderByDesc('id')
            ->get();

        return response()->json([
            'status' => 'success',
            'data'   => $invoices,
        ], 200);
    }

    public function store(Request $request)
    {
        $data = $request->all();

        DB::beginTransaction();

        try {
            $items = $data['items'] ?? [];
            if (!is_array($items) || count($items) === 0) {
                DB::rollBack();
                return response()->json([
                    'status'  => 'error',
                    'message' => 'Minimal harus ada 1 barang/jasa untuk ditagih.',
                ], 422);
            }

            $invoiceNumber = trim((string) ($data['invoice_number'] ?? ''))
                ?: ('INV-' . date('Ymd') . '-' . rand(1000, 9999));

            if (Invoice::whereRaw('LOWER(TRIM(invoice_number)) = ?', [strtolower($invoiceNumber)])->exists()) {
                DB::rollBack();
                return response()->json([
                    'status'  => 'error',
                    'message' => "Nomor Invoice {$invoiceNumber} sudah digunakan. Silakan gunakan nomor lain.",
                ], 422);
            }

            $invoiceDate = !empty($data['date'])
                ? date('Y-m-d', strtotime($data['date']))
                : (!empty($data['invoice_date']) ? date('Y-m-d', strtotime($data['invoice_date'])) : now()->format('Y-m-d'));

            $dueDate = !empty($data['due_date'])
                ? date('Y-m-d', strtotime($data['due_date']))
                : now()->addDays(30)->format('Y-m-d');

            $taxPercentage = isset($data['tax_percentage']) ? (float) $data['tax_percentage'] : 0;

            $deliveryOrderId = !empty($data['delivery_order_id']) ? (int) $data['delivery_order_id'] : null;
            $rawDoRef = trim((string) ($data['do_reference'] ?? $data['do_number'] ?? ''));
            if ($rawDoRef === '-') {
                $rawDoRef = '';
            }

            $deliveryOrder = null;
            if ($deliveryOrderId) {
                $deliveryOrder = DeliveryOrder::lockForUpdate()->find($deliveryOrderId);
            }
            if (!$deliveryOrder && $rawDoRef !== '') {
                $deliveryOrder = DeliveryOrder::whereRaw('LOWER(TRIM(do_number)) = ?', [strtolower($rawDoRef)])
                    ->lockForUpdate()
                    ->first();
            }

            $resolvedDoRef = trim((string) ($deliveryOrder?->do_number ?? $rawDoRef));

            // Validasi status DO agar DO yang belum siap atau sudah ditagih tidak bisa dibuatkan Invoice lagi
            if ($deliveryOrder) {
                $doStatusLower = strtolower(trim((string) ($deliveryOrder->status ?? '')));
                if ($doStatusLower === 'invoiced') {
                    DB::rollBack();
                    return response()->json([
                        'status'  => 'error',
                        'message' => "Delivery Order {$deliveryOrder->do_number} sudah berstatus Invoiced.",
                    ], 422);
                }
                if (in_array($doStatusLower, self::INACTIVE_DO_STATUSES, true)) {
                    DB::rollBack();
                    return response()->json([
                        'status'  => 'error',
                        'message' => "Delivery Order {$deliveryOrder->do_number} berstatus {$deliveryOrder->status} dan belum/tidak dapat dibuatkan Invoice.",
                    ], 422);
                }
            }

            // Cegah duplikasi: 1 DO / BAST hanya boleh memiliki 1 Invoice aktif
            $existingInvoice = $this->findActiveInvoiceForDo($deliveryOrder, $resolvedDoRef);
            if ($existingInvoice) {
                DB::rollBack();
                return response()->json([
                    'status'  => 'error',
                    'message' => "Referensi {$resolvedDoRef} sudah memiliki Invoice aktif ({$existingInvoice->invoice_number}) dengan status {$existingInvoice->status}.",
                ], 422);
            }

            $salesOrder = $deliveryOrder && $deliveryOrder->sales_order_id
                ? SalesOrder::find($deliveryOrder->sales_order_id)
                : null;
            $customer = !empty($data['customer_name'])
                ? Customer::where('customer_name', $data['customer_name'])->first()
                : null;

            $doRefToSave = $resolvedDoRef !== '' ? $resolvedDoRef : null;

            $headerData = [
                'invoice_number'   => $invoiceNumber,
                'due_date'         => $dueDate,
                'customer_name'    => $data['customer_name'] ?? 'Pelanggan Umum',
                'customer_address' => $data['customer_address'] ?? '-',
                'notes'            => $data['notes'] ?? null,
                'status'           => 'Unpaid',
                'sub_total'        => 0,
                'tax_percentage'   => $taxPercentage,
                'tax_amount'       => 0,
                'grand_total'      => 0,
            ];

            if (Schema::hasColumn('invoices', 'date')) {
                $headerData['date'] = $invoiceDate;
            }
            if (Schema::hasColumn('invoices', 'invoice_date')) {
                $headerData['invoice_date'] = $invoiceDate;
            }
            if (Schema::hasColumn('invoices', 'do_reference')) {
                $headerData['do_reference'] = $doRefToSave;
            }
            if (Schema::hasColumn('invoices', 'do_number')) {
                $headerData['do_number'] = $doRefToSave;
            }
            if ($deliveryOrder && Schema::hasColumn('invoices', 'delivery_order_id')) {
                $headerData['delivery_order_id'] = $deliveryOrder->id;
            }
            if ($salesOrder && Schema::hasColumn('invoices', 'sales_order_id')) {
                $headerData['sales_order_id'] = $salesOrder->id;
            }
            if ($customer && Schema::hasColumn('invoices', 'customer_id')) {
                $headerData['customer_id'] = $customer->id;
            }

            $invoice = Invoice::create($headerData);

            $subTotal = 0;
            $hasPartNoCol = Schema::hasColumn('invoice_items', 'part_number');
            $hasDiscountCol = Schema::hasColumn('invoice_items', 'discount');
            $hasTotalCol = Schema::hasColumn('invoice_items', 'total');

            foreach ($items as $item) {
                $qty = (float) ($item['qty'] ?? $item['quantity'] ?? 1);
                $price = (float) ($item['unit_price'] ?? $item['price'] ?? 0);
                $disc = (float) ($item['discount'] ?? $item['discount_percent'] ?? 0);
                $lineAmount = round($qty * $price * (1 - ($disc / 100)), 2);
                $subTotal += $lineAmount;

                $itemPayload = [
                    'invoice_id'  => $invoice->id,
                    'description' => $item['description'] ?? 'Barang / Jasa',
                    'qty'         => $qty,
                    'unit_price'  => $price,
                ];

                if ($hasPartNoCol) {
                    $itemPayload['part_number'] = $item['part_number'] ?? $item['code'] ?? null;
                }
                if ($hasDiscountCol) {
                    $itemPayload['discount'] = $disc;
                }
                if ($hasTotalCol) {
                    $itemPayload['total'] = $lineAmount;
                }

                InvoiceItem::create($itemPayload);
            }

            $subTotal = round($subTotal, 2);
            $taxAmount = round($subTotal * ($taxPercentage / 100), 2);
            $grandTotal = round($subTotal + $taxAmount, 2);

            $invoice->update([
                'sub_total'      => $subTotal,
                'tax_percentage' => $taxPercentage,
                'tax_amount'     => $taxAmount,
                'grand_total'    => $grandTotal,
            ]);

            if ($deliveryOrder && in_array(strtolower(trim((string) $deliveryOrder->status)), self::BILLABLE_DO_STATUSES, true)) {
                $deliveryOrder->update(['status' => 'Invoiced']);
            }

            DB::commit();

            return response()->json([
                'status'  => 'success',
                'message' => 'Invoice berhasil diterbitkan!',
                'data'    => $invoice->load('items'),
            ], 201);

        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json([
                'status'  => 'error',
                'message' => $e->getMessage(),
                'file'    => $e->getFile(),
                'line'    => $e->getLine(),
            ], 500);
        }
    }

    public function show($id)
    {
        $invoice = Invoice::with(['salesOrder', 'deliveryOrder.items', 'items'])->find($id);

        if (!$invoice) {
            return response()->json([
                'status'  => 'error',
                'message' => 'Invoice tidak ditemukan.',
            ], 404);
        }

        return response()->json([
            'status' => 'success',
            'data'   => $invoice,
        ], 200);
    }

    public function update(Request $request, $id)
    {
        return $this->updateStatus($request, $id);
    }

    public function postJurnal(Request $request, $id)
    {
        $invoice = Invoice::find($id);
        if (!$invoice) {
            return response()->json(['status' => 'error', 'message' => 'Invoice tidak ditemukan.'], 404);
        }
        if ($invoice->journal_voucher_id) {
            return response()->json([
                'status' => 'error',
                'message' => "Invoice {$invoice->invoice_number} sudah pernah diposting ke jurnal.",
            ], 422);
        }
        if ($invoice->status === 'Cancelled') {
            return response()->json(['status' => 'error', 'message' => 'Invoice dibatalkan tidak dapat diposting.'], 422);
        }

        $grand = round((float) $invoice->grand_total, 2);
        if ($grand <= 0) {
            return response()->json(['status' => 'error', 'message' => 'Nilai invoice harus lebih dari nol.'], 422);
        }

        $pendapatan = $this->akunPendapatan();
        if (!$pendapatan) {
            return response()->json([
                'status' => 'error',
                'message' => 'Akun Pendapatan Penjualan belum dapat ditentukan. Buat akun tipe Pendapatan di COA '
                    . 'atau set ACCOUNTING_PENDAPATAN_KODE. Posting dibatalkan.',
            ], 422);
        }

        try {
            $piutang = $this->rp->akunKontrolOrFail('piutang');
        } catch (ValidationException $e) {
            return response()->json([
                'status' => 'error',
                'message' => $e->validator->errors()->first('account'),
            ], 422);
        }

        $subTotal  = round((float) $invoice->sub_total, 2);
        $taxAmount = round((float) $invoice->tax_amount, 2);

        $pajakKode = config('accounting.pajak_keluaran_kode');
        $pajak = ($taxAmount > 0 && $pajakKode)
            ? Account::selectable()->where('nomor_akun', $pajakKode)->first()
            : null;

        $kreditPendapatan = $pajak ? $subTotal : round($subTotal + $taxAmount, 2);

        $lines = [
            ['account_id' => $piutang->id, 'debit' => $grand, 'kredit' => 0, 'memo' => "Piutang {$invoice->invoice_number}"],
            ['account_id' => $pendapatan->id, 'debit' => 0, 'kredit' => $kreditPendapatan, 'memo' => "Penjualan {$invoice->invoice_number}"],
        ];
        if ($pajak && $taxAmount > 0) {
            $lines[] = ['account_id' => $pajak->id, 'debit' => 0, 'kredit' => $taxAmount, 'memo' => 'Pajak Keluaran'];
        }

        $totalKredit = round(array_sum(array_column($lines, 'kredit')), 2);
        if (abs($totalKredit - $grand) > 0.009) {
            $lines = [
                ['account_id' => $piutang->id, 'debit' => $grand, 'kredit' => 0, 'memo' => "Piutang {$invoice->invoice_number}"],
                ['account_id' => $pendapatan->id, 'debit' => 0, 'kredit' => $grand, 'memo' => "Penjualan {$invoice->invoice_number}"],
            ];
        }

        DB::beginTransaction();
        try {
            $fresh = Invoice::whereKey($invoice->id)->lockForUpdate()->first();
            if ($fresh->journal_voucher_id) {
                DB::rollBack();
                return response()->json([
                    'status' => 'error',
                    'message' => "Invoice {$fresh->invoice_number} sudah pernah diposting ke jurnal.",
                ], 422);
            }

            $tgl = $fresh->invoice_date ?? $fresh->date;
            $tglStr = $tgl instanceof \Carbon\CarbonInterface
                ? $tgl->toDateString()
                : ($tgl ? date('Y-m-d', strtotime((string) $tgl)) : now()->toDateString());

            $voucher = $this->rp->buatDanPostingJurnal($request, [
                'tanggal'       => $tglStr,
                'jenis'         => 'Voucher Penjualan',
                'keterangan'    => "Pengakuan piutang invoice {$fresh->invoice_number}",
                'no_referensi'  => $fresh->invoice_number,
                'pihak_terkait' => $fresh->customer_name,
                'kas_bank'      => null,
                'lines'         => $lines,
            ]);

            $fresh->update(['journal_voucher_id' => $voucher->id]);
            DB::commit();
        } catch (\Throwable $e) {
            DB::rollBack();
            return response()->json([
                'status' => 'error',
                'message' => 'Posting invoice gagal: ' . $e->getMessage(),
            ], 422);
        }

        return response()->json([
            'status'  => 'success',
            'message' => "Invoice {$invoice->invoice_number} berhasil diposting ke jurnal.",
            'data'    => $invoice->fresh()->load('items'),
        ], 200);
    }

    private function akunPendapatan(): ?Account
    {
        $kode = config('accounting.pendapatan_kode');
        if ($kode) {
            $akun = Account::selectable()->where('nomor_akun', $kode)->first();
            if ($akun) {
                return $akun;
            }
        }

        $kandidat = Account::selectable()
            ->where('tipe_akun', 'Pendapatan')
            ->where(fn ($q) => $q->where('nama_akun', 'like', '%penjualan%'))
            ->orderBy('nomor_akun')
            ->get();

        return $kandidat->count() === 1 ? $kandidat->first() : null;
    }

    public function updateStatus(Request $request, $id)
    {
        $validated = $request->validate([
            'status' => 'required|in:Unpaid,Partial,Paid,Cancelled',
        ]);

        DB::beginTransaction();

        try {
            $invoice = Invoice::lockForUpdate()->find($id);

            if (!$invoice) {
                DB::rollBack();
                return response()->json([
                    'status'  => 'error',
                    'message' => 'Invoice tidak ditemukan.',
                ], 404);
            }

            $oldStatus = strtolower(trim((string) ($invoice->status ?? '')));
            $newStatus = $validated['status'];
            $newStatusLower = strtolower($newStatus);

            $deliveryOrder = $this->findLinkedDeliveryOrder($invoice);
            $doRef = trim((string) ($deliveryOrder?->do_number ?? $invoice->do_reference ?? $invoice->do_number ?? ''));

            // Jika invoice diaktifkan kembali dari Cancelled, pastikan DO belum diambil invoice lain
            if (
                in_array($oldStatus, self::INACTIVE_INVOICE_STATUSES, true) &&
                !in_array($newStatusLower, self::INACTIVE_INVOICE_STATUSES, true) &&
                ($deliveryOrder || ($doRef !== '' && $doRef !== '-'))
            ) {
                $conflict = $this->findActiveInvoiceForDo($deliveryOrder, $doRef, $invoice->id);
                if ($conflict) {
                    DB::rollBack();
                    return response()->json([
                        'status'  => 'error',
                        'message' => "Referensi {$doRef} sudah memiliki Invoice aktif lain ({$conflict->invoice_number}).",
                    ], 422);
                }

                if ($deliveryOrder && in_array(strtolower(trim((string) $deliveryOrder->status)), self::BILLABLE_DO_STATUSES, true)) {
                    $deliveryOrder->update(['status' => 'Invoiced']);
                }
            }

            $invoice->update(['status' => $newStatus]);

            // Jika invoice dibatalkan, kembalikan status DO agar bisa ditagih ulang
            if (
                $newStatusLower === 'cancelled' &&
                $deliveryOrder &&
                strtolower(trim((string) $deliveryOrder->status)) === 'invoiced'
            ) {
                $otherActive = $this->findActiveInvoiceForDo($deliveryOrder, $doRef, $invoice->id);
                if (!$otherActive) {
                    $hasStockDeduction = InventoryTransaction::where('reference_type', 'DO')
                        ->where('reference_id', $deliveryOrder->id)
                        ->exists();
                    $deliveryOrder->update([
                        'status' => $hasStockDeduction ? 'Approved' : 'Ready',
                    ]);
                }
            }

            DB::commit();

            return response()->json([
                'status'  => 'success',
                'message' => 'Status Invoice berhasil diperbarui.',
                'data'    => $invoice->fresh()->load('items'),
            ], 200);
        } catch (\Throwable $e) {
            DB::rollBack();
            return response()->json([
                'status'  => 'error',
                'message' => 'Gagal memperbarui status Invoice: ' . $e->getMessage(),
            ], 500);
        }
    }

    private function findLinkedDeliveryOrder(Invoice $invoice): ?DeliveryOrder
    {
        if (Schema::hasColumn('invoices', 'delivery_order_id') && !empty($invoice->delivery_order_id)) {
            $do = DeliveryOrder::lockForUpdate()->find($invoice->delivery_order_id);
            if ($do) {
                return $do;
            }
        }

        $doRef = trim((string) ($invoice->do_reference ?? $invoice->do_number ?? ''));
        if ($doRef !== '' && $doRef !== '-') {
            return DeliveryOrder::whereRaw('LOWER(TRIM(do_number)) = ?', [strtolower($doRef)])
                ->lockForUpdate()
                ->first();
        }

        return null;
    }

    private function findActiveInvoiceForDo(?DeliveryOrder $deliveryOrder, string $doRef, ?int $excludeInvoiceId = null): ?Invoice
    {
        $normalizedRef = strtolower(trim($doRef));
        if ($normalizedRef === '-') {
            $normalizedRef = '';
        }

        $hasDeliveryOrderIdCol = Schema::hasColumn('invoices', 'delivery_order_id');
        $hasDoReferenceCol = Schema::hasColumn('invoices', 'do_reference');
        $hasDoNumberCol = Schema::hasColumn('invoices', 'do_number');

        $canCheckById = $deliveryOrder !== null && $hasDeliveryOrderIdCol;
        $canCheckByRef = $normalizedRef !== '' && ($hasDoReferenceCol || $hasDoNumberCol);

        if (!$canCheckById && !$canCheckByRef) {
            return null;
        }

        return Invoice::query()
            ->when($excludeInvoiceId, fn ($q) => $q->where('id', '!=', $excludeInvoiceId))
            ->where(function ($query) use (
                $deliveryOrder,
                $normalizedRef,
                $canCheckById,
                $hasDoReferenceCol,
                $hasDoNumberCol
            ) {
                $added = false;
                if ($canCheckById) {
                    $query->where('delivery_order_id', $deliveryOrder->id);
                    $added = true;
                }
                if ($normalizedRef !== '' && $hasDoReferenceCol) {
                    $method = $added ? 'orWhereRaw' : 'whereRaw';
                    $query->{$method}('LOWER(TRIM(do_reference)) = ?', [$normalizedRef]);
                    $added = true;
                }
                if ($normalizedRef !== '' && $hasDoNumberCol) {
                    $method = $added ? 'orWhereRaw' : 'whereRaw';
                    $query->{$method}('LOWER(TRIM(do_number)) = ?', [$normalizedRef]);
                }
            })
            ->whereNotIn(DB::raw("LOWER(COALESCE(status, ''))"), self::INACTIVE_INVOICE_STATUSES)
            ->lockForUpdate()
            ->first();
    }
}