<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('purchase_returns', function (Blueprint $table) {
            if (!Schema::hasColumn('purchase_returns', 'settlement_type')) {
                $table->string('settlement_type')->default('Potong Tagihan')->after('invoice_ref');
            }
            if (!Schema::hasColumn('purchase_returns', 'status')) {
                $table->string('status')->default('Diproses')->after('settlement_type');
            }
        });

        if (!Schema::hasTable('purchase_return_items')) {
            Schema::create('purchase_return_items', function (Blueprint $table) {
                $table->id();
                $table->foreignId('purchase_return_id')->constrained('purchase_returns')->cascadeOnDelete();
                $table->string('part_number')->nullable();
                $table->string('description');
                $table->integer('qty')->default(1);
                $table->decimal('unit_price', 15, 2)->default(0);
                $table->string('reason')->nullable();
                $table->timestamps();
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('purchase_return_items');
        Schema::table('purchase_returns', function (Blueprint $table) {
            $table->dropColumn(['settlement_type', 'status']);
        });
    }
};