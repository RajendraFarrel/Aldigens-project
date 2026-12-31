<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

class MasterSetting extends Model
{
    use HasFactory;

    protected $fillable = [
        'category',
        'code',
        'name',
        'days',
        'account_no',
        'account_name',
        'description',
        'source',
        'is_active',
        'sort_order',
    ];

    protected $casts = [
        'days' => 'integer',
        'is_active' => 'boolean',
        'sort_order' => 'integer',
    ];

    public function scopeCategory($query, string $category)
    {
        return $query->where('category', strtolower(trim($category)));
    }

    public function scopeActive($query)
    {
        return $query->where('is_active', true);
    }
}