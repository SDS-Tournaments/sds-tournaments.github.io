-- Оставляем ограничения на использование модов и остальные правки регламента.
-- Колонку сохраняем для совместимости со старыми версиями сайта.
update public.app_settings
set next_mod_url = null,
    regulation_ru = case when regulation_ru like '%**10.6. Разрешённые моды.** Разрешён мод **NeXT**%' then
      replace(replace(regulation_ru,
        'Разрешён мод **NeXT** — официальный партнёр SDS (разработчик @Envy, сервер: https://discord.gg/WXjfkqbEEH). Его функции (телепорт, замена шин, диностенд)',
        'Функции разрешённых модов'),
        'кроме модов из п. 10.6.', 'кроме разрешённых модов (п. 10.6).')
      else regulation_ru end,
    regulation_en = case when regulation_en like '%**10.6. Allowed mods.** The **NeXT** mod is allowed%' then
      replace(replace(regulation_en,
        'The **NeXT** mod is allowed — an official SDS partner (developer @Envy, server: https://discord.gg/WXjfkqbEEH). Its features (teleport, tyre change, dyno)',
        'Features of approved mods'),
        'except the mods listed in 10.6.', 'except for approved mods (see 10.6).')
      else regulation_en end
where id = 1;
