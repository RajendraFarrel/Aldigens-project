<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\WorkOrder;
use Illuminate\Http\Request;

class WorkOrderController extends Controller
{
    public function index()
    {
        return response()->json([
            'data' => WorkOrder::latest()->get(),
        ]);
    }

    public function store(Request $request)
    {
        $request->merge([
            'wo_no'          => trim((string) ($request->input('wo_no') ?? $request->input('woNo') ?? '')),
            'ref_bom'        => trim((string) ($request->input('ref_bom') ?? $request->input('refBOM') ?? '')) ?: null,
            'target_qty'     => max(1, (int) ($request->input('target_qty') ?? $request->input('targetQty') ?? 1)),
            'bom_output_qty' => max(0.001, (float) ($request->input('bom_output_qty') ?? 1)),
            'product_id'     => is_numeric($request->input('product_id')) && (int) $request->input('product_id') > 0
                ? (int) $request->input('product_id')
                : null,
            'bom_id'         => is_numeric($request->input('bom_id')) && (int) $request->input('bom_id') > 0
                ? (int) $request->input('bom_id')
                : null,
        ]);

        $validated = $request->validate([
            'wo_no'          => 'required|string|max:100|unique:work_orders,wo_no',
            'date'           => 'required|date',
            'ref_bom'        => 'nullable|string|max:100',
            'bom_id'         => 'nullable|integer',
            'bom_output_qty' => 'nullable|numeric|min:0.001',
            'product_id'     => 'nullable|integer',
            'part_number'    => 'nullable|string|max:100',
            'product'        => 'required|string|max:255',
            'man_power'      => 'nullable|string|max:150',
            'jobdesc'        => 'nullable|string',
            'model_bracket'  => 'nullable|string|max:255',
            'target_qty'     => 'required|integer|min:1',
            'start_date'     => 'nullable|date',
            'finish_date'    => 'nullable|date',
            'status'         => 'nullable|in:Menunggu,Dalam Proses,Selesai',
            'raw_materials'  => 'nullable|array',
            'consumables_b'  => 'nullable|array',
            'consumables_c'  => 'nullable|array',
        ]);

        $wo = WorkOrder::create([
            ...$validated,
            'status'     => $validated['status'] ?? 'Menunggu',
            'created_by' => $request->user()?->id,
        ]);

        return response()->json([
            'data'    => $wo,
            'message' => "Work Order {$wo->wo_no} berhasil dibuat!",
        ], 201);
    }

    public function update(Request $request, $id)
    {
        $wo = WorkOrder::findOrFail($id);

        if ($request->has('targetQty') && !$request->has('target_qty')) {
            $request->merge(['target_qty' => max(1, (int) $request->input('targetQty'))]);
        }

        $validated = $request->validate([
            'product'       => 'sometimes|required|string|max:255',
            'man_power'     => 'nullable|string|max:150',
            'jobdesc'       => 'nullable|string',
            'model_bracket' => 'nullable|string|max:255',
            'target_qty'    => 'sometimes|integer|min:1',
            'start_date'    => 'nullable|date',
            'finish_date'   => 'nullable|date',
            'status'        => 'sometimes|in:Menunggu,Dalam Proses,Selesai',
            'raw_materials' => 'nullable|array',
            'consumables_b' => 'nullable|array',
            'consumables_c' => 'nullable|array',
        ]);

        $wo->update($validated);

        return response()->json([
            'data'    => $wo->fresh(),
            'message' => 'Data Work Order berhasil diperbarui!',
        ]);
    }

    public function destroy($id)
    {
        $wo = WorkOrder::findOrFail($id);

        if ($wo->status !== 'Menunggu') {
            return response()->json([
                'message' => "Work Order berstatus '{$wo->status}' tidak dapat dihapus karena sudah diproses produksi.",
            ], 422);
        }

        $wo->delete();

        return response()->json([
            'message' => 'Work Order berhasil dihapus.',
        ]);
    }
}