<?php

namespace App\Http\Controllers;

use App\Models\SalesReceipt;
use App\Models\Invoice;
use App\Services\FinanceJournalService;
use App\Services\ReceivablePayableService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

class SalesReceiptController extends Controller
{
    public function index()
    {
        $receipts = SalesReceipt::orderByDesc('payment_date')
            ->orderByDesc('id')
            ->get()
            ->map(fn ($r) => $this->formatForFrontend($r));

        return response()->json([
            'status' => 'success',
            'data'   => $receipts,
        ]);
    }

    public function show($id)
    {
        $receipt = SalesReceipt::find($id);
        if (!$receipt) {
            return response()->json([
                'status'  => 'error',
                'message' => 'Data Sales Receipt tidak ditemukan.',
            ], 404);
        }

        return response()->json([
            'status' => 'success',
            'data'   => $this->formatForFrontend($receipt),
        ]);
    }

    public function store(Request $request)
    {
        $formNo = trim((string) ($request->input('form_no') ?? $request->input('receipt_number') ?? ''));
        if ($formNo === '') {
            $formNo = 'SR-' . date('Ymd') . '-' . rand(100, 999);
        }

        $rawDate = $request->input('payment_date') ?? $request->input('date') ?? now()->toDateString();
        $paymentDate = date('Y-m-d', strtotime((string) $rawDate));
        $customerName = trim((string) ($request->input('name') ?? $request->input('customer_name') ?? 'Customer'));
        $amount = round((float) ($request->input('amount') ?? $request->input('amount_received') ?? 0), 2);
        $invoiceNo = trim((string) ($request->input('bill_to_no') ?? $request->input('invoice_number') ?? ''));
        $bankLabel = trim((string) $request->input('bank_account', ''));
        $paymentMethod = trim((string) $request->input('payment_method', 'Transfer Bank'));
        $notes = trim((string) ($request->input('description') ?? $request->input('notes') ?? ''));

        $request->merge([
            'form_no'      => $formNo,
            'payment_date' => $paymentDate,
            'bill_to_no'   => ($invoiceNo === '-' || $invoiceNo === '') ? null : $invoiceNo,
            'name'         => $customerName,
            'amount'       => $amount,
            'description'  => trim(($bankLabel !== '' ? "[{$paymentMethod} - {$bankLabel}] " : '') . $notes),
        ]);

        $validated = $request->validate([
            'form_no'      => 'required|string|unique:sales_receipts,form_no',
            'payment_date' => 'required|date',
            'bill_to_no'   => 'nullable|string',
            'name'         => 'required|string',
            'cheque_no'    => 'nullable|string',
            'cheque_date'  => 'nullable|date',
            'amount'       => 'required|numeric|min:0.01',
            'reconciled'   => 'boolean',
            'description'  => 'nullable|string',
        ], [
            'form_no.unique' => "Nomor kwitansi {$formNo} sudah terdaftar.",
            'amount.min'     => 'Nominal pembayaran diterima harus lebih besar dari 0.',
        ]);

        DB::beginTransaction();
        try {
            $receipt = SalesReceipt::create($validated);

            // Sinkronkan status & saldo terbayar Invoice terkait secara otomatis
            if (!empty($validated['bill_to_no']) && Schema::hasTable('invoices')) {
                $this->syncInvoicePaymentStatus($validated['bill_to_no']);
            }

            DB::commit();
        } catch (\Throwable $e) {
            DB::rollBack();
            return response()->json([
                'status'  => 'error',
                'message' => 'Gagal menyimpan Sales Receipt: ' . $e->getMessage(),
            ], 500);
        }

        // Catat jurnal kas masuk secara opsional tanpa menggagalkan penyimpanan utama
        try {
            if (Schema::hasTable('cash_banks') && Schema::hasTable('accounts') && class_exists(FinanceJournalService::class)) {
                $cashBankId = $this->resolveCashBankId($request->input('cash_bank_id'), $bankLabel);
                $lawanAccountId = $this->resolvePiutangAccountId($request->input('lawan_account_id'));

                if ($cashBankId && $lawanAccountId) {
                    $finance = app(FinanceJournalService::class);
                    $voucher = $finance->cashMovement(
                        request: $request,
                        cashBankId: (int) $cashBankId,
                        counterAccountId: (int) $lawanAccountId,
                        direction: 'in',
                        amount: (float) $validated['amount'],
                        date: $validated['payment_date'],
                        keterangan: 'Penerimaan penjualan ' . $validated['form_no'] . ' - ' . $validated['name'],
                        noReferensi: $validated['form_no'],
                        pihak: $validated['name']
                    );

                    $dirty = false;
                    if (Schema::hasColumn('sales_receipts', 'cash_bank_id')) {
                        $receipt->cash_bank_id = $cashBankId;
                        $dirty = true;
                    }
                    if (Schema::hasColumn('sales_receipts', 'journal_voucher_id') && isset($voucher->id)) {
                        $receipt->journal_voucher_id = $voucher->id;
                        $dirty = true;
                    }
                    if ($dirty) {
                        $receipt->save();
                    }
                }
            }
        } catch (\Throwable $e) {
            // Abaikan error jurnal opsional agar Sales Receipt tetap tersimpan 201
        }

        return response()->json([
            'status'  => 'success',
            'message' => 'Penerimaan Penjualan (Receipt) berhasil dibuat!',
            'data'    => $this->formatForFrontend($receipt->fresh(), $paymentMethod, $bankLabel, $notes),
        ], 201);
    }

    public function destroy($id)
    {
        $receipt = SalesReceipt::find($id);
        if (!$receipt) {
            return response()->json([
                'status'  => 'error',
                'message' => 'Data Sales Receipt tidak ditemukan.',
            ], 404);
        }

        DB::beginTransaction();
        try {
            $invoiceNo = $receipt->bill_to_no;
            $receipt->delete();

            if (!empty($invoiceNo) && Schema::hasTable('invoices')) {
                $this->syncInvoicePaymentStatus($invoiceNo);
            }

            DB::commit();

            return response()->json([
                'status'  => 'success',
                'message' => 'Sales Receipt berhasil dihapus dan saldo piutang diperbarui.',
            ]);
        } catch (\Throwable $e) {
            DB::rollBack();
            return response()->json([
                'status'  => 'error',
                'message' => 'Gagal menghapus Sales Receipt: ' . $e->getMessage(),
            ], 500);
        }
    }

    private function syncInvoicePaymentStatus(string $invoiceNumber): void
    {
        $invoice = Invoice::where('invoice_number', $invoiceNumber)->first();
        if (!$invoice || $invoice->status === 'Cancelled') {
            return;
        }

        $totalPaid = round((float) SalesReceipt::where('bill_to_no', $invoiceNumber)->sum('amount'), 2);
        $grandTotal = round((float) ($invoice->grand_total ?? 0), 2);

        $newStatus = 'Unpaid';
        if ($totalPaid > 0 && $grandTotal > 0 && $totalPaid >= ($grandTotal - 0.01)) {
            $newStatus = 'Paid';
        } elseif ($totalPaid > 0) {
            $newStatus = 'Partial';
        }

        $updateData = ['status' => $newStatus];
        if (Schema::hasColumn('invoices', 'paid_amount')) {
            $updateData['paid_amount'] = $totalPaid;
        }

        $invoice->update($updateData);
    }

    private function resolveCashBankId($explicitId, string $bankLabel): ?int
    {
        if (!empty($explicitId)) {
            return (int) $explicitId;
        }

        $cols = Schema::getColumnListing('cash_banks');
        $searchableCols = array_values(array_intersect(
            ['nama_bank', 'nama_akun', 'name', 'account_name', 'nomor_rekening', 'account_number'],
            $cols
        ));

        $keyword = trim(explode('(', $bankLabel)[0]);
        if ($keyword !== '' && !empty($searchableCols)) {
            $matched = DB::table('cash_banks')
                ->where(function ($q) use ($searchableCols, $keyword) {
                    foreach ($searchableCols as $col) {
                        $q->orWhere($col, 'like', "%{$keyword}%");
                    }
                })
                ->first();
            if ($matched?->id) {
                return (int) $matched->id;
            }
        }

        $firstId = DB::table('cash_banks')->value('id');
        return $firstId ? (int) $firstId : null;
    }

    private function resolvePiutangAccountId($explicitId): ?int
    {
        if (!empty($explicitId)) {
            return (int) $explicitId;
        }

        if (class_exists(ReceivablePayableService::class)) {
            try {
                $akun = app(ReceivablePayableService::class)->akunKontrolOrFail('piutang');
                if ($akun?->id) {
                    return (int) $akun->id;
                }
            } catch (\Throwable $e) {
                // lanjut ke pencarian nama akun
            }
        }

        $cols = Schema::getColumnListing('accounts');
        $nameCol = in_array('nama_akun', $cols, true) ? 'nama_akun' : (in_array('name', $cols, true) ? 'name' : null);

        if ($nameCol) {
            $matched = DB::table('accounts')
                ->where($nameCol, 'like', '%Piutang%')
                ->orderBy('id')
                ->first();
            if ($matched?->id) {
                return (int) $matched->id;
            }
        }

        return null;
    }

    private function formatForFrontend(SalesReceipt $r, ?string $paymentMethod = null, ?string $bankLabel = null, ?string $rawNotes = null): array
    {
        $desc = (string) ($r->description ?? '');
        $parsedMethod = $paymentMethod ?? 'Transfer Bank';
        $parsedBank = $bankLabel ?? 'Bank Permata (070.224.339-4)';
        $cleanNotes = $rawNotes ?? $desc;

        if ($rawNotes === null && preg_match('/^\[(.*?)\s-\s(.*?)\]\s*(.*)$/s', $desc, $m)) {
            $parsedMethod = $m[1];
            $parsedBank = $m[2];
            $cleanNotes = $m[3];
        }

        $rawDate = (string) ($r->payment_date ?? $r->created_at ?? '');
        $cleanDate = str_contains($rawDate, 'T') ? explode('T', $rawDate)[0] : substr($rawDate, 0, 10);

        return array_merge($r->toArray(), [
            'receipt_number'  => $r->form_no,
            'date'            => $cleanDate,
            'invoice_number'  => $r->bill_to_no ?: '-',
            'customer_name'   => $r->name,
            'amount_received' => (float) $r->amount,
            'payment_method'  => $parsedMethod,
            'bank_account'    => $parsedBank,
            'notes'           => $cleanNotes,
        ]);
    }
}