<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\MasterSetting;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class MasterSettingController extends Controller
{
    public function index(Request $request)
    {
        $query = MasterSetting::query();

        if ($request->filled('category')) {
            $query->where('category', strtolower(trim((string) $request->query('category'))));
        }

        if ($request->boolean('active_only')) {
            $query->where('is_active', true);
        } elseif ($request->filled('status') && $request->query('status') !== 'all') {
            $query->where('is_active', strtolower($request->query('status')) === 'active');
        }

        if ($request->filled('source') && $request->query('source') !== 'all') {
            $query->where('source', strtolower(trim((string) $request->query('source'))));
        }

        if ($request->filled('search')) {
            $search = trim((string) $request->query('search'));
            $query->where(function ($q) use ($search) {
                $q->where('code', 'like', "%{$search}%")
                  ->orWhere('name', 'like', "%{$search}%")
                  ->orWhere('account_no', 'like', "%{$search}%")
                  ->orWhere('description', 'like', "%{$search}%");
            });
        }

        $data = $query
            ->orderBy('category')
            ->orderBy('sort_order')
            ->orderBy('id')
            ->get();

        return response()->json([
            'success' => true,
            'data' => $data,
        ]);
    }

    public function store(Request $request)
    {
        $normalizedCategory = strtolower(trim((string) $request->input('category', '')));
        $request->merge([
            'category' => $normalizedCategory,
            'code' => $request->filled('code') ? strtoupper(trim((string) $request->input('code'))) : null,
            'name' => trim((string) $request->input('name', '')),
        ]);

        $validated = $request->validate([
            'category' => ['required', 'string', 'max:50', 'regex:/^[a-z0-9_-]+$/'],
            'code' => [
                'nullable',
                'string',
                'max:50',
                Rule::unique('master_settings', 'code')
                    ->where(fn ($q) => $q->where('category', $normalizedCategory)),
            ],
            'name' => [
                'required',
                'string',
                'max:150',
                Rule::unique('master_settings', 'name')
                    ->where(fn ($q) => $q->where('category', $normalizedCategory)),
            ],
            'days' => ['nullable', 'integer', 'min:0'],
            'account_no' => ['nullable', 'string', 'max:100'],
            'account_name' => ['nullable', 'string', 'max:150'],
            'description' => ['nullable', 'string'],
            'source' => ['nullable', 'string', 'max:50'],
            'is_active' => ['sometimes', 'boolean'],
            'sort_order' => ['nullable', 'integer', 'min:0'],
        ], [
            'category.required' => 'Kategori wajib diisi.',
            'category.regex' => 'Format kategori hanya boleh huruf kecil, angka, strip (-), atau underscore (_).',
            'name.required' => 'Nama wajib diisi.',
            'name.unique' => 'Nama ini sudah ada di kategori yang sama.',
            'code.unique' => 'Kode ini sudah dipakai di kategori yang sama.',
        ]);

        $validated['source'] = $validated['source'] ?? 'manual';
        $validated['is_active'] = $validated['is_active'] ?? true;
        $validated['sort_order'] = $validated['sort_order'] ?? ((int) MasterSetting::where('category', $normalizedCategory)->max('sort_order') + 1);

        $setting = MasterSetting::create($validated);

        return response()->json([
            'success' => true,
            'message' => 'Data pengaturan berhasil ditambahkan.',
            'data' => $setting,
        ], 201);
    }

    public function show($id)
    {
        $setting = MasterSetting::findOrFail($id);

        return response()->json([
            'success' => true,
            'data' => $setting,
        ]);
    }

    public function update(Request $request, $id)
    {
        $setting = MasterSetting::findOrFail($id);
        $targetCategory = $request->filled('category')
            ? strtolower(trim((string) $request->input('category')))
            : $setting->category;

        $request->merge([
            'category' => $targetCategory,
            'code' => $request->has('code')
                ? ($request->filled('code') ? strtoupper(trim((string) $request->input('code'))) : null)
                : $setting->code,
            'name' => $request->has('name') ? trim((string) $request->input('name', '')) : $setting->name,
        ]);

        $validated = $request->validate([
            'category' => ['required', 'string', 'max:50', 'regex:/^[a-z0-9_-]+$/'],
            'code' => [
                'nullable',
                'string',
                'max:50',
                Rule::unique('master_settings', 'code')
                    ->where(fn ($q) => $q->where('category', $targetCategory))
                    ->ignore($setting->id),
            ],
            'name' => [
                'required',
                'string',
                'max:150',
                Rule::unique('master_settings', 'name')
                    ->where(fn ($q) => $q->where('category', $targetCategory))
                    ->ignore($setting->id),
            ],
            'days' => ['nullable', 'integer', 'min:0'],
            'account_no' => ['nullable', 'string', 'max:100'],
            'account_name' => ['nullable', 'string', 'max:150'],
            'description' => ['nullable', 'string'],
            'source' => ['nullable', 'string', 'max:50'],
            'is_active' => ['sometimes', 'boolean'],
            'sort_order' => ['nullable', 'integer', 'min:0'],
        ], [
            'name.required' => 'Nama wajib diisi.',
            'name.unique' => 'Nama ini sudah ada di kategori yang sama.',
            'code.unique' => 'Kode ini sudah dipakai di kategori yang sama.',
        ]);

        $setting->update($validated);

        return response()->json([
            'success' => true,
            'message' => 'Data pengaturan berhasil diperbarui.',
            'data' => $setting->fresh(),
        ]);
    }

    public function toggleStatus($id)
    {
        $setting = MasterSetting::findOrFail($id);
        $setting->is_active = ! $setting->is_active;
        $setting->save();

        return response()->json([
            'success' => true,
            'message' => $setting->is_active ? 'Data berhasil diaktifkan.' : 'Data berhasil dinonaktifkan.',
            'data' => $setting,
        ]);
    }

    public function destroy($id)
    {
        $setting = MasterSetting::findOrFail($id);
        $setting->delete();

        return response()->json([
            'success' => true,
            'message' => 'Data pengaturan berhasil dihapus.',
        ]);
    }

    public function syncFromTransactions(): JsonResponse
    {
        $salesSources = ['quotation', 'sales_order', 'delivery_order', 'invoice'];
        $purchaseSources = ['purchase_order'];

        // Sesuaiin nama tabel & kolom ini sama migration asli di database kamu
        $sources = [
            'quotation' => [
                'table' => 'quotations',
                'label' => 'Quotation',
                'fields' => [
                    'terms' => ['terms_of_payment', 'payment_terms', 'terms'],
                    'currencies' => ['currency'],
                    'places_of_delivery' => ['place_of_delivery', 'delivery_place'],
                    'warranty_terms' => ['terms_of_warranty', 'warranty'],
                    'delivery_terms' => ['terms_of_delivery', 'delivery_terms'],
                    'salesmen' => ['salesman', 'sales_name'],
                ],
            ],
            'sales_order' => [
                'table' => 'sales_orders',
                'label' => 'Sales Order',
                'fields' => [
                    'terms' => ['terms_of_payment', 'payment_terms', 'terms'],
                    'shipments' => ['shipment', 'ship_via', 'expedition'],
                    'fobs' => ['fob'],
                    'salesmen' => ['salesman', 'sales_name'],
                    'currencies' => ['currency'],
                ],
            ],
            'delivery_order' => [
                'table' => 'delivery_orders',
                'label' => 'Delivery Order',
                'fields' => [
                    'shipments' => ['shipment', 'ship_via', 'expedition', 'vehicle_no', 'driver'],
                    'fobs' => ['fob'],
                    'places_of_delivery' => ['place_of_delivery', 'delivery_place'],
                ],
            ],
            'invoice' => [
                'table' => 'invoices',
                'label' => 'Invoice',
                'fields' => [
                    'terms' => ['terms_of_payment', 'payment_terms', 'terms'],
                    'fobs' => ['fob'],
                    'shipments' => ['shipment', 'ship_via'],
                    'salesmen' => ['salesman', 'sales_name'],
                    'bank_accounts' => ['bank_name', 'bank_account'],
                    'currencies' => ['currency'],
                ],
            ],
            'purchase_order' => [
                'table' => 'purchase_orders',
                'label' => 'Purchase Order',
                'fields' => [
                    'terms' => ['terms_of_payment', 'payment_terms', 'terms'],
                    'shipments' => ['shipment', 'ship_via', 'expedition'],
                    'fobs' => ['fob'],
                    'currencies' => ['currency'],
                    'places_of_delivery' => ['place_of_delivery', 'delivery_place'],
                    'delivery_terms' => ['terms_of_delivery', 'delivery_terms'],
                ],
            ],
        ];

        $added = 0;
        $updatedSource = 0;
        $scannedSources = [];
        $missingTables = [];

        foreach ($sources as $sourceKey => $config) {
            $table = $config['table'];
            if (!Schema::hasTable($table)) {
                $missingTables[] = $table;
                continue;
            }

            $scannedSources[] = $config['label'];

            foreach ($config['fields'] as $category => $candidateCols) {
                $matchedCol = null;
                foreach ($candidateCols as $col) {
                    if (Schema::hasColumn($table, $col)) {
                        $matchedCol = $col;
                        break;
                    }
                }

                if (!$matchedCol) {
                    continue;
                }

                $values = DB::table($table)
                    ->whereNotNull($matchedCol)
                    ->distinct()
                    ->pluck($matchedCol);

                foreach ($values as $raw) {
                    $name = trim((string) $raw);
                    if ($name === '' || $name === '-') {
                        continue;
                    }

                    $existing = MasterSetting::where('category', $category)
                        ->whereRaw('LOWER(name) = ?', [Str::lower($name)])
                        ->first();

                    if ($existing) {
                        $isCrossModule =
                            (in_array($existing->source, $salesSources, true) && in_array($sourceKey, $purchaseSources, true)) ||
                            (in_array($existing->source, $purchaseSources, true) && in_array($sourceKey, $salesSources, true));

                        if ($isCrossModule && $existing->source !== 'sales_purchase') {
                            $existing->update(['source' => 'sales_purchase']);
                            $updatedSource++;
                        }
                        continue;
                    }

                    $baseCode = strtoupper(Str::slug(Str::limit($name, 20, ''), '-'));
                    if ($baseCode === '') {
                        $baseCode = strtoupper(Str::substr($category, 0, 4)) . '-' . (MasterSetting::where('category', $category)->count() + 1);
                    }

                    $code = $baseCode;
                    $suffix = 2;
                    while (MasterSetting::where('category', $category)->where('code', $code)->exists()) {
                        $code = Str::limit($baseCode, 16, '') . '-' . $suffix;
                        $suffix++;
                    }

                    $days = null;
                    if ($category === 'terms') {
                        $days = preg_match('/(\d+)/', $name, $m) ? (int) $m[1] : 0;
                    }

                    $nextOrder = (int) MasterSetting::where('category', $category)->max('sort_order') + 1;

                    MasterSetting::create([
                        'category' => $category,
                        'code' => $code,
                        'name' => $name,
                        'days' => $days,
                        'account_no' => null,
                        'account_name' => $category === 'bank_accounts' ? 'PT. ALDIGENS PUTERA PERSADA' : null,
                        'description' => 'Ditarik otomatis dari ' . $config['label'],
                        'source' => $sourceKey,
                        'is_active' => true,
                        'sort_order' => $nextOrder,
                    ]);

                    $added++;
                }
            }
        }

        return response()->json([
            'success' => true,
            'message' => $added > 0
                ? "Sinkron selesai! {$added} data baru berhasil ditarik dari transaksi."
                : 'Semua data yang cocok di transaksi udah masuk ke Pengaturan.',
            'summary' => [
                'added' => $added,
                'updated_source' => $updatedSource,
                'scanned_sources' => $scannedSources,
                'missing_tables' => $missingTables,
            ],
        ]);
    }
}