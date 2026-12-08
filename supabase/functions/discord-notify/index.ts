// Оповещения в Discord: регистрация открыта, этап начался, какая группа едет / готовится, итоги этапа (+ лидер сезона), новый протест, тест из админки.
// Два канала: RU и EN (зарубежные пилоты) — каждое объявление уходит в оба на своём языке; протесты — только в RU (штабу).
// Тестовый канал: test: true в запросе (штаб, «Прогнать все сообщения») или включённый тестовый режим — всё уходит только туда,
// оба языка подряд, с пометкой «🧪 ТЕСТ»; протест в тесте не помечается отправленным и может быть любой давности.
// Вебхуки — в private_settings (видны только admin). Вызывать может: штаб — любые события, пилот — только свой свежий протест,
// таймер базы (send_checkin_open, заголовок x-cron-secret) — только «подтвердите участие». Деплой с --no-verify-jwt: токен проверяется здесь.
import { createClient } from 'npm:@supabase/supabase-js@2';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const SITE = (Deno.env.get('SITE_URLS') ?? '').split(',')[0].trim();
const TIFFANY = 0x0abab5;
const RED = 0xff5c5c;
const AMBER = 0xf5b942;

type Lang = 'ru' | 'en';
type Embed = Record<string, unknown>;

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info' };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
/** канал Twitch: в настройках могут вписать и имя, и ссылку twitch.tv/имя */
const twitchName = (v: string | null | undefined) => v?.trim().replace(/^.*twitch\.tv\//i, '').split(/[/?#]/)[0] || null;
const date = (iso: string | null, l: Lang) =>
  iso
    ? new Date(iso).toLocaleString(l === 'en' ? 'en-GB' : 'ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: l === 'en' ? 'short' : '2-digit', hour: '2-digit', minute: '2-digit' }) +
      (l === 'en' ? ' MSK (UTC+3)' : ' МСК')
    : l === 'en' ? 'date TBA' : 'дата уточняется';

const T = {
  ru: {
    testTitle: '✅ Вебхук работает',
    testText: 'Тестовое сообщение из «Админка → Discord». Сюда будут приходить: открытие регистрации, старт этапа, итоги и новые протесты.',
    regTitle: '📝 Открыта регистрация',
    scheduleTitle: '📅 Расписание этапа обновлено',
    splitScheduleTitle: '📅 Квалификация в два дня',
    splitFormat: 'У каждого пилота один день квалификации. Результаты обоих дней идут в общий зачёт, по которому строится сетка Top 32.',
    splitCapacity: 'Лимит на каждый день — половина всех записавшихся с округлением вниз плюс 5 запасных мест.',
    day1: 'День 1 · Квалификация',
    day2: 'День 2 · Парные заезды Top 32',
    regWhere: 'Регистрация — в личном кабинете на сайте',
    chooseDay: 'Уже записались на этап? Выберите день квалификации на главной или в личном кабинете.',
    signUpAndChoose: 'Запишитесь на этап в личном кабинете и выберите день квалификации.',
    quals: 'Квалификация',
    day: 'День',
    pairs: 'Парные заезды Top 32',
    liveTitle: '🔴 LIVE — этап начался',
    liveText: 'Квалификация уже идёт!',
    table: 'Онлайн-таблица',
    battlesTitle: '🔴 LIVE — парные заезды',
    battlesText: 'Top 32 стартует — дуэли до финала!',
    bracket: 'Сетка',
    resTitle: '🏁 Итоги этапа',
    leader: 'Лидер сезона',
    group: 'Группа',
    buffer: 'Буфер',
    onTrack: 'на трассе',
    now: '🟢 Едет',
    next: '⏳ Готовится',
    last: 'Это последняя группа квалификации.',
    checkinTitle: '✋ Подтвердите участие',
    checkinText: 'Нажмите «Я буду» на сайте. Подтвердившие едут в первых группах, остальные — после них.',
    start: 'Старт квалификации',
    readyTitle: '📋 Группы квалификации готовы',
    readyText: 'Группы перестроены: проверьте свою на странице этапа.',
  },
  en: {
    testTitle: '✅ Webhook works',
    testText: 'Test message from the SDS admin panel. This channel will get: registration opening, round start, results.',
    regTitle: '📝 Registration is open',
    scheduleTitle: '📅 Round schedule updated',
    splitScheduleTitle: '📅 Two-day qualifying',
    splitFormat: 'Each driver qualifies on one day. Results from both days go into a single leaderboard that seeds the Top 32 bracket.',
    splitCapacity: 'Each day has room for half of all entrants, rounded down, plus 5 buffer spots.',
    day1: 'Day 1 · Qualifying',
    day2: 'Day 2 · Top 32 battles',
    regWhere: 'Sign up in your account on the website',
    chooseDay: 'Already signed up? Choose your qualifying day on the homepage or in your account.',
    signUpAndChoose: 'Sign up for the round in your account and choose your qualifying day.',
    quals: 'Qualifying',
    day: 'Day',
    pairs: 'Top 32 battles',
    liveTitle: '🔴 LIVE — the round has started',
    liveText: 'Qualifying is underway!',
    table: 'Live standings',
    battlesTitle: '🔴 LIVE — battles',
    battlesText: 'Top 32 is on — battles all the way to the final!',
    bracket: 'Bracket',
    resTitle: '🏁 Round results',
    leader: 'Season leader',
    group: 'Group',
    buffer: 'Buffer',
    onTrack: 'on track',
    now: '🟢 Now driving',
    next: '⏳ Get ready',
    last: 'This is the last qualifying group.',
    checkinTitle: '✋ Confirm your participation',
    checkinText: 'Press "I\'ll be there" on the website. Confirmed drivers go in the first groups, the rest after them.',
    start: 'Qualifying starts',
    readyTitle: '📋 Qualifying groups are ready',
    readyText: 'The groups have been rebuilt: check yours on the round page.',
  },
};

async function stageInfo(id: number) {
  const { data } = await db
    .from('stages')
    .select('id, ord, title_ru, title_en, track, starts_at, qual_day2_at, qualifying_day, qual_day1_done, battles_at, twitch_channel, group_meta, group_meta_day2, season:seasons(id, title, team_counted)')
    .eq('id', id)
    .single();
  return data as unknown as {
    id: number; ord: number; title_ru: string; title_en: string | null; track: string | null;
    starts_at: string | null; qual_day2_at: string | null; qualifying_day: number; qual_day1_done: boolean;
    battles_at: string | null; twitch_channel: string | null;
    group_meta: GroupMeta[] | null; group_meta_day2: GroupMeta[] | null; season: { id: number; title: string };
  };
}

type GroupMeta = { buffer?: boolean; name?: string | null };
/** как groupLabel на сайте (src/app/groups.ts): буфер — своё название, обычные — по порядку без буферов */
function groupLabel(no: number, meta: GroupMeta[] | null, l: Lang) {
  const m = meta ?? [];
  if (m[no - 1]?.buffer) return m[no - 1].name?.trim() || T[l].buffer;
  return `${T[l].group} ${no - m.slice(0, no - 1).filter((x) => x?.buffer).length}`;
}

async function send(hook: string, embed: Embed, mentionEveryone = true) {
  const res = await fetch(hook, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'Sad Drift Series',
      content: mentionEveryone ? '@everyone' : undefined,
      allowed_mentions: { parse: mentionEveryone ? ['everyone'] : [] },
      avatar_url: SITE ? `${SITE}/icon.png` : undefined,
      embeds: [{ ...embed, thumbnail: SITE ? { url: `${SITE}/icon.png` } : undefined, footer: { text: 'Sad Drift Series · CarX Drift Racing Online 2' }, timestamp: new Date().toISOString() }],
    }),
  });
  return res.ok ? null : `Discord ответил ${res.status}`;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });

  const body = await req.json();
  const { type, id, lang, day } = body;
  const { data: settings } = await db.from('private_settings').select('discord_webhook_url, discord_webhook_en, discord_webhook_test, discord_test_mode, cron_secret').eq('id', 1).single();
  const cron = type === 'checkin_open' && !!settings?.cron_secret && req.headers.get('x-cron-secret') === settings.cron_secret;

  let uid: string | undefined;
  let staff = cron;
  let admin = false;
  if (!cron) {
    const token = req.headers.get('Authorization')?.replace('Bearer ', '') ?? '';
    const { data: who } = await db.auth.getUser(token);
    uid = who.user?.id;
    if (!uid) return json({ error: 'Нужен вход' }, 401);
    const { data: me } = await db.from('profiles').select('role').eq('id', uid).single();
    admin = me?.role === 'admin';
    staff = admin || me?.role === 'staff';
  }

  if (type === 'custom') {
    if (!admin) return json({ error: 'Анонсы может отправлять только организатор' }, 403);
    if (lang !== 'ru' && lang !== 'en') return json({ error: 'Выберите русский или английский канал' }, 400);
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const description = typeof body.message === 'string' ? body.message.trim() : '';
    if (!description || description.length > 2000 || title.length > 120) {
      return json({ error: 'Введите текст до 2000 символов и заголовок до 120 символов' }, 400);
    }

    const channel = body.test === true || settings?.discord_test_mode ? 'test' : lang;
    const hook = channel === 'test' ? settings?.discord_webhook_test :
      channel === 'ru' ? settings?.discord_webhook_url : settings?.discord_webhook_en;
    if (!hook) return json({ error: 'Сохраните вебхук выбранного канала в админке Discord' }, 400);
    const heading = title || (lang === 'ru' ? 'Объявление' : 'Announcement');
    try {
      const error = await send(hook, {
        title: channel === 'test' ? `🧪 ТЕСТ · ${lang.toUpperCase()} · ${heading}` : heading,
        description,
        color: TIFFANY,
      }, false);
      return error ? json({ error }, 502) : json({ sent: true, channel });
    } catch {
      return json({ error: 'Не удалось подтвердить отправку. Проверьте канал Discord перед повтором.' }, 502);
    }
  }

  const testRun = (staff && body.test === true) || lang === 'test' || !!settings?.discord_test_mode;
  if (testRun && !staff && type !== 'protest') return json({ error: 'Только для штаба' }, 403);
  const hooks: Partial<Record<Lang, string>> = {};
  if (testRun) {
    // тест: оба языка — в один тестовый канал; нет тестового вебхука — никуда (настоящие каналы не трогаем)
    if (!settings?.discord_webhook_test) return json({ skipped: 'тестовый вебхук не настроен' });
    hooks.ru = hooks.en = settings.discord_webhook_test;
  } else {
    if (settings?.discord_webhook_url) hooks.ru = settings.discord_webhook_url;
    if (settings?.discord_webhook_en) hooks.en = settings.discord_webhook_en;
  }

  /** готовое сообщение на нужном языке; null — в этот канал не шлём */
  let build: (l: Lang) => Embed | null;

  if (type === 'test') {
    if (!staff) return json({ error: 'Только для штаба' }, 403);
    const only: Lang = lang === 'en' ? 'en' : 'ru'; // lang 'test' — тестовый канал, сообщение по-русски
    build = (l) => (l === only ? { title: T[l].testTitle, description: T[l].testText, color: TIFFANY, url: SITE || undefined } : null);
  } else if (type === 'protest') {
    const { data: p } = await db
      .from('protests')
      .select('id, profile_id, created_at, notified_at, reason, video_url, battle:battles(round), pilot:profiles!protests_profile_id_fkey(nickname, start_number), stage:stages(title_ru)')
      .eq('id', id)
      .single();
    const pr = p as unknown as { profile_id: string; created_at: string; notified_at: string | null; reason: string; video_url: string; battle: { round: string } | null; pilot: { nickname: string; start_number: number | null } | null; stage: { title_ru: string } | null };
    if (!pr || (!staff && pr.profile_id !== uid)) return json({ error: 'Нет доступа' }, 403);
    if (!testRun) {
      if (pr.notified_at) return json({ skipped: 'уже отправлено' });
      if (Date.now() - Date.parse(pr.created_at) > 10 * 60_000) return json({ skipped: 'протест старше 10 минут' });
    }
    if (!hooks.ru) return json({ skipped: 'вебхук не настроен' });
    if (!testRun) await db.from('protests').update({ notified_at: new Date().toISOString() }).eq('id', id);
    // протест — дело штаба, только в русский канал
    build = (l) =>
      l === 'ru'
        ? {
            title: '⚠ Новый протест',
            description: `**#${pr.pilot?.start_number ?? '—'} ${pr.pilot?.nickname}** оспаривает поражение (${pr.battle?.round ?? ''}) — ${pr.stage?.title_ru ?? ''}\n\n> ${pr.reason.slice(0, 300)}`,
            color: AMBER,
            fields: [{ name: 'Видео', value: pr.video_url }],
            url: SITE ? `${SITE}/admin/protests` : undefined,
          }
        : null;
  } else {
    if (!staff) return json({ error: 'Только для штаба' }, 403);
    const s = await stageInfo(id);
    if (!s) return json({ error: 'Этап не найден' }, 404);
    const link = SITE ? `${SITE}/stages/${s.id}` : undefined;
    const name = (l: Lang) => `${s.season.title} · ${(l === 'en' && s.title_en) || s.title_ru}${s.track ? ` · ${s.track}` : ''}`;
    const activeDay = s.qualifying_day === 2 ? 2 : 1;
    const qualDay = s.qual_day2_at ? (type === 'checkin_open' || type === 'groups_ready' ? (day === 2 ? 2 : 1) : activeDay) : 1;
    const dayAt = qualDay === 2 ? s.qual_day2_at : s.starts_at;
    const qualLabel = (l: Lang, dayNo: number) => `${T[l].quals} · ${T[l].day} ${dayNo}`;
    const qualLine = (l: Lang) => s.qual_day2_at ? `\n${qualLabel(l, qualDay)}: ${date(dayAt, l)}` : '';

    if (type === 'registration' || type === 'schedule') {
      build = (l) => ({
        title: type === 'schedule' ? (s.qual_day2_at ? T[l].splitScheduleTitle : T[l].scheduleTitle) : T[l].regTitle,
        description: [
          `**${name(l)}**`,
          `${s.qual_day2_at ? qualLabel(l, 1) : T[l].day1}: ${date(s.starts_at, l)}`,
          ...(s.qual_day2_at ? [`${qualLabel(l, 2)}: ${date(s.qual_day2_at, l)}`] : []),
          ...(s.battles_at ? [`${s.qual_day2_at ? T[l].pairs : T[l].day2}: ${date(s.battles_at, l)}`] : []),
          '',
          ...(s.qual_day2_at ? [T[l].splitFormat, T[l].splitCapacity, ''] : []),
          s.qual_day2_at ? (type === 'registration' ? T[l].signUpAndChoose : T[l].chooseDay) : T[l].regWhere,
          ...(SITE ? [`${SITE}/me`] : []),
        ].join('\n'),
        color: TIFFANY,
        url: link,
      });
    } else if (type === 'stage_start' || type === 'battles_start') {
      const tw = twitchName(s.twitch_channel ?? (await db.from('app_settings').select('twitch_channel').eq('id', 1).single()).data?.twitch_channel);
      const qual = type === 'stage_start';
      build = (l) => ({
        title: qual ? (s.qual_day2_at ? `🔴 LIVE — ${qualLabel(l, qualDay)}` : T[l].liveTitle) : T[l].battlesTitle,
        description: `**${name(l)}**${qual ? qualLine(l) : ''}\n${qual ? T[l].liveText : T[l].battlesText}${tw ? `\n\n📺 https://twitch.tv/${tw}` : ''}${link ? `\n🏁 ${qual ? T[l].table : T[l].bracket}: ${link}` : ''}`,
        color: RED,
        url: link,
      });
    } else if (type === 'checkin_open') {
      build = (l) => ({
        title: T[l].checkinTitle,
        description: `**${name(l)}**\n${s.qual_day2_at ? qualLabel(l, qualDay) : T[l].start}: ${date(dayAt, l)}\n\n${T[l].checkinText}${SITE ? `\n${SITE}` : ''}`,
        color: AMBER,
        url: SITE || undefined,
      });
    } else if (type === 'groups_ready') {
      build = (l) => ({ title: T[l].readyTitle, description: `**${name(l)}**${qualLine(l)}\n\n${T[l].readyText}${link ? `\n${link}` : ''}`, color: TIFFANY, url: link });
    } else if (type === 'groups') {
      // группа на трассе = первая по очереди, где кто-то ещё не проехал обе зачётные; следующая — за ней
      if (!testRun && s.qual_day2_at && s.qual_day1_done && activeDay === 1) return json({ skipped: 'перерыв между днями' });
      const meta = qualDay === 2 ? s.group_meta_day2 : s.group_meta;
      const regQuery = db.from('registrations').select('profile_id, group_no, queue_order, pilot:profiles(nickname, start_number)').eq('stage_id', id).eq('status', 'registered');
      if (s.qual_day2_at) regQuery.eq('qual_day', qualDay);
      const [{ data: regs }, { data: runs }] = await Promise.all([
        regQuery.order('queue_order').order('created_at'),
        db.from('qual_runs').select('profile_id, attempt').eq('stage_id', id).in('attempt', [1, 2]),
      ]);
      const all = (regs ?? []) as unknown as { profile_id: string; group_no: number | null; pilot: { nickname: string; start_number: number | null } | null }[];
      let rows = all.filter((r): r is typeof r & { group_no: number } => r.group_no !== null);
      const n = new Map<string, number>();
      for (const r of runs ?? []) n.set(r.profile_id, (n.get(r.profile_id) ?? 0) + 1);
      const pendingOf = () => [...new Set(rows.map((r) => r.group_no))].filter((g) => rows.some((r) => r.group_no === g && (n.get(r.profile_id) ?? 0) < 2));
      let pending = pendingOf();
      // тест, а групп ещё нет или квала проехана: пример — записавшиеся по 10 в порядке регистрации, «едет» первая
      if (testRun && !pending.length && all.length) {
        rows = all.map((r, i) => ({ ...r, group_no: Math.floor(i / 10) + 1 }));
        n.clear();
        pending = pendingOf();
      }
      const [now, next] = pending;
      if (!now) return json({ skipped: 'квалификация проехана' });
      const list = (g: number) => {
        const names = rows.filter((r) => r.group_no === g).map((r) => `#${r.pilot?.start_number ?? '—'} ${r.pilot?.nickname ?? '?'}`);
        return (names.length > 30 ? [...names.slice(0, 30), `… +${names.length - 30}`] : names).join(' · ').slice(0, 1000) || '—';
      };
      build = (l) => ({
        title: `🏁 ${groupLabel(now, meta, l)} — ${T[l].onTrack}`,
        description: `**${name(l)}**${qualLine(l)}`,
        color: RED,
        url: link,
        fields: [
          { name: `${T[l].now}: ${groupLabel(now, meta, l)}`, value: list(now) },
          next ? { name: `${T[l].next}: ${groupLabel(next, meta, l)}`, value: list(next) } : { name: T[l].next, value: T[l].last },
        ],
      });
    } else if (type === 'results') {
      const { data: top } = await db.from('stage_results').select('stage_place, total, pilot:profiles(nickname)').eq('stage_id', id).lte('stage_place', 3).order('stage_place');
      const medals = ['🥇', '🥈', '🥉'];
      const podium = ((top ?? []) as unknown as { stage_place: number; total: number; pilot: { nickname: string } | null }[])
        .map((r) => `${medals[r.stage_place - 1]} **${r.pilot?.nickname}** — ${r.total}`)
        .join('\n');
      // лидер сезона по сумме очков завершённых этапов
      const { data: fin } = await db.from('stages').select('id').eq('season_id', s.season.id).eq('status', 'finished');
      const { data: all } = await db.from('stage_results').select('profile_id, total, pilot:profiles(nickname)').in('stage_id', (fin ?? []).map((x) => x.id));
      const sum = new Map<string, { n: string; t: number }>();
      for (const r of (all ?? []) as unknown as { profile_id: string; total: number; pilot: { nickname: string } | null }[]) {
        const cur = sum.get(r.profile_id) ?? { n: r.pilot?.nickname ?? '?', t: 0 };
        cur.t += r.total;
        sum.set(r.profile_id, cur);
      }
      const leader = [...sum.values()].sort((a, b) => b.t - a.t)[0];
      build = (l) => ({
        title: T[l].resTitle,
        description: `**${name(l)}**\n\n${podium || '—'}${leader ? `\n\n👑 ${T[l].leader}: **${leader.n}** (${leader.t})` : ''}`,
        color: TIFFANY,
        url: link,
      });
    } else {
      return json({ error: 'unknown type' }, 400);
    }
  }

  const jobs = (Object.entries(hooks) as [Lang, string][]).flatMap(([l, hook]) => {
    const e = build(l);
    if (!e) return [];
    // в тестовом канале видно, какой это язык и что это тест
    return [{ hook, e: testRun ? { ...e, title: `🧪 ТЕСТ · ${l.toUpperCase()} · ${e.title ?? ''}` } : e }];
  });
  if (!jobs.length) return json({ skipped: 'вебхук не настроен' });
  // по очереди: в тестовом канале RU и EN идут друг за другом, а не вперемешку
  const errors: string[] = [];
  for (const j of jobs) {
    const err = await send(j.hook, j.e);
    if (err) errors.push(err);
  }
  return json(errors.length ? { error: errors.join('; ') } : { sent: true }, errors.length ? 502 : 200);
});
