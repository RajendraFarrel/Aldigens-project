<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('work_orders', function (Blueprint $table) {
            $table->id();
            $table->string('wo_no', 100)->unique();
            $table->date('date');
            $table->string('ref_bom', 100)->nullable();
            $table->unsignedBigInteger('bom_id')->nullable();
            $table->decimal('bom_output_qty', 12, 3)->default(1);
            $table->unsignedBigInteger('product_id')->nullable();
            $table->string('part_number', 100)->nullable();
            $table->string('product', 255);
            $table->string('man_power', 150)->nullable();
            $table->text('jobdesc')->nullable();
            $table->string('model_bracket', 255)->nullable();
            $table->integer('target_qty')->default(1);
            $table->date('start_date')->nullable();
            $table->date('finish_date')->nullable();
            $table->string('status', 50)->default('Menunggu');
            $table->json('raw_materials')->nullable();
            $table->json('consumables_b')->nullable();
            $table->json('consumables_c')->nullable();
            $table->unsignedBigInteger('created_by')->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('work_orders');
    }
};