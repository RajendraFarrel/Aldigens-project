<?php

namespace App\Http\Controllers;

use Illuminate\Http\Request;
use App\Models\SalesOrder;
use App\Models\SalesOrderItem;
use Illuminate\Support\Facades\DB;

class SalesOrderController extends Controller
{
    // 1. Menampilkan daftar semua Sales Order (terbaru paling atas)
    public function index()
    {
        $salesOrders = SalesOrder::with(['quotation', 'items.product', 'deliveryOrders.items'])
            ->orderByDesc('so_date')
            ->orderByDesc('created_at')
            ->orderByDesc('id')
            ->get();

        $salesOrders->each(function ($salesOrder) {
            $salesOrder->setRelation('items', $salesOrder->items->map(function ($item) use ($salesOrder) {
                $item->qty_sent = (int) $salesOrder->deliveryOrders
                    ->where('status', '!=', 'Cancelled')
                    ->flatMap->items
                    ->where('sales_order_item_id', $item->id)
                    ->sum('qty_sent');
                $item->qty_remaining = max(0, (int) $item->qty - $item->qty_sent);
                return $item;
            }));
        });

        return response()->json([
            'status' => 'success',
            'data' => $salesOrders
        ], 200);
    }

    // 2. Menyimpan data Sales Order baru
    public function store(Request $request)
    {
        DB::beginTransaction();

        try {
            $salesOrder = SalesOrder::create([
                'quotation_id'      => $request->quotation_id,
                'so_number'         => $request->so_number ?? $request->soNo,
                'client_po_number'  => $request->client_po_number ?? $request->customer_po ?? $request->refPo ?? '-',
                'so_date'           => $request->so_date ?? $request->date,
                'est_delivery_date' => $request->est_delivery_date ?? $request->estDate,
                'customer_name'     => $request->customer_name ?? $request->customer,
                'customer_address'  => $request->customer_address ?? $request->shipTo,
                'terms'             => $request->terms ?? 'CASH',
                'delivery_by'       => $request->delivery_by ?? $request->sentBy,
                'salesman'          => $request->salesman,
                'subject'           => $request->subject ?? $request->keterangan,
                'model_unit'        => $request->model_unit,
                'status'            => $request->status ?? 'Disetujui',
                'sub_total'         => $request->sub_total ?? 0,
                'tax_percentage'    => $request->tax_percentage ?? 11,
                'tax_amount'        => $request->tax_amount ?? 0,
                'grand_total'       => $request->grand_total ?? 0,
            ]);

            if ($request->has('items') && is_array($request->items)) {
                foreach ($request->items as $item) {
                    $partNo = $item['part_number'] ?? $item['code'] ?? null;
                    $product = !empty($item['product_id'])
                        ? \App\Models\Product::find($item['product_id'])
                        : ($partNo
                            ? \App\Models\Product::where('part_number', $partNo)
                                ->orWhere('barcode', $partNo)
                                ->orWhere('product_code', $partNo)
                                ->first()
                            : null);

                    $qty = (int) ($item['qty'] ?? 1);
                    $price = (float) ($item['unit_price'] ?? $item['price'] ?? 0);
                    $disc = (float) ($item['disc'] ?? 0);
                    $amount = $item['amount'] ?? ($qty * $price * (1 - $disc / 100));

                    SalesOrderItem::create([
                        'sales_order_id' => $salesOrder->id,
                        'product_id'     => $product?->id,
                        'part_number'    => $partNo ?? $product?->part_number ?? null,
                        'description'    => $item['description'] ?? $item['name'] ?? '-',
                        'qty'            => $qty,
                        'unit'           => $item['unit'] ?? 'PCS',
                        'unit_price'     => $price,
                        'disc'           => $disc,
                        'tax_code'       => !empty($item['tax_code']) ? strtoupper($item['tax_code']) : null,
                        'amount'         => $amount,
                    ]);
                }
            }

            DB::commit();

            return response()->json([
                'status' => 'success',
                'message' => 'Sales Order berhasil dibuat!',
                'data' => $salesOrder->load('items')
            ], 201);

        } catch (\Exception $e) {
            DB::rollBack();

            return response()->json([
                'status' => 'error',
                'message' => 'Gagal membuat Sales Order: ' . $e->getMessage()
            ], 500);
        }
    }

    // 3. Men-generate Sales Order secara otomatis dari Purchase Order (PO)
    public function storeFromPO(Request $request, $poId)
    {
        $purchaseOrder = \App\Models\PurchaseOrder::with(['items', 'quotation.items'])->findOrFail($poId);

        DB::beginTransaction();

        try {
            $quotationItems = \App\Models\QuotationItem::where('quotation_id', $purchaseOrder->quotation_id)->get();
            $sourceItems = count($quotationItems) > 0 ? $quotationItems : $purchaseOrder->items;

            $subTotal = 0;
            foreach ($sourceItems as $item) {
                $qty = $item->quantity ?? $item->qty ?? 1;
                $price = $item->unit_price ?? 0;
                $subTotal += $item->total_price ?? $item->amount ?? ($qty * $price);
            }

            $taxAmount = $subTotal * 0.11;
            $grandTotal = $subTotal + $taxAmount;

            $salesOrder = SalesOrder::create([
                'purchase_order_id' => $purchaseOrder->id,
                'quotation_id'      => $purchaseOrder->quotation_id,
                'so_number'         => 'SO-' . time(),
                'client_po_number'  => $purchaseOrder->customer_po_number ?? '-',
                'so_date'           => now()->format('Y-m-d'),
                'est_delivery_date' => $purchaseOrder->expected_date ?? now()->format('Y-m-d'),
                'customer_name'     => $purchaseOrder->customer_name ?? optional($purchaseOrder->quotation)->customer_name ?? 'Pelanggan',
                'customer_address'  => $purchaseOrder->customer_address ?? optional($purchaseOrder->quotation)->customer_address ?? '-',
                'terms'             => $purchaseOrder->terms ?? 'CASH',
                'delivery_by'       => $purchaseOrder->ship_via ?? 'Kurir Perusahaan',
                'model_unit'        => optional($purchaseOrder->quotation)->model_unit ?? '-',
                'status'            => 'Pending',
                'sub_total'         => $subTotal,
                'tax_percentage'    => 11,
                'tax_amount'        => $taxAmount,
                'grand_total'       => $grandTotal,
            ]);

            foreach ($sourceItems as $item) {
                $qty = $item->quantity ?? $item->qty ?? 1;
                $price = $item->unit_price ?? 0;
                $amount = $item->total_price ?? $item->amount ?? ($qty * $price);

                $product = !empty($item->product_id)
                    ? \App\Models\Product::find($item->product_id)
                    : (!empty($item->part_number)
                        ? \App\Models\Product::where('part_number', $item->part_number)
                            ->orWhere('barcode', $item->part_number)
                            ->orWhere('product_code', $item->part_number)
                            ->first()
                        : null);

                SalesOrderItem::create([
                    'sales_order_id' => $salesOrder->id,
                    'product_id'     => $product?->id,
                    'part_number'    => $item->part_number ?? $product?->part_number ?? '-',
                    'description'    => $item->description ?? $item->item_name ?? '-',
                    'qty'            => $qty,
                    'unit'           => $item->unit ?? 'SET',
                    'unit_price'     => $price,
                    'disc'           => 0,
                    'tax_code'       => $item->tax_code ?? null,
                    'amount'         => $amount,
                ]);
            }

            $purchaseOrder->update(['status' => 'processed_to_so']);

            DB::commit();

            return response()->json([
                'status' => 'success',
                'message' => 'Sales Order berhasil dibuat dari Purchase Order!',
                'data' => $salesOrder->load('items')
            ], 201);

        } catch (\Exception $e) {
            DB::rollBack();

            return response()->json([
                'status' => 'error',
                'message' => 'Gagal: ' . $e->getMessage()
            ], 500);
        }
    }

    public function show($id)
    {
        $salesOrder = SalesOrder::with('items')->find($id);

        if (!$salesOrder) {
            return response()->json([
                'status' => 'error',
                'message' => 'Sales Order tidak ditemukan'
            ], 404);
        }

        return response()->json([
            'status' => 'success',
            'data' => $salesOrder
        ], 200);
    }

    public function update(Request $request, $id)
    {
        $salesOrder = SalesOrder::findOrFail($id);

        DB::beginTransaction();

        try {
            $salesOrder->update([
                'so_number'         => $request->so_number ?? $request->soNo ?? $salesOrder->so_number,
                'client_po_number'  => $request->client_po_number ?? $request->customer_po ?? $request->refPo ?? $salesOrder->client_po_number,
                'so_date'           => $request->so_date ?? $request->date ?? $salesOrder->so_date,
                'est_delivery_date' => $request->est_delivery_date ?? $request->estDate ?? $salesOrder->est_delivery_date,
                'customer_name'     => $request->customer_name ?? $request->customer ?? $salesOrder->customer_name,
                'customer_address'  => $request->customer_address ?? $request->shipTo ?? $salesOrder->customer_address,
                'terms'             => $request->terms ?? $salesOrder->terms,
                'delivery_by'       => $request->delivery_by ?? $request->sentBy ?? $salesOrder->delivery_by,
                'salesman'          => $request->salesman ?? $salesOrder->salesman,
                'subject'           => $request->subject ?? $request->keterangan ?? $salesOrder->subject,
                'status'            => $request->status ?? $salesOrder->status,
                'sub_total'         => $request->sub_total ?? $salesOrder->sub_total,
                'tax_percentage'    => $request->tax_percentage ?? $salesOrder->tax_percentage,
                'tax_amount'        => $request->tax_amount ?? $salesOrder->tax_amount,
                'grand_total'       => $request->grand_total ?? $salesOrder->grand_total,
            ]);

            if ($request->has('items') && is_array($request->items)) {
                $salesOrder->items()->delete();
                foreach ($request->items as $item) {
                    $partNo = $item['part_number'] ?? $item['code'] ?? null;
                    $product = !empty($item['product_id'])
                        ? \App\Models\Product::find($item['product_id'])
                        : ($partNo
                            ? \App\Models\Product::where('part_number', $partNo)
                                ->orWhere('barcode', $partNo)
                                ->orWhere('product_code', $partNo)
                                ->first()
                            : null);

                    $qty = (int) ($item['qty'] ?? 1);
                    $price = (float) ($item['unit_price'] ?? $item['price'] ?? 0);
                    $disc = (float) ($item['disc'] ?? 0);
                    $amount = $item['amount'] ?? ($qty * $price * (1 - $disc / 100));

                    SalesOrderItem::create([
                        'sales_order_id' => $salesOrder->id,
                        'product_id'     => $product?->id,
                        'part_number'    => $partNo ?? $product?->part_number ?? null,
                        'description'    => $item['description'] ?? $item['name'] ?? '-',
                        'qty'            => $qty,
                        'unit'           => $item['unit'] ?? 'PCS',
                        'unit_price'     => $price,
                        'disc'           => $disc,
                        'tax_code'       => !empty($item['tax_code']) ? strtoupper($item['tax_code']) : null,
                        'amount'         => $amount,
                    ]);
                }
            }

            DB::commit();

            return response()->json([
                'status' => 'success',
                'message' => 'Sales Order berhasil diperbarui!',
                'data' => $salesOrder->load('items')
            ], 200);
        } catch (\Exception $e) {
            DB::rollBack();

            return response()->json([
                'status' => 'error',
                'message' => 'Gagal memperbarui Sales Order: ' . $e->getMessage()
            ], 500);
        }
    }

    public function destroy($id)
    {
        $salesOrder = SalesOrder::findOrFail($id);
        $salesOrder->delete();

        return response()->json([
            'status' => 'success',
            'message' => 'Sales Order berhasil dihapus!'
        ], 200);
    }
}