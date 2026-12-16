<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\ReceiveItem;
use App\Models\ReceiveItemLine;
use App\Models\Product;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class ReceiveItemController extends Controller
{
    private function formatReceiveItem(ReceiveItem $ri): ReceiveItem
    {
        $ri->items->transform(function ($item) {
            $item->part_number = $item->product ? $item->product->part_number : '-';
            $item->description = $item->product
                ? ($item->product->description ?: ($item->product->name ?? '-'))
                : '-';
            $item->qty = (float) $item->quantity;

            return $item;
        });

        return $ri;
    }

    private function buildCleanNotes(?string $poRef, ?string $vendor, ?string $rawNotes): string
    {
        $po = trim((string) ($poRef ?: '-'));
        $vn = trim((string) ($vendor ?: '-'));
        $extra = trim((string) ($rawNotes ?? ''));

        // Hilangkan prefix "PO Ref: ... | Vendor: ..." jika sudah terbawa dari frontend agar tidak dobel
        $extra = preg_replace('/^PO Ref:\s*[^|]*\|\s*Vendor:\s*[^|]*(\|\s*)?/i', '', $extra);
        $extra = trim((string) $extra);

        return "PO Ref: {$po} | Vendor: {$vn}" . ($extra !== '' ? " | {$extra}" : '');
    }

    private function resolveProductId($rawProductId, ?string $partNumber): ?int
    {
        if (is_numeric($rawProductId) && (int) $rawProductId > 0) {
            return (int) $rawProductId;
        }

        $cleanPart = trim((string) $partNumber);
        if ($cleanPart !== '') {
            $product = Product::whereRaw('LOWER(TRIM(part_number)) = ?', [strtolower($cleanPart)])->first();
            if ($product) {
                return (int) $product->id;
            }
        }

        return null;
    }

    public function index()
    {
        $receiveItems = ReceiveItem::with('items.product')->latest()->get();

        $receiveItems->transform(function ($ri) {
            return $this->formatReceiveItem($ri);
        });

        return response()->json($receiveItems);
    }

    public function store(Request $request)
    {
        $validated = $request->validate([
            'receiveNo'     => 'required|string',
            'date'          => 'required|date',
            'vendorName'    => 'nullable|string',
            'vendor_name'   => 'nullable|string',
            'supplier_name' => 'nullable|string',
            'poRef'         => 'nullable|string',
            'status'        => 'required|string',
            'notes'         => 'nullable|string',
            'items'         => 'nullable|array',
        ]);

        $vendor = $request->vendorName ?? $request->vendor_name ?? $request->supplier_name ?? '-';
        $poRef = $request->poRef ?? $request->po_ref ?? '-';

        DB::beginTransaction();

        try {
            $receiveItem = ReceiveItem::create([
                'document_number' => $validated['receiveNo'],
                'receive_date'    => $validated['date'],
                'status'          => $validated['status'],
                'delivery_order'  => $request->delivery_order ?? null,
                'spk_supplier'    => $request->spk_supplier ?? null,
                'notes'           => $this->buildCleanNotes($poRef, $vendor, $request->notes),
            ]);

            if (!empty($request->items)) {
                foreach ($request->items as $itemData) {
                    $qty = isset($itemData['qty'])
                        ? (float) $itemData['qty']
                        : (isset($itemData['quantity']) ? (float) $itemData['quantity'] : 0);
                    $unit = $itemData['unit'] ?? 'PCS';

                    $productId = $this->resolveProductId(
                        $itemData['product_id'] ?? null,
                        $itemData['part_number'] ?? null
                    );

                    if ($qty > 0 && $productId) {
                        $productModel = Product::find($productId);
                        if ($productModel) {
                            $productModel->stock += $qty;
                            $productModel->save();
                        }

                        ReceiveItemLine::create([
                            'receive_item_id' => $receiveItem->id,
                            'product_id'      => $productId,
                            'quantity'        => $qty,
                            'unit'            => $unit,
                        ]);
                    }
                }
            }

            DB::commit();

            $receiveItem->load('items.product');

            return response()->json([
                'message' => 'Data penerimaan berhasil disimpan dan stok Inventory otomatis bertambah!',
                'data'    => $this->formatReceiveItem($receiveItem),
            ], 201);
        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json([
                'message' => 'Gagal: ' . $e->getMessage(),
            ], 500);
        }
    }

    public function update(Request $request, $id)
    {
        DB::beginTransaction();

        try {
            $receiveItem = ReceiveItem::with('items')->findOrFail($id);

            $vendor = $request->vendorName ?? $request->vendor_name ?? $request->supplier_name;
            $poRef = $request->poRef ?? $request->po_ref;

            $notesToSave = ($vendor !== null || $poRef !== null)
                ? $this->buildCleanNotes($poRef, $vendor, $request->notes)
                : ($request->notes ?? $receiveItem->notes);

            $receiveItem->update([
                'receive_date'   => $request->input('date') ?? $request->input('receive_date') ?? $receiveItem->receive_date,
                'delivery_order' => $request->delivery_order ?? $receiveItem->delivery_order,
                'spk_supplier'   => $request->spk_supplier ?? $receiveItem->spk_supplier,
                'status'         => $request->status ?? $receiveItem->status,
                'notes'          => $notesToSave,
            ]);

            if ($request->has('items') && is_array($request->items)) {
                // Kembalikan stok dari item sebelumnya
                foreach ($receiveItem->items as $oldLine) {
                    if ($oldLine->product_id) {
                        $oldProduct = Product::find($oldLine->product_id);
                        if ($oldProduct) {
                            $oldProduct->stock = max(0, (float) $oldProduct->stock - (float) $oldLine->quantity);
                            $oldProduct->save();
                        }
                    }
                }

                $receiveItem->items()->delete();

                // Simpan item hasil edit & tambahkan stok baru
                foreach ($request->items as $itemData) {
                    $qty = isset($itemData['qty'])
                        ? (float) $itemData['qty']
                        : (isset($itemData['quantity']) ? (float) $itemData['quantity'] : 0);
                    $unit = $itemData['unit'] ?? 'PCS';

                    $productId = $this->resolveProductId(
                        $itemData['product_id'] ?? null,
                        $itemData['part_number'] ?? null
                    );

                    if ($qty > 0 && $productId) {
                        $productModel = Product::find($productId);
                        if ($productModel) {
                            $productModel->stock += $qty;
                            $productModel->save();
                        }

                        ReceiveItemLine::create([
                            'receive_item_id' => $receiveItem->id,
                            'product_id'      => $productId,
                            'quantity'        => $qty,
                            'unit'            => $unit,
                        ]);
                    }
                }
            }

            DB::commit();

            $receiveItem->load('items.product');

            return response()->json([
                'message' => 'Data berhasil diperbarui!',
                'data'    => $this->formatReceiveItem($receiveItem),
            ], 200);
        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json([
                'message' => 'Gagal: ' . $e->getMessage(),
            ], 500);
        }
    }

    public function destroy($id)
    {
        DB::transaction(function () use ($id) {
            $item = ReceiveItem::with('items')->findOrFail($id);

            foreach ($item->items as $line) {
                if ($line->product_id) {
                    $product = Product::find($line->product_id);
                    if ($product) {
                        $product->stock = max(0, (float) $product->stock - (float) $line->quantity);
                        $product->save();
                    }
                }
            }

            $item->items()->delete();
            $item->delete();
        });

        return response()->json(['message' => 'Data berhasil dihapus']);
    }
}