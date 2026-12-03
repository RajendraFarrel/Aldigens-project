<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class PurchaseReturn extends Model
{
    protected $guarded = ['id'];

    protected $appends = [
        'return_number',
        'supplier_name',
        'ref_document',
        'total_amount',
        'notes',
    ];

    public function items(): HasMany
    {
        return $this->hasMany(PurchaseReturnItem::class);
    }

    public function getReturnNumberAttribute()
    {
        return $this->attributes['return_no'] ?? null;
    }

    public function getSupplierNameAttribute()
    {
        return $this->attributes['vendor_name'] ?? null;
    }

    public function getRefDocumentAttribute()
    {
        return $this->attributes['invoice_ref'] ?? null;
    }

    public function getTotalAmountAttribute()
    {
        return (float) ($this->attributes['amount'] ?? 0);
    }

    public function getNotesAttribute()
    {
        return $this->attributes['description'] ?? null;
    }
}