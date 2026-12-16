<?php

namespace App\Http\Controllers;

use App\Models\PurchaseReturn;
use App\Models\PurchaseReturnItem;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class PurchaseReturnController extends Controller
{
    private function formatPurchaseReturn(PurchaseReturn $ret): PurchaseReturn
    {
        $ret->return_number = $ret->return_no;
        $ret->supplier_name = $ret->vendor_name;
        $ret->ref_document = $ret->invoice_ref;
        $ret->total_amount = (float) $ret->amount;
        $ret->notes = $ret->description;

        return $ret;
    }

    public function index()
    {
        $returns = PurchaseReturn::with('items')->latest()->get();

        $returns->transform(function ($ret) {
            return $this->formatPurchaseReturn($ret);
        });

        return response()->json(['data' => $returns]);
    }

    public function store(Request $request)
    {
        $returnNo = $request->input('return_number') ?? $request->input('return_no');
        $vendorName = $request->input('supplier_name') ?? $request->input('vendor_name');

        $request->merge([
            'return_no'   => $returnNo,
            'vendor_name' => $vendorName,
        ]);

        $request->validate([
            'return_no'   => 'required|string|unique:purchase_returns,return_no',
            'date'        => 'required|date',
            'vendor_name' => 'required|string',
            'items'       => 'required|array|min:1',
        ]);

        try {
            DB::beginTransaction();

            $calculatedTotal = collect($request->items)->sum(function ($item) {
                return (float) ($item['qty'] ?? 0) * (float) ($item['unit_price'] ?? 0);
            });

            $purchaseReturn = PurchaseReturn::create([
                'return_no'       => $returnNo,
                'date'            => $request->date,
                'vendor_name'     => $vendorName,
                'invoice_ref'     => $request->input('ref_document') ?? $request->input('invoice_ref'),
                'settlement_type' => $request->input('settlement_type', 'Potong Tagihan'),
                'status'          => $request->input('status', 'Diproses'),
                'amount'          => $request->input('total_amount') ?? $request->input('amount') ?? $calculatedTotal,
                'description'     => $request->input('notes') ?? $request->input('description'),
            ]);

            foreach ($request->items as $item) {
                PurchaseReturnItem::create([
                    'purchase_return_id' => $purchaseReturn->id,
                    'part_number'        => $item['part_number'] ?? null,
                    'description'        => $item['description'] ?? '-',
                    'qty'                => $item['qty'] ?? 1,
                    'unit_price'         => $item['unit_price'] ?? 0,
                    'reason'             => $item['reason'] ?? 'Rusak / Cacat',
                ]);
            }

            DB::commit();

            $purchaseReturn->load('items');

            return response()->json([
                'message' => 'Retur pembelian berhasil disimpan.',
                'data'    => $this->formatPurchaseReturn($purchaseReturn),
            ], 201);
        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json([
                'message' => 'Gagal menyimpan retur pembelian: ' . $e->getMessage(),
                'error'   => $e->getMessage(),
            ], 500);
        }
    }

    public function update(Request $request, $id)
    {
        $purchaseReturn = PurchaseReturn::findOrFail($id);

        $data = [];
        if ($request->has('status')) $data['status'] = $request->status;
        if ($request->has('settlement_type')) $data['settlement_type'] = $request->settlement_type;
        if ($request->has('notes') || $request->has('description')) {
            $data['description'] = $request->input('notes') ?? $request->input('description');
        }
        if ($request->has('ref_document') || $request->has('invoice_ref')) {
            $data['invoice_ref'] = $request->input('ref_document') ?? $request->input('invoice_ref');
        }

        $purchaseReturn->update($data);
        $purchaseReturn->load('items');

        return response()->json([
            'message' => 'Status retur pembelian diperbarui.',
            'data'    => $this->formatPurchaseReturn($purchaseReturn),
        ]);
    }

    public function destroy($id)
    {
        DB::transaction(function () use ($id) {
            $purchaseReturn = PurchaseReturn::findOrFail($id);
            $purchaseReturn->items()->delete();
            $purchaseReturn->delete();
        });

        return response()->json(['message' => 'Dokumen retur pembelian dihapus.']);
    }
}