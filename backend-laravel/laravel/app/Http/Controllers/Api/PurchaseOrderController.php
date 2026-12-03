<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Quotation;
use App\Models\PurchaseOrder;
use App\Models\PurchaseOrderItem;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class PurchaseOrderController extends Controller
{
    public function index()
    {
        $pos = PurchaseOrder::with('items')->latest()->get();
        return response()->json($pos);
    }

    public function store(Request $request)
    {
        $request->validate([
            'po_number'     => 'required|string',
            'date'          => 'nullable|date',
            'po_date'       => 'nullable|date',
            'customer_name' => 'required|string',
            'items'         => 'required|array|min:1',
        ]);

        $poDate = $request->input('po_date') ?? $request->input('date') ?? now()->toDateString();

        $rawStatus = strtolower((string) $request->input('status', 'pending'));
        $status = in_array($rawStatus, ['pending', 'confirmed', 'processed_to_so'], true)
            ? $rawStatus
            : 'pending';

        try {
            DB::beginTransaction();

            $purchaseOrder = PurchaseOrder::create([
                'po_number'          => $request->po_number,
                'customer_po_number' => $request->customer_po_number ?? $request->po_number,
                'po_date'            => $poDate,
                'customer_name'      => $request->customer_name,
                'customer_address'   => $request->customer_address ?? '-',
                'subject'            => $request->subject ?? '-',
                'terms'              => $request->terms ?? 'FOB',
                'ship_via'           => $request->ship_via ?? '-',
                'tax_percentage'     => $request->tax_percentage ?? 0,
                'sub_total'          => $request->sub_total ?? 0,
                'tax_amount'         => $request->tax_amount ?? 0,
                'grand_total'        => $request->grand_total ?? 0,
                'status'             => $status,
            ]);

            foreach ($request->items as $item) {
                $qty = $item['qty'] ?? $item['quantity'] ?? 1;
                $unitPrice = $item['unit_price'] ?? 0;
                $amount = $qty * $unitPrice;

                PurchaseOrderItem::create([
                    'purchase_order_id' => $purchaseOrder->id,
                    'product_id'        => $item['product_id'] ?? null,
                    'part_number'       => $item['part_number'] ?? 'PART-GENERAL',
                    'description'       => $item['description'] ?? '-',
                    'quantity'          => $qty,
                    'unit'              => $item['unit'] ?? 'PCS',
                    'unit_price'        => $unitPrice,
                    'total_price'       => $amount,
                    'amount'            => $amount,
                    'tax_code'          => $item['tax_code'] ?? null,
                ]);
            }

            DB::commit();

            return response()->json([
                'message' => 'Purchase Order baru berhasil disimpan ke database!',
                'data'    => $purchaseOrder->load('items'),
            ], 201);
        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json([
                'message' => 'Gagal menyimpan Purchase Order',
                'error'   => $e->getMessage(),
            ], 500);
        }
    }

    public function update(Request $request, $id)
    {
        $purchaseOrder = PurchaseOrder::findOrFail($id);

        $rawStatus = strtolower((string) $request->input('status', $purchaseOrder->status));
        if (str_contains($rawStatus, 'received')) {
            $status = 'processed_to_so';
        } elseif (in_array($rawStatus, ['pending', 'confirmed', 'processed_to_so'], true)) {
            $status = $rawStatus;
        } else {
            $status = $purchaseOrder->status;
        }

        $purchaseOrder->update([
            'status' => $status,
            'notes'  => $request->input('notes', $purchaseOrder->notes),
        ]);

        return response()->json([
            'message' => 'Status Purchase Order berhasil diperbarui!',
            'data'    => $purchaseOrder->load('items'),
        ]);
    }

    public function storeFromQuotation(Request $request, $quotationId)
    {
        $quotation = Quotation::with('items')->findOrFail($quotationId);

        $request->validate([
            'customer_po_number' => 'required|string|unique:purchase_orders,customer_po_number',
            'po_date'            => 'required|date',
        ]);

        try {
            DB::beginTransaction();

            $purchaseOrder = PurchaseOrder::create([
                'quotation_id'       => $quotation->id,
                'po_number'          => $request->customer_po_number,
                'customer_po_number' => $request->customer_po_number,
                'po_date'            => $request->po_date,
                'customer_name'      => $quotation->customer_name,
                'customer_address'   => $quotation->customer_address,
                'sub_total'          => $quotation->sub_total,
                'tax_amount'         => $quotation->tax_amount,
                'grand_total'        => $quotation->grand_total,
                'status'             => 'confirmed',
                'notes'              => $request->notes,
            ]);

            foreach ($quotation->items as $item) {
                PurchaseOrderItem::create([
                    'purchase_order_id' => $purchaseOrder->id,
                    'product_id'        => $item->product_id ?? null,
                    'description'       => $item->description,
                    'quantity'          => $item->qty,
                    'unit_price'        => $item->unit_price,
                    'total_price'       => $item->amount,
                ]);
            }

            DB::commit();

            return response()->json([
                'message' => 'Purchase Order berhasil dibuat dari Quotation!',
                'data'    => $purchaseOrder->load('items'),
            ], 200);
        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json([
                'message' => 'Gagal membuat Purchase Order',
                'error'   => $e->getMessage(),
            ], 500);
        }
    }
}