<?php

use App\Meridian;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;

class AddMeridianClassicInterpretation extends Migration
{
    public function up()
    {
        $model = new Meridian;
        $model->getConnection()->getSchemaBuilder()->table($model->getTable(), function (Blueprint $table) {
            $table->json('classic_interpretation')->nullable();
        });
    }

    public function down()
    {
        $model = new Meridian;
        $model->getConnection()->getSchemaBuilder()->table($model->getTable(), function (Blueprint $table) {
            $table->dropColumn('classic_interpretation');
        });
    }
}
