<?php

namespace App\Services;

use Illuminate\Support\Facades\DB;

class ReaderProfile
{
    public function forOwner(string $owner): array
    {
        return $this->display(DB::table('t_reader_profiles')->where('owner_id', $owner)->first());
    }

    public function display($profile): array
    {
        return [
            'nickname' => $profile->nickname ?? '',
            'avatarUrl' => empty($profile->avatar_key) ? '' : app(PersonalImages::class)->publicUrl($profile->avatar_key),
        ];
    }
}
