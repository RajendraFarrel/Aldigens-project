<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Product;
use App\Models\ProductResult;
use App\Services\InventoryStockService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class ProductResultController extends Controller
{
    public function index()
    {
        return response()->json(['data' => ProductResult::latest()->get()]);
    }

    public function store(Request $request, InventoryStockService $stockService)
    {
        $rawPid = $request->input('product_id');
        $request->merge([
            'product_id'  => (is_numeric($rawPid) && (int) $rawPid > 0) ? (int) $rawPid : null,
            'part_number' => trim((string) ($request->input('part_number') ?? '')) ?: null,
            'qtyIn'       => max(1, (int) $request->input('qtyIn', 1)),
        ]);

        $request->validate([
            'prNo'        => 'required|string|max:100',
            'refWO'       => 'nullable|string|max:100',
            'date'        => 'required|date',
            'product_id'  => 'nullable|integer',
            'part_number' => 'nullable|string|max:100',
            'product'     => 'required|string|max:255',
            'qtyIn'       => 'required|integer|min:1',
            'unit'        => 'nullable|string|max:50',
            'status'      => 'required|in:Draft,Disetujui',
        ]);

        try {
            $pr = DB::transaction(function () use ($request, $stockService) {
                $rawLabel = trim((string) $request->product);
                $parsedPartNumber = $request->part_number;
                $cleanProductName = $rawLabel;

                // Pecah format "PART_NUMBER — NAMA PRODUK" jika berasal dari label WO/BOM
                if (str_contains($rawLabel, '—')) {
                    [$left, $right] = array_map('trim', explode('—', $rawLabel, 2));
                    if ($right !== '') {
                        $parsedPartNumber = $parsedPartNumber ?: $left;
                        $cleanProductName = $right;
                    }
                }

                // 1. Simpan Dokumen Product Result
                $pr = ProductResult::create([
                    'pr_no'   => $request->prNo,
                    'ref_wo'  => $request->refWO,
                    'date'    => $request->date,
                    'product' => $cleanProductName,
                    'qty_in'  => (int) $request->qtyIn,
                    'unit'    => $request->unit ?: 'PCS',
                    'status'  => $request->status,
                ]);

                // 2. Tambah Stok ke Master Products via InventoryStockService saat Disetujui
                if ($request->status === 'Disetujui') {
                    $finishedProduct = null;

                    // Prioritas 1: Cari berdasarkan product_id
                    if (!empty($request->product_id)) {
                        $finishedProduct = Product::query()->lockForUpdate()->find($request->product_id);
                    }

                    // Prioritas 2: Cari berdasarkan part_number / product_code
                    if (!$finishedProduct && !empty($parsedPartNumber)) {
                        $finishedProduct = Product::query()
                            ->lockForUpdate()
                            ->where(function ($q) use ($parsedPartNumber) {
                                $q->where('part_number', $parsedPartNumber);
                                if (Schema::hasColumn('products', 'product_code')) {
                                    $q->orWhere('product_code', $parsedPartNumber);
                                }
                            })
                            ->first();
                    }

                    // Prioritas 3: Cari kecocokan persis berdasarkan nama atau part_number
                    if (!$finishedProduct) {
                        $finishedProduct = Product::query()
                            ->lockForUpdate()
                            ->where(function ($q) use ($cleanProductName) {
                                $q->where('name', $cleanProductName)
                                  ->orWhere('part_number', $cleanProductName);
                            })
                            ->first();
                    }

                    // Prioritas 4: Fallback pencarian LIKE
                    if (!$finishedProduct) {
                        $finishedProduct = Product::query()
                            ->lockForUpdate()
                            ->where('name', 'LIKE', '%' . $cleanProductName . '%')
                            ->first();
                    }

                    // Jika belum ada di master Products, buat otomatis sebagai PRODUK JADI
                    if (!$finishedProduct) {
                        $newCode = Product::generateInternalCode();
                        $finishedProduct = Product::create([
                            'product_code' => $newCode,
                            'part_number'  => $parsedPartNumber ?: ('FG-' . date('ym') . '-' . rand(100, 999)),
                            'barcode'      => $newCode,
                            'name'         => $cleanProductName,
                            'category'     => 'Barang Jadi',
                            'item_type'    => 'PRODUK JADI',
                            'unit'         => $request->unit ?: 'PCS',
                            'status'       => 'AKTIF',
                        ]);
                    } elseif (strtoupper($finishedProduct->item_type ?? '') !== 'PRODUK JADI') {
                        $finishedProduct->update(['item_type' => 'PRODUK JADI']);
                    }

                    // Catat penambahan stok & histori mutasi melalui InventoryStockService
                    $stockService->adjust($finishedProduct, (int) $request->qtyIn, 'PRODUKSI MASUK', [
                        'user_id'          => $request->user()?->id,
                        'user_name'        => $request->user()?->name,
                        'reference_type'   => 'PRODUCT_RESULT',
                        'reference_id'     => $pr->id,
                        'reference_number' => $pr->pr_no,
                        'group_key'        => (string) Str::uuid(),
                        'notes'            => "Serah terima barang jadi dari WO {$request->refWO}",
                    ]);
                }

                return $pr;
            });

            return response()->json([
                'data'    => $pr,
                'message' => $request->status === 'Disetujui'
                    ? 'Hasil produksi dicatat & stok produk jadi di Inventory bertambah!'
                    : 'Draft Product Result berhasil disimpan.',
            ], 201);
        } catch (\Throwable $e) {
            return response()->json([
                'message' => 'Gagal menyimpan: ' . $e->getMessage(),
                'line'    => $e->getLine(),
            ], 500);
        }
    }

    public function destroy($id)
    {
        $pr = ProductResult::find($id);
        if ($pr) {
            $pr->delete();
        }
        return response()->json(['message' => 'Data Product Result berhasil dihapus.']);
    }
}