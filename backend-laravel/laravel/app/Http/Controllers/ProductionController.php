<?php

namespace App\Http\Controllers;

use App\Models\Bom;
use App\Models\Production;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

class ProductionController extends Controller
{
    public function index()
    {
        return response()->json([
            'data' => Production::with(['bom.product', 'items.product'])->latest()->get(),
        ]);
    }

    public function store(Request $request)
    {
        $data = $request->validate([
            'document_number' => 'required|string|max:100|unique:productions,document_number',
            'ref_wo' => 'nullable|string|max:100',
            'bom_id' => 'required|exists:boms,id',
            'production_date' => 'required|date',
            'quantity' => 'required|numeric|min:0.001',
            'warehouse_id' => 'nullable|exists:warehouses,id',
            'warehouse_location_id' => 'nullable|exists:warehouse_locations,id',
            'notes' => 'nullable|string',
        ]);

        $production = DB::transaction(function () use ($data, $request) {
            $bom = Bom::with('items.product')->findOrFail($data['bom_id']);
            $baseOutput = (float) ($bom->output_quantity ?: 1);
            $factor = (float) $data['quantity'] / ($baseOutput > 0 ? $baseOutput : 1);

            $createData = [
                'document_number' => $data['document_number'],
                'bom_id' => $data['bom_id'],
                'production_date' => $data['production_date'],
                'quantity' => $data['quantity'],
                'warehouse_id' => $data['warehouse_id'] ?? null,
                'warehouse_location_id' => $data['warehouse_location_id'] ?? null,
                'notes' => $data['notes'] ?? null,
                'created_by' => $request->user()?->id,
            ];

            if (Schema::hasColumn('productions', 'ref_wo') && !empty($data['ref_wo'])) {
                $createData['ref_wo'] = $data['ref_wo'];
            }
            if (Schema::hasColumn('productions', 'status')) {
                $createData['status'] = 'COMPLETED';
            }

            // Murni mencatat proses perakitan & hasil QC (mutasi stok dilakukan di Material Release & Product Result)
            $production = Production::create($createData);

            foreach ($bom->items as $item) {
                $production->items()->create([
                    'product_id' => $item->product_id,
                    'direction' => 'KELUAR',
                    'quantity' => (float) $item->quantity * $factor,
                    'unit' => $item->unit,
                ]);
            }

            $production->items()->create([
                'product_id' => $bom->product_id,
                'direction' => 'MASUK',
                'quantity' => $data['quantity'],
                'unit' => $bom->unit,
            ]);

            return $production->load(['bom.product', 'items.product']);
        });

        return response()->json([
            'data' => $production,
            'message' => 'Laporan hasil perakitan & QC berhasil dicatat ke database.',
        ], 201);
    }
}