# База данных (Supabase Postgres)

Полная история — `supabase/migrations/`. `docs/staging-setup.sql` — сборная схема для создания тестовой базы
(создана до 0017; новые миграции на staging накатывать отдельно).

## Перечисления (enum)
| Тип | Значения |
|---|---|
| `app_role` | admin, staff, pilot |
| `season_status` | draft, active, finished (активный сезон один — индекс `one_active_season`) |
| `stage_status` | draft, registration, qualifying, **qual_done** (0016), battles, finished |
| `reg_status` | registered, withdrawn, dq, no_show (неявка: группа и место сохраняются, в очередь не попадает, 0032) |
| `member_status` | pending, approved |
| `battle_round` | r32, r16, qf, sf, third, final |
| `battle_status` | pending, running, done |
| `battle_result` | normal, tech_loss, bye, qual_tiebreak, **contact** (0015) |
| `judge_slot` | angle, style, line |
| `vote_kind` | leader, chaser, omt |
| `sanction_type` | warning, dq, ban |
| `sponsor_tier` | general, partner |
| `protest_status` | pending, rejected, reversed, rerun |

## Таблицы
| Таблица | Ключевые поля | Чтение / запись |
|---|---|---|
| `profiles` | id(=auth.uid), steam_id (17 цифр; тестовые `test-N`), nickname, avatar_url, role, start_number (unique 1–999), livery_url, car, engine, gearbox, power_hp, bio_ru/en, legacy jsonb, custom_nickname / custom_avatar (0023) | все / сам (триггер ограничивает поля) или admin |
| `predictions` (0022) | stage_id, battle_id (pick leader/chaser), voter (случайный id браузера), уникально на дуэль; profile_id+attempt — старые голоса за заезды квалы (с 0027 не принимаются) | все / все (insert только с battle_id — 0027; триггер закрывает после решения), штаб — delete |
| `pilot_contacts` (0019) | profile_id, discord (2–64), updated_at | **сам и штаб** / сам или admin. Ник Discord — приватный, поэтому не в profiles |
| `seasons` | number, title, status, qual_points, battle_points (jsonb, RDS 2024), team_counted=3, champion_pilot_id/team_id | все (кроме draft) / admin |
| `stages` | season_id, ord, **track_map_url**, **zones** [{name, line, angle, style}] (0021), title_ru/en, description_ru/en, track, **starts_at** (день 1, квала), **battles_at** (день 2, Top 32), status, weights {angle,style,line} (сумма 100), judges, bracket_size (auto/32/16/8), warmup (0023), **group_meta** [{buffer, name}] по номеру группы (0025), **reg_closed** — регистрация закрыта, статус тот же (0028), **off_air** — не в эфире, без LIVE (0031), **checkin_closed**, **checkin_notified_at** — подтверждение участия (0032), **custom_map_name** / **custom_map_url** — кастомная карта этапа, legacy-ссылка на скачивание (0034); **custom_map_yandex_url** / **custom_map_google_url** — ссылки на Яндекс.Диск и Google Drive (0038); **track_video_url** — видео примерного проезда (MP4, 0035), sponsor_id, twitch_channel | все (0006) / staff |
| `stage_checkins` | (stage_id, profile_id), created_at — нажал «Я буду»; **не в Realtime** | свои и staff / пилот сам: записан и окно открыто (штаб открыл подтверждение для выбранного дня, этот день ещё не начался), staff — всегда |
| `registrations` | (stage_id, profile_id), team_id (снимок), group_no, queue_order (double precision с 0032: возврат опоздавшего — одна строка с дробным местом), status | все / пилот сам (insert и повторная запись — пока этап в «Регистрации» и не `reg_closed`; отмена — пока в «Регистрации») или staff |
| `qual_runs` | stage_id, profile_id, attempt 0–2 (0 — прогрев), angle/style/line (шаг 0.5), spin, **fail** (spin/crash/straight/offtrack, 0014), total (generated: spin → 0) | все / staff |
| `battles` | stage_id, round, slot, leader_id, chaser_id, winner_id, omt_count 0–2, status, result, decided_at | все / staff |
| `battle_votes` | (battle_id, try 0–2, judge), vote | все / staff |
| `stage_results` | stage_id, profile_id, team_id, qual_place, battle_place, stage_place, qual_points, battle_points, total | все / staff |
| `achievements` | (profile_id, code, stage_id) | все / staff |
| `teams` | name (2–40, unique), logo_url, captain_id | все / создатель-капитан, admin; удалить — admin или капитан, пока нет результатов этапов (0029) |
| `team_members` | (season_id, profile_id), team_id, status, **invited** (0013) | все / заявка, приглашение, принятие (0013), admin |
| `sanctions` | profile_id, stage_id, type, reason | staff / staff (insert), admin (delete) |
| `sponsors` | name, logo_url, url, tier, active, starts_at, ends_at, on_overlay, sort | активные — все / admin |
| `protests` (0003) | battle_id, stage_id, profile_id, video_url, reason, status, admin_comment, resolved_*, notified_at (0008) | сам и штаб / пилот (insert), admin |
| `overlay_state` | id=1, state jsonb (см. [overlay.md](overlay.md)) | все / staff |
| `app_settings` | id=1, twitch_channel, regulation_ru/en, regulation_version, **discord_invite** (0017), устаревшее поле ссылки на мод (не используется) | все / admin |
| `private_settings` | id=1, discord_webhook_url (RU), **discord_webhook_en** (0018), **discord_webhook_test**, **discord_test_mode** (0026) | admin / admin |

## Функции и триггеры
- `my_role()`, `is_admin()`, `is_staff()` — security definer (без рекурсии RLS). staff = admin или staff.
- `guard_profile` (последняя версия 0011): не-admin меняет только номер, ливрею, «о себе», машину; номер — пока не записан
  ни на один этап активного сезона (включая снятые заявки). Сервер (`current_user` не authenticated/anon) — без ограничений.
- `prepare_registration` (последняя версия **0019**, `before insert or update`): подставляет команду из подтверждённого состава сезона;
  для пилота проверяет: аккаунт Steam (`steam_id ~ '^[0-9]{17}$'`), стартовый номер, ник Discord в `pilot_contacts`, нет бана.
  На update срабатывает только при переходе в `registered` (повторная запись после отмены). Штаб и сервер (`auth.role()` не authenticated/anon) — без проверок.
- `guard_protest` (0003): подаёт только проигравший, ≤ 5 мин после `decided_at`, этап в `battles`, ≤ 2 за этап.
- `captain_joins` (0005/0013): капитан сразу в составе; кто создал строку — определяет `invited`. Триггер назван `a_…`, чтобы идти раньше проверки размера.
- `guard_member_update` (0013): не-admin при принятии меняет только статус.
- Команда ≤ 8 подтверждённых пилотов за сезон; пилот — в одной команде за сезон.

## Хранилище (Storage, публичное чтение)
| Бакет | Лимит | Запись |
|---|---|---|
| `liveries` | 1 МБ, jpeg/png/webp | пилот — только в папку `<uid>/`, admin |
| `team-logos` | 512 КБ | капитан своей команды (политика исправлена в 0012), admin |
| `sponsors` | 512 КБ, + svg | admin |
| `tracks` (0021, 0035) | 50 МБ, jpeg/png/webp + video/mp4 | штаб; путь `<stage_id>/map.webp`, `<stage_id>/drive.mp4` |

## Realtime
Публикация `supabase_realtime`: stages, registrations, qual_runs, battles, battle_votes, overlay_state, protests.

## Миграции
| № | Что |
|---|---|
| 0001 | Начальная схема: типы, таблицы, RLS, хранилище, Realtime, генеральный спонсор CarX |
| 0002 | Машина пилота (car, engine, gearbox, power_hp) |
| 0003 | Протесты + `battles.decided_at` + `guard_protest` |
| 0004 | `prepare_registration` (команда, номер, бан) |
| 0005 | Команды: капитан сразу в составе |
| 0006 | Черновики этапов видны всем (дорога сезона) |
| 0007 | Регламент SDS v2.0 RU+EN в `app_settings` |
| 0008 | `protests.notified_at` (не слать в Discord дважды) |
| 0009 | Номер раз за сезон (заменено 0011) |
| 0010 | `profiles.legacy` — статистика до сайта (вносит admin) |
| 0011 | Номер меняется свободно до первой записи на этап сезона |
| 0012 | Политика логотипа команды (капитан снова может загружать) |
| 0013 | Принятие в команду без организатора (`invited`) |
| 0014 | `qual_runs.fail` — причина нулевой попытки |
| 0015 | `battle_result` 'contact' (ачивка «Божественное касание») |
| 0016 | Двухдневные этапы: `qual_done`, `stages.battles_at` |
| 0017 | `app_settings.discord_invite` |
| 0018 | `private_settings.discord_webhook_en` |
| 0019 | `pilot_contacts` + новая `prepare_registration` (Steam + Discord, и на update) |
| 0020 | Регламент 2.1: мод NeXT (партнёр) разрешён — п. 10.5–10.6, RU+EN (`replace` по тексту) |
| 0022 | Прогнозы зрителей: `predictions` (анонимно, voter = id браузера), `guard_prediction` (открыто, пока нет оценки/победителя), `prediction_counts(stage)`, Realtime |
| 0023 | `stages.warmup` (прогрев вкл/выкл), `profiles.custom_nickname` / `custom_avatar` (steam-auth не перезаписывает), бакет `avatars` (пишет admin) |
| 0025 | `stages.group_meta` — буфер-группы и их названия |
| 0026 | `private_settings.discord_webhook_test`, `discord_test_mode` — тестовый канал Discord |
| 0027 | `predictions` убраны из Realtime (комментатор и плашка опрашивают итоги), голос — только за дуэль (`vote`: `battle_id is not null`) |
| 0028 | `stages.reg_closed`; политики `pilot registers` / `pilot withdraws`: при закрытой — записаться и записаться снова нельзя, сняться можно |
| 0029 | `teams`: капитан удаляет свою команду, пока у неё нет результатов этапов и титула чемпиона (политика `captain deletes`; состав — каскадом) |
| 0030 | `app_settings.emergency` — аварийный сайт (зрителям только трансляция и группы) |
| 0031 | `stages.off_air` — этап идёт, но трансляции нет (на сайте без LIVE) |
| 0032 | Статус `no_show`, `queue_order` → double precision (правила pilot registers/withdraws пересозданы), `stage_checkins`, `stages.checkin_closed/checkin_notified_at`, `private_settings.cron_secret`, расширения pg_cron и pg_net, `send_checkin_open()` и задача `sds-checkin-open` (раз в 5 мин) |
| 0033 | `battles.deferred_at` — пара отложена в конец раунда |
| 0034 | Кастомная карта этапа: `stages.custom_map_name` / `custom_map_url`, `app_settings.next_mod_url` (канал Discord с модом NeXT) |
| 0035 | Видео проезда: `stages.track_video_url`; бакет `tracks` — лимит 50 МБ и MIME `video/mp4` |
| 0036 | Регламент 2.2: `regulation_version` → 2.2. **Текст пунктов 10.1–10.2 не поменялся** — `replace()` со многострочным литералом не совпал и молча ничего не сделал (см. 0037) |
| 0037 | Регламент 2.2 (текст): пункты 10.1–10.2 — R18 SEMI-SLICK, весовые диапазоны 245/35 / 265/35 / 285/35, авто легче 1050 кг не допускаются, RU+EN. Вырезка по маркерам `**10.1.`…`**10.3.` (не зависит от старого текста и переносов строк), при ошибке — исключение |
| 0038 | `stages.custom_map_yandex_url` / `custom_map_google_url` — источники скачивания кастомной карты; `custom_map_url` оставлено для legacy-ссылок |
| 0039 | Второй день квалификации и отдельные группы/подтверждение, выбор дня и лимит мест, переход между днями и запуск парных |
| 0040 | Пункт 2.1 регламента на RU/EN: две зачётные попытки, прогрев по решению организаторов, формат объявляется на брифинге |
| 0041 | Логотип CarX Technologies и карточка Active со ссылкой на Discord |
| 0042 | Ручное открытие подтверждения каждого дня, проверка выбранного дня при записи, отключение почасового анонса |
| 0046 | Убирает из регламента RU/EN партнёрскую вставку в 10.6 и уточняет отсылку в 10.5. Очищает устаревшую ссылку без удаления колонки. До применения миграции обе страницы используют `data/regulation.ts`. |
| 0024 | Общий пульт судей: `judge_marks` (черновые баллы/голоса, PK stage+target+crit; target `q:<pilot>:<attempt>` / `b:<battle>:<try>`), `judge_live` (общий выбор пилота), только штаб, Realtime |
| 0021 | Трасса этапа: `stages.track_map_url`, `stages.zones` (jsonb), бакет `tracks` (пишет штаб) |

Статус: 0001–0036 на проде выполнены (0023–0024 — 2026-10-28, 0025–0026 — 2026-10-30/31, 0027–0028 — 2026-11-01, 0029 — 2026-11-02, 0030 — 2026-11-06, 0031 — 2026-11-08, 0032–0033 — 2026-11-09, 0034–0036 — 2026-11-27, проверено запросом). **0037 — файл готов, применяется владельцем** (сначала staging, потом прод): без неё на странице регламента остаётся старый текст про R19 при версии 2.2. **0038 — файл готов, применяется владельцем** (сначала staging, потом прод): до её применения новые поля источников скачивания недоступны.

**Осторожно с `replace()` по многострочному тексту:** если старый фрагмент не совпал (например, из-за CRLF в скопированном SQL), `replace` молча ничего не меняет — версия обновится, текст останется старым. Для регламента вырезайте нужный пункт по маркерам (`**10.1.`…`**10.3.`) и проверяйте результат запросом.
На **staging** 0017–0019 — не подтверждено, проверить перед прогоном.

### Двухдневная квалификация (0039)

- `stages.starts_at` — первый день, `qual_day2_at` — второй день, `battles_at` — парные. Пустое `qual_day2_at` означает обычный этап с одним днём квалификации. `qualifying_day` задаёт текущую очередь, `qual_day1_done` отмечает перерыв, `group_meta_day2` хранит настройки групп второго дня.
- `registrations.qual_day` — единственный выбранный день. У существующих регистраций он пуст до выбора или распределения штабом. Смена дня очищает группу, место в очереди и подтверждение. Лимит на день — целая часть от половины всех неснятых записей плюс пять. Неявка в первый день не уменьшает лимит второго. Запись выбора сериализуется блокировкой строки этапа. Снятие пилота пересчитывает число свободных мест без отмены уже сделанных выборов.
- Первый и второй день подтверждаются через `stage_checkins`; время и доступ определяются по выбранному дню. Штаб управляет флагами `checkin_open` и `checkin_open_day2`. Пилот подтверждает и отменяет через `set_qualification_checkin`. Задача cron с 0042 только чистит журнал.
- Оценки по-прежнему хранятся на уровне этапа. Новая попытка доступна пилоту активного дня. `start_split_battles` строит сетку и переключает статус в одной транзакции после завершения обоих дней.
- 0043 обновляет `guard_qualification_day`. Штаб назначает пилоту текущий или следующий день до завершения сессии, в том числе при закрытом подтверждении. Организатор (admin) может превысить лимит. При самостоятельном выборе обычным пилотом прежние ограничения остаются.
