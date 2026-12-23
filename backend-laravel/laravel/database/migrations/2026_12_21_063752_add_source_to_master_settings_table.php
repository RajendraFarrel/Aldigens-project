<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('master_settings', function (Blueprint $table) {
            if (!Schema::hasColumn('master_settings', 'source')) {
                $table->string('source', 50)->default('manual')->after('description');
            }
        });
    }

    public function down(): void
    {
        Schema::table('master_settings', function (Blueprint $table) {
            if (Schema::hasColumn('master_settings', 'source')) {
                $table->dropColumn('source');
            }
        });
    }
};