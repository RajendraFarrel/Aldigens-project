<?php

namespace App\Http\Controllers;

use App\Models\Bom;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class BomController extends Controller
{
    public function index()
    {
        return response()->json(['data' => Bom::with(['product', 'items.product'])->latest()->get()]);
    }

    public function show(Bom $bom)
    {
        return response()->json(['data' => $bom->load(['product', 'items.product'])]);
    }

    public function store(Request $request)
    {
        $data = $this->validatedData($request);
        $bom = DB::transaction(function () use ($data, $request) {
            $status = ($data['action'] ?? 'draft') === 'finalize' ? 'AKTIF' : ($data['status'] ?? 'DRAFT');
            $bom = Bom::create([
                ...collect($data)->except('items', 'status', 'action')->toArray(),
                'created_by' => $request->user()?->id,
                'status' => $status,
            ]);
            $bom->items()->createMany($data['items']);
            return $bom->load(['product', 'items.product']);
        });

        return response()->json(['data' => $bom], 201);
    }

    public function update(Request $request, Bom $bom)
    {
        $data = $this->validatedData($request, $bom->id);
        $updated = DB::transaction(function () use ($data, $bom, $request) {
            $bom->update([
                ...collect($data)->except('items', 'status', 'action')->toArray(),
                'status' => $data['status'] ?? $bom->status,
                'created_by' => $bom->created_by ?? $request->user()?->id,
            ]);
            $bom->items()->delete();
            $bom->items()->createMany($data['items']);
            return $bom->fresh(['product', 'items.product']);
        });

        return response()->json(['data' => $updated]);
    }

    public function finalize(Request $request, Bom $bom)
    {
        $data = $this->validatedData($request, $bom->id);
        $activated = DB::transaction(function () use ($data, $bom) {
            $bom->update([
                ...collect($data)->except('items', 'status', 'action')->toArray(),
                'status' => 'AKTIF',
            ]);
            $bom->items()->delete();
            $bom->items()->createMany($data['items']);
            return $bom->fresh(['product', 'items.product']);
        });

        return response()->json([
            'data' => $activated,
            'message' => 'Formula BOM berhasil diaktifkan (tanpa mutasi stok).',
        ]);
    }

    public function destroy(Bom $bom)
    {
        if (method_exists($bom, 'productions') && $bom->productions()->exists()) {
            return response()->json(['message' => 'BOM yang sudah memiliki riwayat produksi tidak dapat dihapus.'], 422);
        }

        DB::transaction(function () use ($bom) {
            $bom->items()->delete();
            $bom->delete();
        });

        return response()->json(['message' => 'BOM berhasil dihapus.']);
    }

    private function validatedData(Request $request, ?int $bomId = null): array
    {
        $uniqueDocument = 'required|string|max:100|unique:boms,document_number' . ($bomId ? ',' . $bomId : '');
        return $request->validate([
            'document_number' => $uniqueDocument,
            'product_id' => 'required|exists:products,id',
            'output_quantity' => 'required|integer|min:1',
            'unit' => 'required|string|max:50',
            'status' => 'nullable|in:DRAFT,AKTIF,NONAKTIF',
            'action' => 'nullable|in:draft,finalize',
            'notes' => 'nullable|string',
            'items' => 'required|array|min:1',
            'items.*.product_id' => 'required|exists:products,id|distinct',
            'items.*.quantity' => 'required|numeric|min:0.001',
            'items.*.unit' => 'required|string|max:50',
        ]);
    }
}