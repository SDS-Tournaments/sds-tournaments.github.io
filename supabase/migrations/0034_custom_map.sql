-- Кастомная карта этапа (2026-11-18): трасса, которой нет в игре — ссылка на скачивание (Яндекс Диск) и название,
-- плюс общая ссылка на Discord-канал с модом NeXT (одна на весь сайт). Права не меняются: stages — staff, app_settings — admin.
alter table public.stages add column if not exists custom_map_name text;
alter table public.stages add column if not exists custom_map_url text;
alter table public.app_settings add column if not exists next_mod_url text;
