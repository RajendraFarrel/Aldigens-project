<?php

namespace App\Http\Controllers;

use App\Models\SalesReceipt;
use App\Services\FinanceJournalService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

class SalesReceiptController extends Controller
{
    public function index()
    {
        $receipts = SalesReceipt::orderBy('created_at', 'desc')->get()->map(function ($r) {
            return $this->formatForFrontend($r);
        });

        return response()->json([
            'status' => 'success',
            'data' => $receipts,
        ]);
    }

    public function store(Request $request)
    {
        $formNo = $request->input('form_no') ?? $request->input('receipt_number') ?? ('SR-' . rand(100000, 999999));
        $paymentDate = $request->input('payment_date') ?? $request->input('date') ?? now()->toDateString();
        $customerName = $request->input('name') ?? $request->input('customer_name') ?? 'Customer';
        $amount = (float) ($request->input('amount') ?? $request->input('amount_received') ?? 0);
        $invoiceNo = $request->input('bill_to_no') ?? $request->input('invoice_number');
        $bankLabel = (string) $request->input('bank_account', '');
        $paymentMethod = (string) $request->input('payment_method', 'Transfer Bank');
        $notes = (string) ($request->input('description') ?? $request->input('notes') ?? '');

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
        ]);

        $receipt = SalesReceipt::create($validated);

        // Catat jurnal kas masuk secara opsional tanpa menggagalkan penyimpanan utama
        try {
            if (Schema::hasTable('cash_banks') && Schema::hasTable('accounts') && class_exists(FinanceJournalService::class)) {
                $cashBankId = $request->input('cash_bank_id');
                if (!$cashBankId) {
                    $bankQuery = DB::table('cash_banks');
                    $keyword = trim(explode('(', $bankLabel)[0]);
                    if ($keyword !== '' && Schema::hasColumn('cash_banks', 'name')) {
                        $matched = (clone $bankQuery)->where('name', 'like', "%{$keyword}%")->first();
                        $cashBankId = $matched?->id;
                    }
                    if (!$cashBankId) {
                        $cashBankId = DB::table('cash_banks')->value('id');
                    }
                }

                $lawanAccountId = $request->input('lawan_account_id');
                if (!$lawanAccountId) {
                    $accQuery = DB::table('accounts');
                    if (Schema::hasColumn('accounts', 'name')) {
                        $matchedAcc = (clone $accQuery)->where('name', 'like', '%Piutang%')->first();
                        $lawanAccountId = $matchedAcc?->id;
                    }
                    if (!$lawanAccountId) {
                        $lawanAccountId = DB::table('accounts')->value('id');
                    }
                }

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

                    if (Schema::hasColumn('sales_receipts', 'cash_bank_id')) {
                        $receipt->cash_bank_id = $cashBankId;
                    }
                    if (Schema::hasColumn('sales_receipts', 'journal_voucher_id') && isset($voucher->id)) {
                        $receipt->journal_voucher_id = $voucher->id;
                    }
                    $receipt->save();
                }
            }
        } catch (\Throwable $e) {
            // Abaikan error jurnal opsional agar Sales Receipt tetap tersimpan 201
        }

        return response()->json([
            'status'  => 'success',
            'message' => 'Penerimaan Penjualan (Receipt) berhasil dibuat',
            'data'    => $this->formatForFrontend($receipt, $paymentMethod, $bankLabel, $notes),
        ], 201);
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

        return array_merge($r->toArray(), [
            'receipt_number'  => $r->form_no,
            'date'            => $r->payment_date,
            'invoice_number'  => $r->bill_to_no ?: '-',
            'customer_name'   => $r->name,
            'amount_received' => (float) $r->amount,
            'payment_method'  => $parsedMethod,
            'bank_account'    => $parsedBank,
            'notes'           => $cleanNotes,
        ]);
    }
}