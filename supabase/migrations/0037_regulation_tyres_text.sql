-- Регламент 2.2 (текст пунктов 10.1–10.2): колёса R18 SEMI-SLICK и три весовых диапазона.
--
-- ПОЧЕМУ ОТДЕЛЬНАЯ МИГРАЦИЯ (прочитать перед копированием SQL в Supabase SQL Editor).
-- Миграция 0036 уже выполнена: regulation_version обновилась до 2.2, но ТЕКСТ пунктов
-- остался старым (R19). Причина: replace(текст, 'старый фрагмент', 'новый') ищет старый
-- фрагмент ЦЕЛИКОМ и, если не нашёл, МОЛЧА ничего не меняет. Многострочный литерал
-- при копировании из редактора Windows приходит с CRLF, а в базе лежит LF — совпадения нет.
-- Успех «без изменений» вёл в заблуждение: версия новая, текст старый.
--
-- Здесь сделано так, чтобы результат не зависел от переносов строк:
--   1) весь новый текст записан ОДНОЙ строкой через escape-строку Postgres — символ
--      перевода строки пишется явно, поэтому CRLF в скопированном SQL ничего не ломает;
--   2) старый кусок вырезается по маркерам **10.1. … **10.3. (а не по точному старому
--      тексту) — не важно, как сейчас выглядит раздел в базе;
--   3) CR вычищается из текста в базе (chr(13));
--   4) если маркеры не найдены — миграция БРОСАЕТ ОШИБКУ, а не «успех без изменений».
--
-- Повторный запуск безопасен: текст на месте → заменяется тем же самым.
--
-- Границы веса: ровно 1200 кг — 265/35, ровно 1450 кг — 285/35.
-- Передние колёса тоже R18 SEMI-SLICK (размер не ограничен).
-- Автомобили массой менее 1050 кг к этапу не допускаются.

do $do$
declare
  ru text;
  en text;
  ru_new text := E'**10.1. Вес.** Минимальный вес — 1050 кг. Автомобили массой менее 1050 кг к этапу не допускаются.\n\n**10.2. Колёса и шины.** Все колёса — R18 SEMI-SLICK. Размер задних колёс зависит от веса автомобиля:\n\n| Вес автомобиля | Задние колёса | Передние колёса |\n|---|---|---|\n| 1050–1199 кг | 245/35 R18 SEMI-SLICK | R18 SEMI-SLICK, размер не ограничен |\n| 1200–1449 кг | 265/35 R18 SEMI-SLICK | R18 SEMI-SLICK, размер не ограничен |\n| 1450 кг и выше | 285/35 R18 SEMI-SLICK | R18 SEMI-SLICK, размер не ограничен |\n\n';
  en_new text := E'**10.1. Weight.** Minimum weight — 1050 kg. Cars weighing less than 1050 kg are not allowed to enter a round.\n\n**10.2. Wheels and tyres.** All wheels must be R18 SEMI-SLICK. The rear tyre size depends on the weight of the car:\n\n| Car weight | Rear wheels | Front wheels |\n|---|---|---|\n| 1050–1199 kg | 245/35 R18 SEMI-SLICK | R18 SEMI-SLICK, size unrestricted |\n| 1200–1449 kg | 265/35 R18 SEMI-SLICK | R18 SEMI-SLICK, size unrestricted |\n| 1450 kg and above | 285/35 R18 SEMI-SLICK | R18 SEMI-SLICK, size unrestricted |\n\n';
  p1 int;
  p3 int;
begin
  select replace(regulation_ru, chr(13), ''), replace(regulation_en, chr(13), '')
    into ru, en
    from public.app_settings
   where id = 1;

  if ru is null or en is null then
    raise exception 'Миграция 0037: строка app_settings id=1 не найдена';
  end if;

  p1 := position('**10.1.' in ru);
  p3 := position('**10.3.' in ru);
  if p1 = 0 or p3 = 0 or p3 <= p1 then
    raise exception 'Миграция 0037: в regulation_ru не найдены маркеры **10.1./**10.3. — текст НЕ изменён';
  end if;
  ru := overlay(ru placing ru_new from p1 for (p3 - p1));

  p1 := position('**10.1.' in en);
  p3 := position('**10.3.' in en);
  if p1 = 0 or p3 = 0 or p3 <= p1 then
    raise exception 'Миграция 0037: в regulation_en не найдены маркеры **10.1./**10.3. — текст НЕ изменён';
  end if;
  en := overlay(en placing en_new from p1 for (p3 - p1));

  update public.app_settings
     set regulation_version = '2.2',
         regulation_ru = ru,
         regulation_en = en
   where id = 1;
end
$do$;

-- Проверка (должна вернуть одну строку):
--   regulation_version | ru_r18 | ru_r19_left | ru_ranges_ok | en_r18 | en_r19_left | en_ranges_ok
--   2.2                | t      | f           | t             | t      | f           | t
select
  regulation_version,
  (regulation_ru like '%R18 SEMI-SLICK%') as ru_r18,
  (regulation_ru like '%R19%') as ru_r19_left,
  (regulation_ru like '%1050–1199 кг%' and regulation_ru like '%1200–1449 кг%') as ru_ranges_ok,
  (regulation_en like '%R18 SEMI-SLICK%') as en_r18,
  (regulation_en like '%R19%') as en_r19_left,
  (regulation_en like '%1050–1199 kg%' and regulation_en like '%1200–1449 kg%') as en_ranges_ok
from public.app_settings
where id = 1;
