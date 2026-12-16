<?php

namespace App\Http\Controllers;

use App\Models\PurchaseRequest;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class PurchaseRequestController extends Controller
{
    public function index(Request $request)
    {
        $rows = PurchaseRequest::with(['items.product', 'supplier', 'requester'])
            ->orderByDesc('request_date')
            ->orderByDesc('id')
            ->get();

        return response()->json([
            'status' => 'success',
            'data'   => $rows,
        ]);
    }

    public function store(Request $request)
    {
        $data = $request->validate([
            'document_number'    => 'required|string|max:100|unique:purchase_requests,document_number',
            'request_date'       => 'required|date',
            'requester_id'       => 'nullable|exists:users,id',
            'supplier_id'        => 'nullable|exists:suppliers,id',
            'request_type'       => 'nullable|string|max:100',
            'notes'              => 'nullable|string',
            'status'             => 'nullable|in:DRAFT,WAITING APPROVAL,APPROVED,REJECTED,COMPLETED',
            'items'              => 'required|array|min:1',
            'items.*.product_id' => 'required|exists:products,id',
            'items.*.quantity'   => 'required|numeric|min:0.001',
            'items.*.unit'       => 'required|string|max:50',
            'items.*.notes'      => 'nullable|string',
        ], [
            'document_number.unique'      => 'Nomor PR sudah terdaftar.',
            'items.*.product_id.required' => 'Setiap item wajib dipilih dari master barang.',
            'items.*.product_id.exists'   => 'Barang yang dipilih tidak ditemukan di database.',
        ]);

        $pr = DB::transaction(function () use ($data, $request) {
            $userId = $request->user()?->id;
            $payload = collect($data)->except('items')->toArray();
            $payload['requester_id'] = $data['requester_id'] ?? $userId;
            $payload['created_by'] = $userId;
            $payload['status'] = $data['status'] ?? 'WAITING APPROVAL';

            $pr = PurchaseRequest::create($payload);
            $pr->items()->createMany($data['items']);

            return $pr->load(['items.product', 'supplier', 'requester']);
        });

        return response()->json([
            'status'  => 'success',
            'message' => "Purchase Request {$pr->document_number} berhasil disimpan!",
            'data'    => $pr,
        ], 201);
    }

    public function show($id)
    {
        $purchaseRequest = PurchaseRequest::with(['items.product', 'supplier', 'requester'])->find($id);
        if (!$purchaseRequest) {
            return response()->json([
                'status'  => 'error',
                'message' => 'Data Purchase Request tidak ditemukan.',
            ], 404);
        }

        return response()->json([
            'status' => 'success',
            'data'   => $purchaseRequest,
        ]);
    }

    public function update(Request $request, $id)
    {
        $purchaseRequest = PurchaseRequest::find($id);
        if (!$purchaseRequest) {
            return response()->json([
                'status'  => 'error',
                'message' => 'Data Purchase Request tidak ditemukan.',
            ], 404);
        }

        // Jika hanya mengirim perubahan status (fallback jika route /status belum terdaftar)
        if ($request->has('status') && !$request->has('items')) {
            return $this->updateStatus($request, $id);
        }

        if (!in_array($purchaseRequest->status, ['DRAFT', 'WAITING APPROVAL'], true)) {
            return response()->json([
                'status'  => 'error',
                'message' => 'PR yang sudah disetujui, ditolak, atau diproses ke PO tidak dapat diedit.',
            ], 422);
        }

        $data = $request->validate([
            'document_number'    => 'required|string|max:100|unique:purchase_requests,document_number,' . $purchaseRequest->id,
            'request_date'       => 'required|date',
            'requester_id'       => 'nullable|exists:users,id',
            'supplier_id'        => 'nullable|exists:suppliers,id',
            'request_type'       => 'nullable|string|max:100',
            'notes'              => 'nullable|string',
            'status'             => 'nullable|in:DRAFT,WAITING APPROVAL,APPROVED,REJECTED,COMPLETED',
            'items'              => 'required|array|min:1',
            'items.*.product_id' => 'required|exists:products,id',
            'items.*.quantity'   => 'required|numeric|min:0.001',
            'items.*.unit'       => 'required|string|max:50',
            'items.*.notes'      => 'nullable|string',
        ]);

        $updated = DB::transaction(function () use ($data, $purchaseRequest) {
            $payload = collect($data)->except('items')->toArray();
            if (!isset($payload['status'])) {
                $payload['status'] = $purchaseRequest->status;
            }

            $purchaseRequest->update($payload);
            $purchaseRequest->items()->delete();
            $purchaseRequest->items()->createMany($data['items']);

            return $purchaseRequest->fresh(['items.product', 'supplier', 'requester']);
        });

        return response()->json([
            'status'  => 'success',
            'message' => "Purchase Request {$updated->document_number} berhasil diperbarui!",
            'data'    => $updated,
        ]);
    }

    public function destroy($id)
    {
        $purchaseRequest = PurchaseRequest::find($id);
        if (!$purchaseRequest) {
            return response()->json([
                'status'  => 'error',
                'message' => 'Data Purchase Request tidak ditemukan.',
            ], 404);
        }

        if (!in_array($purchaseRequest->status, ['DRAFT', 'WAITING APPROVAL', 'REJECTED'], true)) {
            return response()->json([
                'status'  => 'error',
                'message' => 'PR yang sudah disetujui atau diproses ke PO tidak dapat dihapus.',
            ], 422);
        }

        DB::transaction(function () use ($purchaseRequest) {
            $purchaseRequest->items()->delete();
            $purchaseRequest->delete();
        });

        return response()->json([
            'status'  => 'success',
            'message' => 'Purchase Request berhasil dihapus.',
        ]);
    }

    public function updateStatus(Request $request, $id)
    {
        $purchaseRequest = PurchaseRequest::find($id);
        if (!$purchaseRequest) {
            return response()->json([
                'status'  => 'error',
                'message' => 'Data Purchase Request tidak ditemukan.',
            ], 404);
        }

        $data = $request->validate([
            'status' => 'required|in:DRAFT,WAITING APPROVAL,APPROVED,REJECTED,COMPLETED',
        ]);

        $isDecision = in_array($data['status'], ['APPROVED', 'REJECTED'], true);

        $purchaseRequest->update([
            'status'      => $data['status'],
            'approved_by' => $isDecision ? $request->user()?->id : $purchaseRequest->approved_by,
            'approved_at' => $isDecision ? now() : $purchaseRequest->approved_at,
        ]);

        $fresh = $purchaseRequest->fresh(['items.product', 'supplier', 'requester']);

        return response()->json([
            'status'  => 'success',
            'message' => "Status PR {$fresh->document_number} diperbarui menjadi {$fresh->status}.",
            'data'    => $fresh,
        ]);
    }
}