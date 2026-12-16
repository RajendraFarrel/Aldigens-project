<?php

namespace App\Http\Controllers;

use Illuminate\Http\Request;
use App\Models\Invoice;
use App\Models\InvoiceItem;
use App\Models\SalesOrder;
use App\Models\DeliveryOrder;
use App\Models\Account;
use App\Models\Customer;
use App\Services\ReceivablePayableService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Validation\ValidationException;

class InvoiceController extends Controller
{
    public function __construct(private ReceivablePayableService $rp)
    {
    }

    public function index()
    {
        $invoices = Invoice::with(['salesOrder', 'deliveryOrder', 'items'])
            ->latest()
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
            $invoiceNumber = trim((string) ($data['invoice_number'] ?? ''))
                ?: ('INV-' . date('Ymd') . '-' . rand(1000, 9999));

            $invoiceDate = !empty($data['date'])
                ? date('Y-m-d', strtotime($data['date']))
                : (!empty($data['invoice_date']) ? date('Y-m-d', strtotime($data['invoice_date'])) : now()->format('Y-m-d'));

            $dueDate = !empty($data['due_date'])
                ? date('Y-m-d', strtotime($data['due_date']))
                : now()->addDays(30)->format('Y-m-d');

            $taxPercentage = isset($data['tax_percentage']) ? (float) $data['tax_percentage'] : 0;
            $doRef = $data['do_reference'] ?? $data['do_number'] ?? null;

            $deliveryOrder = $doRef ? DeliveryOrder::where('do_number', $doRef)->first() : null;
            $salesOrder = $deliveryOrder && $deliveryOrder->sales_order_id
                ? SalesOrder::find($deliveryOrder->sales_order_id)
                : null;
            $customer = !empty($data['customer_name'])
                ? Customer::where('customer_name', $data['customer_name'])->first()
                : null;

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
                $headerData['do_reference'] = $doRef;
            }
            if (Schema::hasColumn('invoices', 'do_number')) {
                $headerData['do_number'] = $doRef;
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
            $items = $data['items'] ?? [];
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

            if ($deliveryOrder && in_array($deliveryOrder->status, ['Ready', 'Ready to Ship', 'Shipped', 'Delivered', 'Approved'])) {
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

        $invoice = Invoice::find($id);

        if (!$invoice) {
            return response()->json([
                'status'  => 'error',
                'message' => 'Invoice tidak ditemukan.',
            ], 404);
        }

        $invoice->update(['status' => $validated['status']]);

        return response()->json([
            'status'  => 'success',
            'message' => 'Status Invoice berhasil diperbarui.',
            'data'    => $invoice->load('items'),
        ], 200);
    }
}