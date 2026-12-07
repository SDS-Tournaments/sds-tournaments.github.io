-- Уточнение пункта 2.1 в обеих версиях регламента. Зачётные попытки и выбор прогрева в админке уже поддерживаются.
do $migration$
declare
  ru text;
  en text;
  revision record;
  document text;
  section_text text;
  section_start integer;
  section_length integer;
begin
  select regulation_ru, regulation_en into ru, en
  from public.app_settings where id = 1 for update;

  for revision in
    select * from (values
      (
        'ru',
        E'Каждый пилот получает 3 заезда:\n\n- **1-й заезд** — прогревочный. В зачёт не идёт, нужен для разогрева и проверки связи.\n- **2-й и 3-й заезды** — результативные. Засчитывается лучший результат.',
        E'Каждый пилот выполняет **две зачётные попытки**. Засчитывается лучший результат.\n\nНа некоторых этапах прогревочный проезд может отсутствовать. Если он предусмотрен, пилот выполняет его перед зачётными попытками для разогрева и проверки связи. Прогрев не учитывается в результате.\n\n**Формат заездов** организаторы уточняют на брифинге перед стартом квалификации.'
      ),
      (
        'en',
        E'Each driver gets 3 runs:\n\n- **Run 1** — warm-up. Not scored; used to warm up and check the connection.\n- **Runs 2 and 3** — scored. The best result counts.',
        E'Each driver makes **two scored attempts**. The best result counts.\n\nSome rounds may skip the warm-up run. When scheduled, it takes place before the scored attempts and gives drivers time to warm up and check their connection. The warm-up is unscored.\n\n**The organizers confirm the run format** at the briefing before qualifying starts.'
      )
    ) as revisions(locale, previous_copy, updated_copy)
  loop
    document := case when revision.locale = 'ru' then ru else en end;
    document := replace(document, E'\r\n', E'\n');
    section_start := strpos(document, E'\n### 2.1. ');
    section_length := strpos(substr(document, section_start + 1), E'\n### 2.2. ');
    if section_start is null or section_start = 0 or section_length = 0 then
      raise exception 'Миграция 0040: в regulation_% не найдены разделы 2.1 и 2.2', revision.locale;
    end if;

    section_text := substr(document, section_start, section_length);
    if strpos(section_text, revision.previous_copy) > 0 then
      section_text := replace(section_text, revision.previous_copy, revision.updated_copy);
    elsif strpos(section_text, revision.updated_copy) = 0 then
      raise exception 'Миграция 0040: текст о прогреве в regulation_% изменён вручную', revision.locale;
    end if;

    document := overlay(document placing section_text from section_start for section_length);
    if revision.locale = 'ru' then
      ru := document;
    else
      en := document;
    end if;
  end loop;

  update public.app_settings set regulation_ru = ru, regulation_en = en
  where id = 1;
end
$migration$;
