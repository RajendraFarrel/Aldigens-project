<?php

namespace App\Http\Controllers;

use App\Models\PurchaseInvoice;
use App\Models\PurchasePayment;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Validation\ValidationException;

class PurchasePaymentController extends Controller
{
    public function index()
    {
        $payments = PurchasePayment::latest()->get();
        return response()->json([
            'status' => 'success',
            'data'   => $payments,
        ]);
    }

    public function store(Request $request)
    {
        $request->validate([
            'amount' => 'required|numeric|min:0.01',
            'date'   => 'required|date',
        ]);

        try {
            $payment = DB::transaction(function () use ($request) {
                $invoiceRef = $request->invoice_reference ?? $request->invoice_no;

                $payment = PurchasePayment::create([
                    'paymentNo'         => $request->paymentNo ?? $request->payment_no ?? ('PP-' . rand(100000, 999999)),
                    'date'              => $request->date,
                    'invoice_reference' => $invoiceRef,
                    'vendorName'        => $request->vendorName ?? $request->vendor_name ?? '-',
                    'paymentMethod'     => $request->paymentMethod ?? $request->payment_method ?? 'Bank Permata (070.224.339-4)',
                    'amount'            => $request->amount,
                    'notes'             => $request->notes,
                ]);

                $this->syncInvoiceStatus($invoiceRef);

                return $payment;
            });

            return response()->json([
                'status'  => 'success',
                'message' => 'Pembayaran berhasil disimpan',
                'data'    => $payment,
            ], 201);
        } catch (ValidationException|HttpResponseException $e) {
            throw $e;
        } catch (\Exception $e) {
            return response()->json([
                'status'  => 'error',
                'message' => 'Gagal menyimpan ke database: ' . $e->getMessage(),
            ], 500);
        }
    }

    public function update(Request $request, $id)
    {
        $request->validate([
            'amount' => 'sometimes|required|numeric|min:0.01',
            'date'   => 'sometimes|required|date',
        ]);

        try {
            $payment = PurchasePayment::findOrFail($id);
            $oldInvoiceRef = $payment->invoice_reference;
            $newInvoiceRef = $request->invoice_reference ?? $payment->invoice_reference;

            DB::transaction(function () use ($request, $payment, $oldInvoiceRef, $newInvoiceRef) {
                $payment->update([
                    'paymentNo'         => $request->paymentNo ?? $request->payment_no ?? $payment->paymentNo,
                    'date'              => $request->date ?? $payment->date,
                    'invoice_reference' => $newInvoiceRef,
                    'vendorName'        => $request->vendorName ?? $request->vendor_name ?? $payment->vendorName,
                    'paymentMethod'     => $request->paymentMethod ?? $request->payment_method ?? $payment->paymentMethod,
                    'amount'            => $request->amount ?? $payment->amount,
                    'notes'             => $request->notes ?? $payment->notes,
                ]);

                $this->syncInvoiceStatus($oldInvoiceRef);
                if ($newInvoiceRef && $newInvoiceRef !== $oldInvoiceRef) {
                    $this->syncInvoiceStatus($newInvoiceRef);
                }
            });

            return response()->json([
                'status'  => 'success',
                'message' => 'Pembayaran berhasil diperbarui',
                'data'    => $payment->fresh(),
            ]);
        } catch (ValidationException|HttpResponseException $e) {
            throw $e;
        } catch (\Exception $e) {
            return response()->json([
                'status'  => 'error',
                'message' => 'Gagal mengupdate database: ' . $e->getMessage(),
            ], 500);
        }
    }

    public function destroy($id)
    {
        $payment = PurchasePayment::findOrFail($id);
        $invoiceRef = $payment->invoice_reference;

        DB::transaction(function () use ($payment, $invoiceRef) {
            $payment->delete();
            $this->syncInvoiceStatus($invoiceRef);
        });

        return response()->json([
            'status'  => 'success',
            'message' => 'Pembayaran berhasil dihapus',
        ]);
    }

    private function syncInvoiceStatus(?string $invoiceNumber): void
    {
        if (empty($invoiceNumber)) {
            return;
        }

        $invoice = PurchaseInvoice::where('invoice_number', $invoiceNumber)
            ->orWhere('supplier_invoice_number', $invoiceNumber)
            ->first();

        if (!$invoice) {
            return;
        }

        $refs = array_values(array_filter(array_unique([
            $invoice->invoice_number,
            $invoice->supplier_invoice_number,
            $invoiceNumber,
        ])));

        $totalPaid  = (float) PurchasePayment::whereIn('invoice_reference', $refs)->sum('amount');
        $grandTotal = (float) ($invoice->grand_total ?? $invoice->total_amount ?? $invoice->amount ?? 0);

        if ($totalPaid <= 0) {
            $status = 'UNPAID';
        } elseif ($grandTotal > 0 && $totalPaid >= $grandTotal) {
            $status = 'PAID';
        } else {
            $status = 'PARTIAL';
        }

        $updateData = ['status' => $status];
        if (Schema::hasColumn('purchase_invoices', 'paid_amount')) {
            $updateData['paid_amount'] = $totalPaid;
        }

        $invoice->update($updateData);
    }
}