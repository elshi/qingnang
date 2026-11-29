<?php

namespace App\Console\Commands;

use App\Acupoint;
use Illuminate\Console\Command;
use Illuminate\Database\Schema\Blueprint;
use RuntimeException;

class ImportAcupointGuides extends Command
{
    protected $signature = 'acupoints:import-guides {--retire-legacy : 回填完成后删除已备份的旧正文列}';
    protected $description = '按穴名和原主键回填穴位学习资料，保留已有校订';

    public function handle()
    {
        $profiles = json_decode(file_get_contents(database_path('atlas/acupoint-profiles.json')), true, 512, JSON_THROW_ON_ERROR);
        $written = (new Acupoint)->getConnection()->transaction(function () use ($profiles) {
            $rows = Acupoint::query()->orderBy('acupoint_id')->lockForUpdate()->get();
            $seen = [];
            $written = 0;
            foreach ($rows as $row) {
                $name = trim(preg_replace('/[（(][^（）()]*[）)]\s*$/u', '', $row->name));
                if (!isset($profiles[$name]) || isset($seen[$name])) throw new RuntimeException('穴名未唯一匹配：'.$row->name);
                $seen[$name] = true;
                if ($row->study_guide !== null) continue;
                $profile = $profiles[$name];
                $row->point_code = $profile['code'] ?: null;
                $row->pinyin = $profile['pinyin'];
                $row->body_region = $profile['region'];
                $row->standard_location = $profile['standard_location'];
                $row->traditional_summary = $profile['traditional'];
                unset($profile['code'], $profile['pinyin'], $profile['region'], $profile['standard_location'], $profile['traditional']);
                $row->study_guide = $profile;
                $row->save();
                $written++;
            }
            if (count($seen) !== count($profiles)) throw new RuntimeException('穴位目录与数据集不完整匹配');
            return $written;
        });
        $this->info('已核对 '.count($profiles).' 条，写入 '.$written.' 条。');
        if ($this->option('retire-legacy')) {
            $point = new Acupoint;
            $legacy = array_values(array_intersect([
                'adscription', 'indications', 'locate', 'acupoints', 'acupuncture',
                'precautions', 'points', 'notes', 'position',
            ], $point->catalogColumns()));
            if (!$legacy) return;
            if (in_array('locate', $legacy, true) && $point->newQuery()->where('locate','like','%<img%')->exists()) {
                throw new RuntimeException('定位列仍含图片，请先保留其图片引用');
            }
            if ($point->newQuery()->whereNull('study_guide')->orWhereNull('standard_location')->exists()) {
                throw new RuntimeException('尚有穴位未完成回填');
            }
            $point->getConnection()->getSchemaBuilder()->table($point->getTable(), function (Blueprint $table) use ($legacy) {
                $table->dropColumn($legacy);
            });
            $this->info('已移除旧列 '.implode(', ', $legacy));
        }
    }
}
