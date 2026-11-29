<?php

namespace App;

use Illuminate\Database\Eloquent\Model;

class Meridian extends Model
{
    protected $primaryKey = 'meridian_id';
    public $timestamps = false;
    public $incrementing = false;
    protected $guarded = ['meridian_id'];
    protected $casts = ['meridian_id' => 'integer', 'classic_interpretation' => 'array'];

    public function catalogColumns(): array
    {
        $db = $this->getConnection();
        $table = $this->getTable();
        if ($db->getDriverName() === 'mysql' && strpos($table, '.') !== false) {
            // Laravel 6's getColumnListing assumes the default database.
            list($schema, $name) = explode('.', $table, 2);
            return $db->table('information_schema.columns')->where('TABLE_SCHEMA', $schema)
                ->where('TABLE_NAME', $name)->pluck('COLUMN_NAME')->all();
        }
        return $db->getSchemaBuilder()->getColumnListing($table);
    }

    public function __construct(array $attributes = [])
    {
        parent::__construct($attributes);
        $this->setConnection(config('database.meridians_connection'));
        $this->setTable(config('database.meridians_table'));
    }
}
