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
                        $this->deductComponentStock($mat, $qty, $stockService, $context);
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

    public function update(Request $request, $id, InventoryStockService $stockService)
    {
        $request->validate([
            'status' => 'required|in:Draft,Dikeluarkan',
        ]);

        try {
            $mr = MaterialRelease::with('details')->findOrFail($id);

            if ($mr->status === 'Dikeluarkan') {
                return response()->json([
                    'message' => 'Dokumen Material Release ini sudah berstatus Dikeluarkan.',
                ], 422);
            }

            $updated = DB::transaction(function () use ($request, $mr, $stockService) {
                $mr->update([
                    'status' => $request->status,
                    'pic'    => $request->pic ?? $mr->pic,
                    'date'   => $request->date ?? $mr->date,
                ]);

                if ($request->status === 'Dikeluarkan') {
                    $context = [
                        'user_id' => $request->user()?->id,
                        'user_name' => $request->user()?->name,
                        'reference_type' => 'MATERIAL_RELEASE',
                        'reference_id' => $mr->id,
                        'reference_number' => $mr->mr_no,
                        'group_key' => (string) Str::uuid(),
                        'notes' => "Pengeluaran bahan baku WO {$mr->ref_wo} (PIC: {$mr->pic})",
                    ];

                    $incomingMaterials = is_array($request->materials) ? $request->materials : [];

                    foreach ($mr->details as $idx => $detail) {
                        $matInput = $incomingMaterials[$idx] ?? [];
                        $matPayload = [
                            'product_id'  => $matInput['product_id'] ?? null,
                            'part_number' => $matInput['part_number'] ?? null,
                            'desc'        => $detail->item_desc,
                        ];
                        $qty = (int) ceil((float) $detail->qty);
                        $this->deductComponentStock($matPayload, $qty, $stockService, $context);
                    }
                }

                return $mr->fresh('details');
            });

            return response()->json([
                'data' => $updated,
                'message' => 'Material Release berhasil dikeluarkan & stok komponen terpotong.',
            ]);
        } catch (ValidationException $e) {
            return response()->json([
                'message' => collect($e->errors())->flatten()->first(),
                'errors' => $e->errors(),
            ], 422);
        } catch (\Exception $e) {
            return response()->json([
                'message' => 'Gagal memperbarui Material Release: ' . $e->getMessage(),
            ], 500);
        }
    }

    public function destroy($id)
    {
        $mr = MaterialRelease::findOrFail($id);

        if ($mr->status === 'Dikeluarkan') {
            return response()->json([
                'message' => "Dokumen Material Release berstatus 'Dikeluarkan' tidak dapat dihapus karena stok komponen sudah dipotong.",
            ], 422);
        }

        DB::transaction(function () use ($mr) {
            $mr->details()->delete();
            $mr->delete();
        });

        return response()->json([
            'message' => 'Draft Material Release berhasil dihapus.',
        ]);
    }

    private function deductComponentStock(array $mat, int $qty, InventoryStockService $stockService, array $context): void
    {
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

    private function resolveProduct(array $mat): ?Product
    {
        if (!empty($mat['product_id'])) {
            $byId = Product::query()->lockForUpdate()->find($mat['product_id']);
            if ($byId) return $byId;
        }

        if (!empty($mat['part_number'])) {
            $part = trim($mat['part_number']);
            $byPart = Product::query()
                ->lockForUpdate()
                ->where(function ($q) use ($part) {
                    $q->where('part_number', $part)
                      ->orWhere('product_code', $part);
                })
                ->first();
            if ($byPart) return $byPart;
        }

        $desc = trim($mat['desc'] ?? '');
        if ($desc === '') return null;

        return Product::query()
            ->lockForUpdate()
            ->where(function ($q) use ($desc) {
                $q->where('part_number', $desc)
                  ->orWhere('product_code', $desc)
                  ->orWhere('name', $desc)
                  ->orWhere('name', 'LIKE', '%' . $desc . '%');
            })
            ->first();
    }
}