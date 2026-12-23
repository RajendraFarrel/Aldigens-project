<?php

namespace Database\Seeders;

use App\Models\MasterSetting;
use Illuminate\Database\Seeder;

class MasterSettingSeeder extends Seeder
{
    public function run(): void
    {
        $items = [
            // Term Pembayaran (Terms)
            ['category' => 'terms', 'code' => 'CASH', 'name' => 'CASH', 'days' => 0, 'description' => 'Pembayaran tunai langsung', 'is_active' => true, 'sort_order' => 1],
            ['category' => 'terms', 'code' => 'NET-14', 'name' => 'NET 14', 'days' => 14, 'description' => 'Tempo pembayaran 14 hari', 'is_active' => true, 'sort_order' => 2],
            ['category' => 'terms', 'code' => 'NET-30', 'name' => 'NET 30', 'days' => 30, 'description' => 'Tempo pembayaran 30 hari', 'is_active' => true, 'sort_order' => 3],
            ['category' => 'terms', 'code' => 'NET-45', 'name' => 'NET 45', 'days' => 45, 'description' => 'Tempo pembayaran 45 hari', 'is_active' => true, 'sort_order' => 4],
            ['category' => 'terms', 'code' => 'COD', 'name' => 'CASH ON DELIVERY', 'days' => 0, 'description' => 'Bayar saat barang diterima', 'is_active' => true, 'sort_order' => 5],
            ['category' => 'terms', 'code' => 'NET-60', 'name' => 'NET 60', 'days' => 60, 'description' => 'Tempo pembayaran 60 hari (Khusus)', 'is_active' => false, 'sort_order' => 6],

            // Ekspedisi & Armada
            ['category' => 'shipments', 'code' => 'ARM-01', 'name' => 'B 1234 SZT', 'description' => 'Armada internal', 'is_active' => true, 'sort_order' => 1],

            // FOB (Freight on Board)
            ['category' => 'fobs', 'code' => 'FOB-SP', 'name' => 'FOB Shipping Point', 'description' => 'Tanggung jawab di lokasi pengiriman', 'is_active' => true, 'sort_order' => 1],
            ['category' => 'fobs', 'code' => 'FOB-DT', 'name' => 'FOB Destination', 'description' => 'Tanggung jawab di lokasi tujuan', 'is_active' => true, 'sort_order' => 2],

            // Salesman
            ['category' => 'salesmen', 'code' => 'SLS-01', 'name' => 'FIKHA Y', 'description' => 'Sales', 'is_active' => true, 'sort_order' => 1],

            // Rekening Bank (lengkapi nomor rekening bank lain lewat halaman Pengaturan)
            ['category' => 'bank_accounts', 'code' => 'PERMATA', 'name' => 'BANK PERMATA', 'account_no' => '070.224.339-4', 'account_name' => 'PT. ALDIGENS PUTERA PERSADA', 'description' => 'Rekening utama', 'is_active' => true, 'sort_order' => 1],
            ['category' => 'bank_accounts', 'code' => 'MAYBANK', 'name' => 'MAYBANK', 'account_no' => null, 'account_name' => 'PT. ALDIGENS PUTERA PERSADA', 'description' => 'Lengkapi nomor rekening', 'is_active' => true, 'sort_order' => 2],
            ['category' => 'bank_accounts', 'code' => 'BCA', 'name' => 'BCA', 'account_no' => null, 'account_name' => 'PT. ALDIGENS PUTERA PERSADA', 'description' => 'Lengkapi nomor rekening', 'is_active' => true, 'sort_order' => 3],
            ['category' => 'bank_accounts', 'code' => 'MANDIRI', 'name' => 'MANDIRI', 'account_no' => null, 'account_name' => 'PT. ALDIGENS PUTERA PERSADA', 'description' => 'Lengkapi nomor rekening', 'is_active' => true, 'sort_order' => 4],
            ['category' => 'bank_accounts', 'code' => 'BNI', 'name' => 'BNI', 'account_no' => null, 'account_name' => 'PT. ALDIGENS PUTERA PERSADA', 'description' => 'Lengkapi nomor rekening', 'is_active' => true, 'sort_order' => 5],
            ['category' => 'bank_accounts', 'code' => 'BRI', 'name' => 'BRI', 'account_no' => null, 'account_name' => 'PT. ALDIGENS PUTERA PERSADA', 'description' => 'Lengkapi nomor rekening', 'is_active' => true, 'sort_order' => 6],
        ];

        foreach ($items as $item) {
            MasterSetting::firstOrCreate(
                [
                    'category' => $item['category'],
                    'name' => $item['name'],
                ],
                $item
            );
        }
    }
}