<?php

namespace App\Console\Commands;

use App\Meridian;
use Illuminate\Console\Command;
use RuntimeException;

class ImportMeridianClassics extends Command
{
    protected $signature = 'meridians:import-classics';
    protected $description = '按经名补录十二正经与奇经八脉的典籍解读';

    public function handle()
    {
        $channels = json_decode(file_get_contents(database_path('atlas/channels.json')), true, 512, JSON_THROW_ON_ERROR);
        $drafts = json_decode(file_get_contents(database_path('atlas/classic-interpretations.json')), true, 512, JSON_THROW_ON_ERROR);
        $entries = [];
        foreach ($channels as $channel) {
            $section = collect($channel['sections'])->firstWhere('title', '循行原文');
            $draft = $drafts[$channel['key']] ?? null;
            if (!$section || empty($section['source']) || empty($draft['excerpt']) ||
                strpos($section['text'], $draft['excerpt']) === false || count($draft['notes'] ?? []) !== 2) {
                throw new RuntimeException('解读或引文不完整：'.$channel['title']);
            }
            foreach ($draft['notes'] as $note) {
                if (empty($note['title']) || empty($note['text'])) throw new RuntimeException('解读段落为空：'.$channel['title']);
            }
            $entries[$channel['title']] = $draft + ['source' => $section['source'], 'original_text' => $section['text']];
        }
        if (count($entries) !== 20 || count($drafts) !== 20) throw new RuntimeException('经脉目录应含 20 条解读');

        $written = (new Meridian)->getConnection()->transaction(function () use ($entries) {
            $rows = Meridian::query()->whereIn('name', array_keys($entries))->orderBy('meridian_id')
                ->lockForUpdate()->get(['meridian_id', 'name', 'classic_interpretation'])->groupBy('name');
            $written = 0;
            foreach ($entries as $name => $entry) {
                if (!isset($rows[$name]) || $rows[$name]->count() !== 1) {
                    throw new RuntimeException('经名必须唯一匹配：'.$name);
                }
                $row = $rows[$name]->first();
                if ($row->classic_interpretation !== null) continue;
                $row->classic_interpretation = $entry;
                $row->save();
                $written++;
            }
            return $written;
        });
        $this->info(sprintf('已匹配 20 条经脉，写入 %d 条，保留已有解读 %d 条。', $written, 20 - $written));
    }
}
