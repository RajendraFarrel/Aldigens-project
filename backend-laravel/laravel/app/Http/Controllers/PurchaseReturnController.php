<?php

namespace App\Http\Controllers;

use App\Models\Product;
use App\Models\PurchaseReturn;
use App\Models\PurchaseReturnItem;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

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

    // Helper cari produk di tabel products (sesuaikan nama kolom kalau beda)
    private function findProductForItem(?string $partNumber, ?string $description): ?Product
    {
        $partNo = trim((string) $partNumber);
        $desc = trim((string) $description);

        if ($partNo === '' && $desc === '') {
            return null;
        }

        return Product::query()
            ->when($partNo !== '' && $desc !== '', function ($q) use ($partNo, $desc) {
                $q->where('part_number', $partNo)->orWhere('name', $desc);
            })
            ->when($partNo !== '' && $desc === '', function ($q) use ($partNo) {
                $q->where('part_number', $partNo);
            })
            ->when($partNo === '' && $desc !== '', function ($q) use ($desc) {
                $q->where('name', $desc);
            })
            ->lockForUpdate()
            ->first();
    }

    public function index()
    {
        $returns = PurchaseReturn::with('items')->latest()->get();

        $returns->transform(function ($ret) {
            return $this->formatPurchaseReturn($ret);
        });

        return response()->json(['data' => $returns]);
    }

    public function show($id)
    {
        $purchaseReturn = PurchaseReturn::with('items')->findOrFail($id);

        return response()->json([
            'data' => $this->formatPurchaseReturn($purchaseReturn),
        ]);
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
            $purchaseReturn = DB::transaction(function () use ($request, $returnNo, $vendorName) {
                $calculatedTotal = collect($request->items)->sum(function ($item) {
                    return (float) ($item['qty'] ?? 0) * (float) ($item['unit_price'] ?? 0);
                });

                $ret = PurchaseReturn::create([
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
                    $qty = (float) ($item['qty'] ?? 1);
                    $partNo = $item['part_number'] ?? null;
                    $desc = $item['description'] ?? '-';

                    $product = $this->findProductForItem($partNo, $desc);
                    if ($product) {
                        if ((float) $product->stock < $qty) {
                            throw ValidationException::withMessages([
                                'items' => ["Stok \"{$product->name}\" tersisa {$product->stock}, tidak cukup untuk retur {$qty}."],
                            ]);
                        }
                        $product->decrement('stock', $qty);
                    }

                    PurchaseReturnItem::create([
                        'purchase_return_id' => $ret->id,
                        'part_number'        => $partNo,
                        'description'        => $desc,
                        'qty'                => $qty,
                        'unit_price'         => $item['unit_price'] ?? 0,
                        'reason'             => $item['reason'] ?? 'Rusak / Cacat',
                    ]);
                }

                return $ret;
            });

            $purchaseReturn->load('items');

            return response()->json([
                'message' => 'Retur pembelian berhasil disimpan.',
                'data'    => $this->formatPurchaseReturn($purchaseReturn),
            ], 201);
        } catch (ValidationException $e) {
            return response()->json([
                'message' => collect($e->errors())->flatten()->first(),
                'errors'  => $e->errors(),
            ], 422);
        } catch (\Exception $e) {
            return response()->json([
                'message' => 'Gagal menyimpan retur pembelian: ' . $e->getMessage(),
                'error'   => $e->getMessage(),
            ], 500);
        }
    }

    public function update(Request $request, $id)
    {
        try {
            $purchaseReturn = DB::transaction(function () use ($request, $id) {
                $ret = PurchaseReturn::with('items')->findOrFail($id);

                $data = [];
                if ($request->has('status')) $data['status'] = $request->status;
                if ($request->has('date')) $data['date'] = $request->date;
                if ($request->has('supplier_name') || $request->has('vendor_name')) {
                    $data['vendor_name'] = $request->input('supplier_name') ?? $request->input('vendor_name');
                }
                if ($request->has('settlement_type')) $data['settlement_type'] = $request->settlement_type;
                if ($request->has('notes') || $request->has('description')) {
                    $data['description'] = $request->input('notes') ?? $request->input('description');
                }
                if ($request->has('ref_document') || $request->has('invoice_ref')) {
                    $data['invoice_ref'] = $request->input('ref_document') ?? $request->input('invoice_ref');
                }

                // Kalau request bawa array items (mode edit penuh): balikin stok lama, lalu potong stok baru
                if ($request->has('items') && is_array($request->items)) {
                    foreach ($ret->items as $oldItem) {
                        $oldProduct = $this->findProductForItem($oldItem->part_number, $oldItem->description);
                        if ($oldProduct) {
                            $oldProduct->increment('stock', (float) $oldItem->qty);
                        }
                    }

                    $ret->items()->delete();

                    $calculatedTotal = 0;
                    foreach ($request->items as $item) {
                        $qty = (float) ($item['qty'] ?? 1);
                        $price = (float) ($item['unit_price'] ?? 0);
                        $partNo = $item['part_number'] ?? null;
                        $desc = $item['description'] ?? '-';

                        $product = $this->findProductForItem($partNo, $desc);
                        if ($product) {
                            if ((float) $product->stock < $qty) {
                                throw ValidationException::withMessages([
                                    'items' => ["Stok \"{$product->name}\" tersisa {$product->stock}, tidak cukup untuk retur {$qty}."],
                                ]);
                            }
                            $product->decrement('stock', $qty);
                        }

                        PurchaseReturnItem::create([
                            'purchase_return_id' => $ret->id,
                            'part_number'        => $partNo,
                            'description'        => $desc,
                            'qty'                => $qty,
                            'unit_price'         => $price,
                            'reason'             => $item['reason'] ?? 'Rusak / Cacat',
                        ]);

                        $calculatedTotal += $qty * $price;
                    }

                    $data['amount'] = $request->input('total_amount') ?? $request->input('amount') ?? $calculatedTotal;
                }

                $ret->update($data);
                return $ret;
            });

            $purchaseReturn->load('items');

            return response()->json([
                'message' => 'Retur pembelian diperbarui.',
                'data'    => $this->formatPurchaseReturn($purchaseReturn),
            ]);
        } catch (ValidationException $e) {
            return response()->json([
                'message' => collect($e->errors())->flatten()->first(),
                'errors'  => $e->errors(),
            ], 422);
        } catch (\Exception $e) {
            return response()->json([
                'message' => 'Gagal memperbarui retur pembelian: ' . $e->getMessage(),
                'error'   => $e->getMessage(),
            ], 500);
        }
    }

    public function destroy($id)
    {
        DB::transaction(function () use ($id) {
            $purchaseReturn = PurchaseReturn::with('items')->findOrFail($id);

            foreach ($purchaseReturn->items as $item) {
                $product = $this->findProductForItem($item->part_number, $item->description);
                if ($product) {
                    $product->increment('stock', (float) $item->qty);
                }
            }

            $purchaseReturn->items()->delete();
            $purchaseReturn->delete();
        });

        return response()->json(['message' => 'Dokumen retur pembelian dihapus.']);
    }
}