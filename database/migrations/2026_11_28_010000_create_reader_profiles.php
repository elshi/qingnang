<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

class CreateReaderProfiles extends Migration
{
    public function up()
    {
        Schema::create('t_reader_profiles', function (Blueprint $table) {
            $table->string('owner_id', 32)->primary();
            $table->string('nickname', 40)->default('');
            $table->string('avatar_key', 255)->default('');
            $table->dateTime('created_at')->nullable();
            $table->dateTime('updated_at')->nullable();
        });
    }

    public function down()
    {
        Schema::dropIfExists('t_reader_profiles');
    }
}
