<?php

namespace App\Http\Controllers;

use App\Models\Commissioning;
use App\Models\CommissioningItem;
use App\Models\DeliveryOrder;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

class CommissioningController extends Controller
{
    public function index()
    {
        $commissionings = Commissioning::with(['customer', 'items'])->latest()->get();
        return response()->json([
            'status' => 'success',
            'data' => $commissionings,
        ]);
    }

    public function store(Request $request)
    {
        $request->validate([
            'customer_id' => 'required|exists:customers,id',
            'commissioning_date' => 'required|date',
            'technician_name' => 'required|string',
            'items' => 'required|array|min:1',
        ]);

        try {
            DB::beginTransaction();

            $lastCommissioning = Commissioning::latest('id')->first();
            $lastId = $lastCommissioning ? $lastCommissioning->id : 0;
            $commCode = 'COM-' . date('Y') . '-' . str_pad($lastId + 1, 4, '0', STR_PAD_LEFT);
            $finalCode = trim((string) ($request->commissioning_code ?? $request->report_no ?? '')) ?: $commCode;

            $status = $request->status ?? 'COMPLETED';

            $headerData = [
                'commissioning_code' => $finalCode,
                'customer_id' => $request->customer_id,
                'do_number' => $request->do_number,
                'so_number' => $request->so_number,
                'ref_po' => $request->ref_po,
                'unit_model' => $request->unit_model,
                'serial_no' => $request->serial_no,
                'installation_date' => $request->installation_date ?: null,
                'commissioning_date' => $request->commissioning_date,
                'technician_name' => $request->technician_name,
                'status' => $status,
                'notes' => $request->notes,
            ];

            if (Schema::hasColumn('commissionings', 'report_no')) {
                $headerData['report_no'] = $finalCode;
            }
            if (Schema::hasColumn('commissionings', 'qq')) {
                $headerData['qq'] = $request->qq;
            }
            if (Schema::hasColumn('commissionings', 'customer_approval')) {
                $headerData['customer_approval'] = $request->customer_approval;
            }

            $commissioning = Commissioning::create($headerData);

            $this->syncChecklistItems($commissioning, $request->items);

            // Update status Delivery Order terkait menjadi BAST Signed / Delivered jika ada
            if (!empty($request->do_number) && Schema::hasTable('delivery_orders')) {
                DeliveryOrder::where('do_number', $request->do_number)
                    ->whereIn('status', ['Ready', 'Ready to Ship', 'Shipped', 'Approved'])
                    ->update(['status' => 'Delivered']);
            }

            DB::commit();

            return response()->json([
                'status' => 'success',
                'message' => 'Data Komisioning & Installation Report berhasil disimpan!',
                'data' => $commissioning->load(['customer', 'items']),
            ], 201);
        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json([
                'status' => 'error',
                'message' => 'Gagal menyimpan data: ' . $e->getMessage(),
            ], 500);
        }
    }

    public function update(Request $request, $id)
    {
        $request->validate([
            'customer_id' => 'required|exists:customers,id',
            'commissioning_date' => 'required|date',
            'technician_name' => 'required|string',
            'items' => 'required|array|min:1',
        ]);

        try {
            DB::beginTransaction();

            $commissioning = Commissioning::findOrFail($id);
            $finalCode = trim((string) ($request->commissioning_code ?? $request->report_no ?? '')) ?: $commissioning->commissioning_code;

            $headerData = [
                'commissioning_code' => $finalCode,
                'customer_id' => $request->customer_id,
                'do_number' => $request->do_number,
                'so_number' => $request->so_number,
                'ref_po' => $request->ref_po,
                'unit_model' => $request->unit_model,
                'serial_no' => $request->serial_no,
                'installation_date' => $request->installation_date ?: null,
                'commissioning_date' => $request->commissioning_date,
                'technician_name' => $request->technician_name,
                'status' => $request->status ?? $commissioning->status,
                'notes' => $request->notes,
            ];

            if (Schema::hasColumn('commissionings', 'report_no')) {
                $headerData['report_no'] = $finalCode;
            }
            if (Schema::hasColumn('commissionings', 'qq')) {
                $headerData['qq'] = $request->qq;
            }
            if (Schema::hasColumn('commissionings', 'customer_approval')) {
                $headerData['customer_approval'] = $request->customer_approval;
            }

            $commissioning->update($headerData);

            $commissioning->items()->delete();
            $this->syncChecklistItems($commissioning, $request->items);

            DB::commit();

            return response()->json([
                'status' => 'success',
                'message' => 'Data Komisioning berhasil diperbarui!',
                'data' => $commissioning->load(['customer', 'items']),
            ]);
        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json([
                'status' => 'error',
                'message' => 'Gagal memperbarui data: ' . $e->getMessage(),
            ], 500);
        }
    }

    public function updateStatus(Request $request, $id)
    {
        $request->validate([
            'status' => 'required|in:DRAFT,APPROVED,COMPLETED,REJECTED',
        ]);

        $commissioning = Commissioning::findOrFail($id);
        $commissioning->update([
            'status' => $request->status,
        ]);

        return response()->json([
            'status' => 'success',
            'message' => 'Status Komisioning berhasil diperbarui!',
            'data' => $commissioning,
        ]);
    }

    private function syncChecklistItems(Commissioning $commissioning, array $items): void
    {
        $hasResultCol = Schema::hasColumn('commissioning_items', 'result');
        $hasIsGroupCol = Schema::hasColumn('commissioning_items', 'is_group');

        foreach ($items as $item) {
            $noStr = trim((string) ($item['no'] ?? ''));
            $isGroup = isset($item['isGroup'])
                ? (bool) $item['isGroup']
                : (bool) preg_match('/^[A-Z]$/i', $noStr);

            $itemData = [
                'commissioning_id' => $commissioning->id,
                'no' => $noStr !== '' ? $noStr : null,
                'check_item' => (string) ($item['check_item'] ?? ''),
                'physical' => $isGroup ? '' : (string) ($item['physical'] ?? ''),
                'function' => $isGroup ? '' : (string) ($item['function'] ?? ''),
                'remarks' => $isGroup ? null : ($item['remarks'] ?? null),
            ];

            if ($hasResultCol) {
                $itemData['result'] = '1';
            }
            if ($hasIsGroupCol) {
                $itemData['is_group'] = $isGroup;
            }

            CommissioningItem::create($itemData);
        }
    }
}