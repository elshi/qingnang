<?php

namespace App\Support;

trait ReadsCatalogColumns
{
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
}
