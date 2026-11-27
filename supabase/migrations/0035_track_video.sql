-- Видео примерного проезда для каждого этапа.
alter table public.stages add column if not exists track_video_url text;

-- Видео хранится рядом с картами в публичном бакете tracks; запись по-прежнему только для штаба.
update storage.buckets
set file_size_limit = 52428800,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'video/mp4']
where id = 'tracks';
