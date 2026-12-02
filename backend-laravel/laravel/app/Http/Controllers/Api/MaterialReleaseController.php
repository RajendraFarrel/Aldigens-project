<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\MaterialRelease;
use App\Models\Product;
use App\Services\InventoryStockService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class MaterialReleaseController extends Controller
{
    public function index()
    {
        return response()->json(['data' => MaterialRelease::with('details')->latest()->get()]);
    }

    public function store(Request $request, InventoryStockService $stockService)
    {
        $request->validate([
            'mrNo' => 'required|string|max:100',
            'refWO' => 'nullable|string|max:100',
            'date' => 'required|date',
            'pic' => 'nullable|string|max:150',
            'status' => 'required|in:Draft,Dikeluarkan',
            'materials' => 'required|array|min:1',
            'materials.*.desc' => 'required|string',
            'materials.*.qty' => 'required|numeric|min:0.001',
            'materials.*.unit' => 'nullable|string|max:50',
            'materials.*.product_id' => 'nullable|integer',
            'materials.*.part_number' => 'nullable|string',
        ]);

        try {
            $mr = DB::transaction(function () use ($request, $stockService) {
                $mr = MaterialRelease::create([
                    'mr_no'  => $request->mrNo,
                    'ref_wo' => $request->refWO,
                    'date'   => $request->date,
                    'pic'    => $request->pic,
                    'status' => $request->status,
                ]);

                $context = [
                    'user_id' => $request->user()?->id,
                    'user_name' => $request->user()?->name,
                    'reference_type' => 'MATERIAL_RELEASE',
                    'reference_id' => $mr->id,
                    'reference_number' => $mr->mr_no,
                    'group_key' => (string) Str::uuid(),
                    'notes' => "Pengeluaran bahan baku WO {$request->refWO} (PIC: {$request->pic})",
                ];

                foreach ($request->materials as $mat) {
                    $qty = (int) ceil((float) $mat['qty']);
                    $unit = $mat['unit'] ?? 'PCS';

                    $mr->details()->create([
                        'item_desc' => $mat['desc'],
                        'qty'       => $qty,
                        'unit'      => $unit,
                    ]);

                    if ($request->status === 'Dikeluarkan') {
                        $component = $this->resolveProduct($mat);
                        if (!$component) {
                            throw ValidationException::withMessages([
                                'materials' => "Komponen '{$mat['desc']}' tidak ditemukan di master Inventory (Products).",
                            ]);
                        }
                        if (strtoupper($component->item_type ?? '') === 'PRODUK JADI') {
                            throw ValidationException::withMessages([
                                'materials' => "{$component->name} bertipe PRODUK JADI, bukan komponen bahan baku.",
                            ]);
                        }

                        $stockService->adjust($component, $qty, 'PRODUKSI KELUAR', $context);
                    }
                }

                return $mr->load('details');
            });

            return response()->json([
                'data' => $mr,
                'message' => $request->status === 'Dikeluarkan'
                    ? 'Material Release disimpan & stok komponen di Inventory berhasil dikurangi.'
                    : 'Draft Material Release berhasil disimpan (stok belum berubah).',
            ], 201);
        } catch (ValidationException $e) {
            return response()->json([
                'message' => collect($e->errors())->flatten()->first(),
                'errors' => $e->errors(),
            ], 422);
        } catch (\Exception $e) {
            return response()->json([
                'message' => 'Gagal menyimpan Material Release: ' . $e->getMessage(),
            ], 500);
        }
    }

    private function resolveProduct(array $mat): ?Product
    {
        if (!empty($mat['product_id'])) {
            $byId = Product::query()->lockForUpdate()->find($mat['product_id']);
            if ($byId) return $byId;
        }

        if (!empty($mat['part_number'])) {
            $byPart = Product::query()->lockForUpdate()->where('part_number', trim($mat['part_number']))->first();
            if ($byPart) return $byPart;
        }

        $desc = trim($mat['desc'] ?? '');
        if ($desc === '') return null;

        return Product::query()
            ->lockForUpdate()
            ->where(function ($q) use ($desc) {
                $q->where('part_number', $desc)
                  ->orWhere('name', $desc)
                  ->orWhere('name', 'LIKE', '%' . $desc . '%');
            })
            ->first();
    }
}