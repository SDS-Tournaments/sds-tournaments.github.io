-- Альтернативные источники скачивания кастомной карты (2026-11-28).
-- Старое custom_map_url сохраняется для обратной совместимости с существующими этапами.
alter table public.stages
  add column if not exists custom_map_yandex_url text,
  add column if not exists custom_map_google_url text;
