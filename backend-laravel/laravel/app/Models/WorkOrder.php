<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

class WorkOrder extends Model
{
    use HasFactory;

    protected $fillable = [
        'wo_no',
        'date',
        'ref_bom',
        'bom_id',
        'bom_output_qty',
        'product_id',
        'part_number',
        'product',
        'man_power',
        'jobdesc',
        'model_bracket',
        'target_qty',
        'start_date',
        'finish_date',
        'status',
        'raw_materials',
        'consumables_b',
        'consumables_c',
        'created_by',
    ];

    protected $casts = [
        'bom_output_qty' => 'float',
        'target_qty'     => 'integer',
        'raw_materials'  => 'array',
        'consumables_b'  => 'array',
        'consumables_c'  => 'array',
    ];

    protected $appends = [
        'woNo',
        'refBOM',
        'targetQty',
    ];

    public function getWoNoAttribute(): ?string
    {
        return $this->attributes['wo_no'] ?? null;
    }

    public function getRefBOMAttribute(): ?string
    {
        return $this->attributes['ref_bom'] ?? null;
    }

    public function getTargetQtyAttribute(): int
    {
        return (int) ($this->attributes['target_qty'] ?? 1);
    }
}