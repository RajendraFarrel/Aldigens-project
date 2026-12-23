<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('master_settings', function (Blueprint $table) {
            $table->id();
            $table->string('category', 50)->index(); // terms, shipments, fobs, salesmen, bank_accounts, dll.
            $table->string('code', 50)->nullable();
            $table->string('name', 150);
            $table->integer('days')->nullable(); // khusus terms (jatuh tempo dalam hari)
            $table->string('account_no', 100)->nullable(); // khusus bank_accounts
            $table->string('account_name', 150)->nullable(); // khusus bank_accounts
            $table->text('description')->nullable();
            $table->boolean('is_active')->default(true);
            $table->integer('sort_order')->default(0);
            $table->timestamps();

            $table->index(['category', 'is_active']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('master_settings');
    }
};