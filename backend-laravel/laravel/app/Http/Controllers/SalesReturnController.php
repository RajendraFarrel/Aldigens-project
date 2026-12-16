<?php

namespace App\Http\Controllers;

use App\Models\SalesReturn;
use App\Models\Customer;
use App\Models\Invoice;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

class SalesReturnController extends Controller
{
    public function index()
    {
        $rows = SalesReturn::orderByDesc('id')->get();
        $data = $rows->map(fn ($row) => $this->formatReturn($row));

        return response()->json([
            'status' => 'success',
            'data'   => $data,
        ]);
    }

    public function show($id)
    {
        $row = SalesReturn::find($id);
        if (!$row) {
            return response()->json([
                'status'  => 'error',
                'message' => 'Data Sales Return tidak ditemukan.',
            ], 404);
        }

        return response()->json([
            'status' => 'success',
            'data'   => $this->formatReturn($row),
        ]);
    }

    public function store(Request $request)
    {
        $returnNo = trim((string) ($request->input('return_no') ?? $request->input('returnNo') ?? ''));
        $date = $request->input('date') ?? $request->input('return_date') ?? now()->toDateString();
        $customerName = trim((string) ($request->input('customer_name') ?? $request->input('customerName') ?? ''));
        $invoiceNo = trim((string) ($request->input('invoice_no') ?? $request->input('invoiceNo') ?? ''));
        $settlementType = $request->input('settlement_type') ?? $request->input('settlementType') ?? 'Potong Piutang';
        $status = $request->input('status') ?? 'Selesai';
        $description = $request->input('description') ?? $request->input('notes') ?? '';
        $items = is_array($request->input('items')) ? $request->input('items') : [];

        if ($returnNo === '') {
            $returnNo = 'SRET-' . date('Ymd') . '-' . rand(100, 999);
        }

        if ($customerName === '' && !$request->filled('customer_id')) {
            return response()->json([
                'status'  => 'error',
                'message' => 'Nama pelanggan wajib diisi.',
            ], 422);
        }

        $columns = Schema::getColumnListing('sales_returns');
        $noCol = in_array('return_no', $columns, true) ? 'return_no' : (in_array('return_number', $columns, true) ? 'return_number' : null);
        if ($noCol && SalesReturn::where($noCol, $returnNo)->exists()) {
            return response()->json([
                'status'  => 'error',
                'message' => "Nomor retur {$returnNo} sudah digunakan.",
            ], 422);
        }

        DB::beginTransaction();
        try {
            $customer = $this->resolveCustomer($request->input('customer_id'), $customerName);
            $invoice = $this->resolveInvoice($request->input('invoice_id'), $invoiceNo);

            $calcTotal = 0;
            foreach ($items as $it) {
                $qty = max(1, (float) ($it['qty'] ?? $it['quantity'] ?? 1));
                $price = (float) ($it['unit_price'] ?? $it['price'] ?? 0);
                $calcTotal += $qty * $price;
            }
            $totalAmount = round($calcTotal > 0 ? $calcTotal : (float) ($request->input('amount') ?? $request->input('total_amount') ?? 0), 2);

            $payload = $this->filterByColumns($columns, [
                'return_no'       => $returnNo,
                'return_number'   => $returnNo,
                'date'            => date('Y-m-d', strtotime((string) $date)),
                'return_date'     => date('Y-m-d', strtotime((string) $date)),
                'customer_id'     => $customer?->id,
                'customer_name'   => $customerName !== '' ? $customerName : ($customer?->customer_name ?? 'Pelanggan Umum'),
                'invoice_id'      => $invoice?->id,
                'invoice_no'      => $invoiceNo !== '' ? $invoiceNo : ($invoice?->invoice_number ?? null),
                'invoice_number'  => $invoiceNo !== '' ? $invoiceNo : ($invoice?->invoice_number ?? null),
                'settlement_type' => $settlementType,
                'status'          => $status,
                'description'     => $description,
                'notes'           => $description,
                'amount'          => $totalAmount,
                'total_amount'    => $totalAmount,
            ]);

            $salesReturn = SalesReturn::unguarded(fn () => SalesReturn::create($payload));

            $this->syncReturnItems($salesReturn->id, $items, true);

            if ($invoice && $settlementType === 'Potong Piutang' && $totalAmount > 0) {
                $invGrand = (float) ($invoice->grand_total ?? 0);
                if ($invGrand > 0 && $totalAmount >= $invGrand && in_array($invoice->status, ['Unpaid', 'Partial'], true)) {
                    $invoice->update(['status' => 'Cancelled']);
                }
            }

            DB::commit();

            return response()->json([
                'status'  => 'success',
                'message' => 'Sales Return berhasil disimpan!',
                'data'    => $this->formatReturn($salesReturn->fresh()),
            ], 201);
        } catch (\Throwable $e) {
            DB::rollBack();
            return response()->json([
                'status'  => 'error',
                'message' => 'Gagal menyimpan Sales Return: ' . $e->getMessage(),
            ], 500);
        }
    }

    public function update(Request $request, $id)
    {
        $salesReturn = SalesReturn::find($id);
        if (!$salesReturn) {
            return response()->json([
                'status'  => 'error',
                'message' => 'Data Sales Return tidak ditemukan.',
            ], 404);
        }

        $returnNo = trim((string) ($request->input('return_no') ?? $request->input('returnNo') ?? $salesReturn->return_no ?? $salesReturn->return_number ?? ''));
        $date = $request->input('date') ?? $request->input('return_date') ?? $salesReturn->date ?? now()->toDateString();
        $customerName = trim((string) ($request->input('customer_name') ?? $request->input('customerName') ?? $salesReturn->customer_name ?? ''));
        $invoiceNo = trim((string) ($request->input('invoice_no') ?? $request->input('invoiceNo') ?? ''));
        $settlementType = $request->input('settlement_type') ?? $request->input('settlementType') ?? 'Potong Piutang';
        $status = $request->input('status') ?? $salesReturn->status ?? 'Selesai';
        $description = $request->input('description') ?? $request->input('notes') ?? '';
        $items = is_array($request->input('items')) ? $request->input('items') : [];

        $columns = Schema::getColumnListing('sales_returns');
        $noCol = in_array('return_no', $columns, true) ? 'return_no' : (in_array('return_number', $columns, true) ? 'return_number' : null);
        if ($noCol && $returnNo !== '' && SalesReturn::where($noCol, $returnNo)->where('id', '!=', $salesReturn->id)->exists()) {
            return response()->json([
                'status'  => 'error',
                'message' => "Nomor retur {$returnNo} sudah digunakan oleh dokumen lain.",
            ], 422);
        }

        DB::beginTransaction();
        try {
            $this->revertReturnItemsStock($salesReturn->id);

            $customer = $this->resolveCustomer($request->input('customer_id'), $customerName);
            $invoice = $this->resolveInvoice($request->input('invoice_id'), $invoiceNo);

            $calcTotal = 0;
            foreach ($items as $it) {
                $qty = max(1, (float) ($it['qty'] ?? $it['quantity'] ?? 1));
                $price = (float) ($it['unit_price'] ?? $it['price'] ?? 0);
                $calcTotal += $qty * $price;
            }
            $totalAmount = round($calcTotal > 0 ? $calcTotal : (float) ($request->input('amount') ?? $request->input('total_amount') ?? 0), 2);

            $payload = $this->filterByColumns($columns, [
                'return_no'       => $returnNo,
                'return_number'   => $returnNo,
                'date'            => date('Y-m-d', strtotime((string) $date)),
                'return_date'     => date('Y-m-d', strtotime((string) $date)),
                'customer_id'     => $customer?->id,
                'customer_name'   => $customerName !== '' ? $customerName : ($customer?->customer_name ?? 'Pelanggan Umum'),
                'invoice_id'      => $invoice?->id,
                'invoice_no'      => $invoiceNo !== '' ? $invoiceNo : ($invoice?->invoice_number ?? null),
                'invoice_number'  => $invoiceNo !== '' ? $invoiceNo : ($invoice?->invoice_number ?? null),
                'settlement_type' => $settlementType,
                'status'          => $status,
                'description'     => $description,
                'notes'           => $description,
                'amount'          => $totalAmount,
                'total_amount'    => $totalAmount,
            ]);

            SalesReturn::unguarded(fn () => $salesReturn->update($payload));

            $this->syncReturnItems($salesReturn->id, $items, true);

            DB::commit();

            return response()->json([
                'status'  => 'success',
                'message' => 'Sales Return berhasil diperbarui!',
                'data'    => $this->formatReturn($salesReturn->fresh()),
            ]);
        } catch (\Throwable $e) {
            DB::rollBack();
            return response()->json([
                'status'  => 'error',
                'message' => 'Gagal memperbarui Sales Return: ' . $e->getMessage(),
            ], 500);
        }
    }

    public function destroy($id)
    {
        $salesReturn = SalesReturn::find($id);
        if (!$salesReturn) {
            return response()->json([
                'status'  => 'error',
                'message' => 'Data Sales Return tidak ditemukan.',
            ], 404);
        }

        DB::beginTransaction();
        try {
            $this->revertReturnItemsStock($salesReturn->id);

            if (Schema::hasTable('sales_return_items')) {
                $itemCols = Schema::getColumnListing('sales_return_items');
                $fkCol = in_array('sales_return_id', $itemCols, true) ? 'sales_return_id' : 'return_id';
                DB::table('sales_return_items')->where($fkCol, $salesReturn->id)->delete();
            }

            $salesReturn->delete();
            DB::commit();

            return response()->json([
                'status'  => 'success',
                'message' => 'Sales Return berhasil dihapus.',
            ]);
        } catch (\Throwable $e) {
            DB::rollBack();
            return response()->json([
                'status'  => 'error',
                'message' => 'Gagal menghapus Sales Return: ' . $e->getMessage(),
            ], 500);
        }
    }

    private function formatReturn(SalesReturn $row): array
    {
        $arr = $row->toArray();

        $customerName = $arr['customer_name'] ?? '';
        if ($customerName === '' && !empty($arr['customer_id']) && Schema::hasTable('customers')) {
            $cust = Customer::find($arr['customer_id']);
            $customerName = $cust?->customer_name ?? $cust?->name ?? '';
        }

        $invoiceNo = $arr['invoice_no'] ?? $arr['invoice_number'] ?? '';
        if ($invoiceNo === '' && !empty($arr['invoice_id']) && Schema::hasTable('invoices')) {
            $inv = Invoice::find($arr['invoice_id']);
            $invoiceNo = $inv?->invoice_number ?? '';
        }

        $items = [];
        if (Schema::hasTable('sales_return_items')) {
            $itemCols = Schema::getColumnListing('sales_return_items');
            $fkCol = in_array('sales_return_id', $itemCols, true) ? 'sales_return_id' : 'return_id';
            $dbItems = DB::table('sales_return_items')->where($fkCol, $row->id)->get();
            $items = $dbItems->map(fn ($it) => [
                'id'          => $it->id ?? null,
                'part_number' => $it->part_number ?? $it->code ?? '',
                'description' => $it->description ?? $it->name ?? '',
                'qty'         => (float) ($it->qty ?? $it->quantity ?? 1),
                'unit_price'  => (float) ($it->unit_price ?? $it->price ?? 0),
                'reason'      => $it->reason ?? 'Barang Cacat / Rusak',
            ])->values()->all();
        }

        $rawDate = (string) ($arr['date'] ?? $arr['return_date'] ?? $arr['created_at'] ?? '');
        $cleanDate = str_contains($rawDate, 'T') ? explode('T', $rawDate)[0] : substr($rawDate, 0, 10);

        return array_merge($arr, [
            'return_no'       => $arr['return_no'] ?? $arr['return_number'] ?? '-',
            'date'            => $cleanDate,
            'customer_name'   => $customerName !== '' ? $customerName : '-',
            'invoice_no'      => $invoiceNo,
            'settlement_type' => $arr['settlement_type'] ?? 'Potong Piutang',
            'status'          => $arr['status'] ?? 'Selesai',
            'description'     => $arr['description'] ?? $arr['notes'] ?? '',
            'amount'          => (float) ($arr['amount'] ?? $arr['total_amount'] ?? 0),
            'items'           => $items,
        ]);
    }

    private function resolveCustomer($customerId, string $customerName): ?Customer
    {
        if (!Schema::hasTable('customers')) {
            return null;
        }

        if (!empty($customerId)) {
            $found = Customer::find($customerId);
            if ($found) {
                return $found;
            }
        }

        $custCols = Schema::getColumnListing('customers');
        $nameCol = in_array('customer_name', $custCols, true) ? 'customer_name' : (in_array('name', $custCols, true) ? 'name' : null);

        if ($nameCol && $customerName !== '') {
            $found = Customer::whereRaw("LOWER({$nameCol}) = ?", [mb_strtolower($customerName)])->first()
                ?? Customer::where($nameCol, 'like', '%' . $customerName . '%')->first();
            if ($found) {
                return $found;
            }
        }

        return Customer::first();
    }

    private function resolveInvoice($invoiceId, string $invoiceNo): ?Invoice
    {
        if (!Schema::hasTable('invoices')) {
            return null;
        }

        if (!empty($invoiceId)) {
            $found = Invoice::find($invoiceId);
            if ($found) {
                return $found;
            }
        }

        if ($invoiceNo !== '') {
            return Invoice::where('invoice_number', $invoiceNo)->first();
        }

        return null;
    }

    private function syncReturnItems(int $salesReturnId, array $items, bool $adjustStock): void
    {
        if (!Schema::hasTable('sales_return_items')) {
            return;
        }

        $itemCols = Schema::getColumnListing('sales_return_items');
        $fkCol = in_array('sales_return_id', $itemCols, true) ? 'sales_return_id' : 'return_id';

        DB::table('sales_return_items')->where($fkCol, $salesReturnId)->delete();

        foreach ($items as $it) {
            $partNo = trim((string) ($it['part_number'] ?? $it['code'] ?? ''));
            $desc = (string) ($it['description'] ?? 'Retur Barang');
            $qty = max(1, (float) ($it['qty'] ?? $it['quantity'] ?? 1));
            $price = (float) ($it['unit_price'] ?? $it['price'] ?? 0);
            $reason = (string) ($it['reason'] ?? 'Barang Cacat / Rusak');
            $subtotal = round($qty * $price, 2);

            $row = $this->filterByColumns($itemCols, [
                $fkCol        => $salesReturnId,
                'part_number' => $partNo !== '' ? $partNo : null,
                'code'        => $partNo !== '' ? $partNo : null,
                'description' => $desc,
                'name'        => $desc,
                'qty'         => $qty,
                'quantity'    => $qty,
                'unit_price'  => $price,
                'price'       => $price,
                'reason'      => $reason,
                'subtotal'    => $subtotal,
                'total'       => $subtotal,
                'created_at'  => now(),
                'updated_at'  => now(),
            ]);

            DB::table('sales_return_items')->insert($row);

            if ($adjustStock && $partNo !== '') {
                $this->adjustProductStock($partNo, $qty);
            }
        }
    }

    private function revertReturnItemsStock(int $salesReturnId): void
    {
        if (!Schema::hasTable('sales_return_items')) {
            return;
        }

        $itemCols = Schema::getColumnListing('sales_return_items');
        $fkCol = in_array('sales_return_id', $itemCols, true) ? 'sales_return_id' : 'return_id';
        $oldItems = DB::table('sales_return_items')->where($fkCol, $salesReturnId)->get();

        foreach ($oldItems as $old) {
            $partNo = trim((string) ($old->part_number ?? $old->code ?? ''));
            $qty = (float) ($old->qty ?? $old->quantity ?? 0);
            if ($partNo !== '' && $qty > 0) {
                $this->adjustProductStock($partNo, -$qty);
            }
        }
    }

    private function adjustProductStock(string $partNumber, float $deltaQty): void
    {
        if (!Schema::hasTable('products')) {
            return;
        }

        $prodCols = Schema::getColumnListing('products');
        $codeCol = in_array('part_number', $prodCols, true) ? 'part_number' : (in_array('code', $prodCols, true) ? 'code' : null);
        $stockCol = in_array('stock', $prodCols, true) ? 'stock' : (in_array('qty', $prodCols, true) ? 'qty' : (in_array('current_stock', $prodCols, true) ? 'current_stock' : null));

        if (!$codeCol || !$stockCol) {
            return;
        }

        $product = DB::table('products')->where($codeCol, $partNumber)->first();
        if ($product) {
            $newStock = max(0, (float) ($product->{$stockCol} ?? 0) + $deltaQty);
            DB::table('products')->where('id', $product->id)->update([$stockCol => $newStock]);
        }
    }

    private function filterByColumns(array $columns, array $data): array
    {
        return array_filter(
            $data,
            fn ($key) => in_array($key, $columns, true),
            ARRAY_FILTER_USE_KEY
        );
    }
}