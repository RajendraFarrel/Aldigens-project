<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Product;
use App\Models\ProductResult;
use App\Services\InventoryStockService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class ProductResultController extends Controller
{
    public function index()
    {
        return response()->json(['data' => ProductResult::latest()->get()]);
    }

    public function store(Request $request, InventoryStockService $stockService)
    {
        $request->validate([
            'prNo'       => 'required|string|max:100',
            'refWO'      => 'nullable|string|max:100',
            'date'       => 'required|date',
            'product_id' => 'nullable|integer',
            'product'    => 'required|string|max:255',
            'qtyIn'      => 'required|integer|min:1',
            'unit'       => 'nullable|string|max:50',
            'status'     => 'required|in:Draft,Disetujui',
        ]);

        try {
            $pr = DB::transaction(function () use ($request, $stockService) {
                // 1. Simpan Dokumen Product Result sesuai struktur tabel yang ada
                $pr = ProductResult::create([
                    'pr_no'   => $request->prNo,
                    'ref_wo'  => $request->refWO,
                    'date'    => $request->date,
                    'product' => trim($request->product),
                    'qty_in'  => (int) $request->qtyIn,
                    'unit'    => $request->unit ?: 'PCS',
                    'status'  => $request->status,
                ]);

                // 2. Tambah Stok ke Master Products via InventoryStockService saat Disetujui
                if ($request->status === 'Disetujui') {
                    $productName = trim($request->product);
                    $finishedProduct = null;

                    // Prioritas 1: Cari berdasarkan product_id dari WO/BOM
                    if (!empty($request->product_id)) {
                        $finishedProduct = Product::query()->lockForUpdate()->find($request->product_id);
                    }

                    // Prioritas 2: Cari kecocokan persis berdasarkan nama atau part_number
                    if (!$finishedProduct) {
                        $finishedProduct = Product::query()
                            ->lockForUpdate()
                            ->where('name', $productName)
                            ->orWhere('part_number', $productName)
                            ->first();
                    }

                    // Prioritas 3: Fallback pencarian LIKE
                    if (!$finishedProduct) {
                        $finishedProduct = Product::query()
                            ->lockForUpdate()
                            ->where('name', 'LIKE', '%' . $productName . '%')
                            ->first();
                    }

                    // Jika belum ada di master Products, buat otomatis sebagai PRODUK JADI
                    if (!$finishedProduct) {
                        $newCode = Product::generateInternalCode();
                        $finishedProduct = Product::create([
                            'product_code' => $newCode,
                            'part_number'  => 'FG-' . date('ym') . '-' . rand(100, 999),
                            'barcode'      => $newCode,
                            'name'         => $productName,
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
        } catch (\Exception $e) {
            return response()->json([
                'message' => 'Gagal menyimpan: ' . $e->getMessage(),
                'line'    => $e->getLine(),
            ], 500);
        }
    }
}