<?php

namespace App\Http\Controllers;

use App\Acupoint;
use App\Support\MeridianAtlas;
use App\Support\PlainText;
use Illuminate\Database\QueryException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;
use Throwable;

class AcupointController extends Controller
{
    private const FIELDS = [
        'acupoint_id', 'name', 'pinyin', 'alias', 'adscription', 'indications',
        'locate', 'acupoints', 'acupuncture', 'precautions', 'points', 'notes',
        'meridian', 'pulse', 'fivepoint', 'specificpoint', 'position', 'five',
        'abbreviation', 'item_order', 'standard_location', 'body_region', 'point_code', 'traditional_summary',
    ];

    private const SEARCH_FIELDS = [
        'name', 'pinyin', 'alias', 'adscription', 'indications', 'locate',
        'acupoints', 'acupuncture', 'precautions', 'points', 'notes', 'meridian',
        'pulse', 'fivepoint', 'specificpoint', 'position', 'five', 'abbreviation',
        'point_code', 'body_region', 'standard_location', 'traditional_summary',
    ];

    public function index(Request $request)
    {
        $validator = Validator::make($request->all(), [
            'page' => 'nullable|integer|min:1',
            'page_size' => 'nullable|integer|min:1|max:100',
            'keyword' => 'nullable|string|max:100',
            'channel' => 'nullable|string|max:30',
        ]);
        if ($validator->fails()) return $this->error($validator->errors()->first(), 422);

        try {
            $page = (int) ($request->input('page') ?: 1);
            $pageSize = (int) ($request->input('page_size') ?: 20);
            $query = Acupoint::query();
            $columns = (new Acupoint)->catalogColumns();
            $fields = array_values(array_intersect(self::FIELDS, $columns));
            $searchFields = array_values(array_intersect(self::SEARCH_FIELDS, $columns));
            if ($request->filled('channel')) {
                $channel = trim((string) $request->input('channel'));
                $query->where(function ($scope) use ($channel) {
                    $scope->where('meridian', $channel)->orWhere('pulse', $channel);
                });
            }
            foreach ($this->keywords($request->input('keyword')) as $keyword) {
                $query->where(function ($search) use ($keyword, $searchFields) {
                    foreach ($searchFields as $index => $field) {
                        $method = $index === 0 ? 'where' : 'orWhere';
                        $search->{$method}($field, 'like', '%' . $keyword . '%');
                    }
                });
            }
            $total = (clone $query)->count();
            $items = $query->orderBy('item_order')->orderBy('acupoint_id')
                ->forPage($page, $pageSize)->get($fields)
                ->map(function (Acupoint $record) { return $this->listItem($record); })->values();

            return $this->success([
                'items' => $items, 'total' => $total, 'page' => $page,
                'page_size' => $pageSize, 'has_more' => $page * $pageSize < $total,
            ]);
        } catch (Throwable $error) {
            return $this->databaseError($error);
        }
    }

    public function show($id)
    {
        if (!$this->validId($id)) return $this->error('穴位 ID 无效', 422);

        try {
            $imageBase = $this->imageBaseUrl();
            $record = Acupoint::query()->find((int) $id);
            if (!$record) return $this->error('未找到该穴位', 404);
            $item = $this->listItem($record);
            $atlas = MeridianAtlas::pointDetail((int) $record->acupoint_id, $item['name']);
            if ($record->study_guide) {
                unset($atlas['review']);
                return $this->success(array_merge($item, $atlas, [
                    'study_guide' => $record->study_guide,
                    'standard_location' => $record->standard_location,
                    'traditional_summary' => $record->traditional_summary,
                    'position' => $record->body_region,
                    'specificpoint' => PlainText::clean($record->specificpoint),
                    'fivepoint' => PlainText::clean($record->fivepoint),
                    'location_image' => $imageBase ? $this->locationImage($record, $imageBase) : null,
                    'locate' => $record->standard_location,
                    'indications' => $record->traditional_summary,
                    'meridian' => PlainText::clean($record->meridian),
                    'pulse' => PlainText::clean($record->pulse),
                ]));
            }
            return $this->success(array_merge($item, $atlas, [
                'alias' => PlainText::clean($record->alias),
                'adscription' => PlainText::clean($record->adscription),
                'indications' => PlainText::clean($record->indications),
                'locate' => PlainText::clean($record->locate),
                'location_image' => $imageBase ? $this->locationImage($record, $imageBase) : null,
                'acupoints' => PlainText::clean($record->acupoints),
                'acupuncture' => PlainText::clean($record->acupuncture),
                'precautions' => PlainText::clean($record->precautions),
                'points' => PlainText::clean($record->points),
                'notes' => PlainText::clean($record->notes),
                'meridian' => PlainText::clean($record->meridian),
                'pulse' => PlainText::clean($record->pulse),
                'fivepoint' => PlainText::clean($record->fivepoint),
                'specificpoint' => PlainText::clean($record->specificpoint),
                'position' => PlainText::clean($record->position),
                'five' => PlainText::clean($record->five),
                'abbreviation' => PlainText::clean($record->abbreviation),
            ]));
        } catch (Throwable $error) {
            return $this->databaseError($error);
        }
    }

    private function imageBaseUrl(): ?string
    {
        $base = rtrim(trim((string) config('database.acupoint_image_base_url')), '/');
        if (!filter_var($base, FILTER_VALIDATE_URL)) return null;
        $parts = parse_url($base);
        if (($parts['scheme'] ?? '') !== 'https' || empty($parts['host'])
            || isset($parts['user']) || isset($parts['pass']) || isset($parts['query']) || isset($parts['fragment'])) {
            return null;
        }
        return $base;
    }

    private function locationImage(Acupoint $record, string $base): ?string
    {
        foreach ([$record->locate, $record->pictures] as $html) {
            if (preg_match('~<img\b[^>]*?\ssrc\s*=\s*([\'\"])(/upload/material/image/\d{4}/\d{2}/\d{2}/\d+\.(?:jpe?g|png|webp))\1~i', (string) $html, $match)) {
                return $base . $match[2];
            }
        }
        return null;
    }

    private function listItem(Acupoint $record): array
    {
        $title = PlainText::clean($record->name) ?: '未命名穴位';
        [$name, $code] = $this->splitTitle($title);
        $summary = '';
        foreach ([$record->standard_location, $record->adscription, $record->locate, $record->indications] as $source) {
            $summary = PlainText::preview($source);
            if ($summary !== '') break;
        }
        $meridian = PlainText::clean($record->meridian);
        $pulse = PlainText::clean($record->pulse);
        return [
            'id' => (int) $record->acupoint_id,
            'title' => $title,
            'name' => $name,
            'code' => $record->point_code ?: $code,
            'pinyin' => PlainText::clean($record->pinyin),
            'channel' => $meridian ?: $pulse,
            'summary' => $summary,
        ];
    }

    private function splitTitle(string $title): array
    {
        if (preg_match('/^(.*?)[（(]\s*((?:EX-[A-Z]{1,3}|[A-Z]{1,4})\s*\d+[+⁺]?)\s*[）)]\s*$/iu', $title, $matches)) {
            $code = str_replace('⁺', '+', (string) preg_replace('/\s+/', '', $matches[2]));
            return [trim($matches[1]), strtoupper($code)];
        }
        return [$title, ''];
    }

    private function keywords($value): array
    {
        return array_values(array_filter(preg_split('/\s+/u', trim((string) $value)) ?: []));
    }

    private function validId($id): bool
    {
        return ctype_digit((string) $id) && strlen((string) $id) <= 10 && (float) $id <= 4294967295;
    }

    private function databaseError(Throwable $error)
    {
        report($error);
        $driverCode = $error instanceof QueryException ? (int) ($error->errorInfo[1] ?? 0) : 0;
        $messages = [
            1044 => '数据库账号无法访问穴位数据库，请检查数据库配置与账号权限',
            1045 => '数据库账号无法访问穴位数据库，请检查数据库配置与账号权限',
            1142 => '数据库账号无权读取穴位表，请为 t_acupoints 授予 SELECT 权限',
            1146 => '未找到穴位数据表，请检查 ACUPOINTS_TABLE 配置',
            1054 => '穴位数据表字段不匹配，请检查 t_acupoints 表结构',
        ];
        return $this->error($messages[$driverCode] ?? '穴位加载失败，请稍后重试', 500);
    }

    private function success($data) { return response()->json(['code' => 0, 'data' => $data]); }
    private function error(string $message, int $status) { return response()->json(['code' => -1, 'errorMsg' => $message], $status); }
}
