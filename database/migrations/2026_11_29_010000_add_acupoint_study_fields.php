<?php

use App\Acupoint;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;

class AddAcupointStudyFields extends Migration
{
    public function up()
    {
        $point = new Acupoint;
        $point->getConnection()->getSchemaBuilder()->table($point->getTable(), function (Blueprint $table) {
            $table->string('point_code', 20)->nullable();
            $table->string('body_region', 60)->nullable();
            $table->text('standard_location')->nullable();
            $table->text('traditional_summary')->nullable();
            $table->json('study_guide')->nullable();
        });
    }

    public function down()
    {
        $point = new Acupoint;
        $point->getConnection()->getSchemaBuilder()->table($point->getTable(), function (Blueprint $table) {
            $table->dropColumn(['point_code', 'body_region', 'standard_location', 'traditional_summary', 'study_guide']);
        });
    }
}
