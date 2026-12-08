import { Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { supabase } from '../auth';
import { LiveStage } from '../components/live-stage';
import { Loader } from '../components/loader';
import { NextStage } from '../components/next-stage';
import { RoadStage, SeasonRoad } from '../components/season-road';
import { currentSeason, loadStandings, PilotStanding, TeamStanding } from '../data/standings';
import { Reveal } from '../reveal';
import { betweenQualificationDays, QualificationSchedule } from '../qualification';
import { litePoll, SLOW_POLL_MS } from '../lite';

// Главная: ближайший/идущий этап, LIVE с Twitch, лидеры сезона, спонсоры
@Component({
  selector: 'app-home',
  imports: [RouterLink, TranslocoPipe, Reveal, NextStage, LiveStage, SeasonRoad, Loader],
  template: `
    @if (!ready()) {
      <app-loader />
    } @else {
    <section class="hero">
      <span class="kanji" aria-hidden="true">ドリフト</span>

      <div class="container inner">
        <div class="text">
          <p class="chip rise"><span class="dot"></span>{{ 'home.chip' | transloco }}</p>
          <h1 class="display-xl rise" style="--i: 1">Sad Drift<br /><span class="accent">Series</span></h1>
          <p class="lead muted rise" style="--i: 2">{{ 'home.lead' | transloco }}</p>
          <div class="cta rise" style="--i: 3">
            <a routerLink="/stages" class="btn btn-primary">{{ 'home.toStages' | transloco }} →</a>
            <a routerLink="/standings" class="btn btn-secondary">{{ 'home.toStandings' | transloco }}</a>
          </div>
          @if (general(); as g) {
            <a class="sponsor rise" style="--i: 4" [href]="g.url" target="_blank" rel="noopener">
              <span class="sponsor-lbl">{{ 'sponsor.general' | transloco }}</span>
              @if (g.logo_url) { <img [src]="g.logo_url" [alt]="g.name" /> } @else { <span class="sponsor-name">{{ g.name }}</span> }
            </a>
          }
        </div>
        <app-next-stage
          [stageId]="next()?.id ?? null"
          class="rise"
          style="--i: 4"
          [stage]="next() ? stageTitle(next()!) : null"
          [startsAt]="next()?.starts_at ? toDate(next()!.starts_at!) : null"
          [battlesAt]="next()?.battles_at ? toDate(next()!.battles_at!) : null"
          [qualDayTwoAt]="next()?.qual_day2_at ? toDate(next()!.qual_day2_at!) : null"
          [dayOneDone]="!!next()?.qual_day1_done"
          [activeQualDay]="next()?.qualifying_day ?? 1"
          [registered]="nextCount()"
          [status]="next()?.status ?? 'registration'"
          [regClosed]="!!next()?.reg_closed"
          [offAir]="!!next()?.off_air"
        />
      </div>
    </section>

    @if (live(); as l) {
      <section id="live" class="section container live">
        <p class="eyebrow" reveal>LIVE</p>
        <h2 class="display-lg" reveal>{{ stageTitle(l) }}</h2>
        @defer {
          <app-live-stage [stageId]="l.id" [status]="l.status" [channel]="l.twitch_channel || twitch()" />
        }
      </section>
    }

    @if (road().length) {
      <section class="section road-sec">
        <div class="container">
          <p class="eyebrow" reveal>{{ seasonTitle() }}</p>
          <h2 class="display-lg" reveal>{{ 'road.title' | transloco }}</h2>
        </div>
        <app-season-road [stages]="road()" />
      </section>
    }

    @if (pilots().length) {
      <section class="section container season-leaders" [class.with-partners]="sponsors().length > 0">
        <p class="eyebrow" reveal>{{ seasonTitle() }}</p>
        <h2 class="display-lg" reveal>{{ 'home.leaders' | transloco }}</h2>
        <div class="leaders">
          <ol class="card board" reveal>
            <li class="bhead"><span>{{ 'home.pilots' | transloco }}</span><span class="subtle">{{ 'home.points' | transloco }}</span></li>
            @for (p of pilots(); track p.id; let i = $index) {
              <li [class.first]="i === 0">
                <span class="mono place">{{ p.place }}</span>
                @if (p.avatar_url) { <img [src]="p.avatar_url" alt="" width="36" height="36" loading="lazy" decoding="async" /> } @else { <span class="ph"></span> }
                <span class="who"><b>{{ p.nickname }}</b><span class="subtle">{{ p.team ?? '' }}</span></span>
                <span class="mono pts">{{ p.points }}</span>
              </li>
            }
          </ol>
          @if (teams().length) {
            <ol class="card board" reveal style="--i: 1">
              <li class="bhead"><span>{{ 'home.teams' | transloco }}</span><span class="subtle">{{ 'home.points' | transloco }}</span></li>
              @for (t of teams(); track t.id; let i = $index) {
                <li [class.first]="i === 0">
                  <span class="mono place">{{ t.place }}</span>
                  <span class="tlogo" [style.background-image]="t.logo_url ? 'url(' + t.logo_url + ')' : null">
                    @if (!t.logo_url) { {{ initials(t.name) }} }
                  </span>
                  <span class="who"><b>{{ t.name }}</b></span>
                  <span class="mono pts">{{ t.points }}</span>
                </li>
              }
            </ol>
          }
        </div>
        <a routerLink="/standings" class="more" reveal>{{ 'home.fullStandings' | transloco }} →</a>
      </section>
    }

    @if (sponsors().length) {
      <section class="sponsors container" aria-labelledby="home-partners" reveal>
        <div class="card partner-panel">
          <h2 id="home-partners">{{ 'home.partners' | transloco }}</h2>
          <ul class="logos">
            @for (s of sponsors(); track s.id) {
              <li>
                <a [href]="s.url" target="_blank" rel="noopener" [class.gen]="s.tier === 'general'" [attr.aria-label]="s.name">
                  <span class="partner-brand">
                    @if (s.logo_url && !failedPartnerLogos().has(s.logo_url)) {
                      <img [src]="s.logo_url" [alt]="s.name" [class.partner-banner]="s.logo_url === '/sponsors/active.jpg'"
                        loading="lazy" decoding="async" (error)="hideFailedPartnerLogo(s.logo_url)" />
                    } @else {
                      <b>{{ s.name }}</b>
                    }
                  </span>
                  @if (s.tier === 'general') { <span class="partner-role">{{ 'sponsor.general' | transloco }}</span> }
                  @if (s.url) { <span class="partner-arrow" aria-hidden="true">↗</span> }
                </a>
              </li>
            }
          </ul>
        </div>
      </section>
    }

    <section class="section container">
      <p class="eyebrow" reveal>{{ 'home.how.eyebrow' | transloco }}</p>
      <h2 class="display-lg" reveal>{{ 'home.how.title' | transloco }}</h2>
      <div class="steps">
        @for (step of steps; track step; let i = $index) {
          <article class="card card-hover step" reveal [style.--i]="i">
            <span class="step-no mono">0{{ i + 1 }}</span>
            <span class="day mono">{{ (i === 0 ? 'home.how.qualWeekend' : 'home.how.battleWeekend') | transloco }}</span>
            <h3>{{ 'home.how.' + step + '.title' | transloco }}</h3>
            <p class="muted">{{ 'home.how.' + step + '.text' | transloco }}</p>
          </article>
        }
      </div>
    </section>

    }
  `,
  styles: `
    .hero {
      position: relative;
      overflow: hidden;
      min-height: calc(100svh - 64px);
      display: flex;
      align-items: center;
      padding: 64px 0 160px;
      isolation: isolate;
    }
    .inner {
      position: relative;
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 48px;
    }
    @media (max-width: 900px) {
      .inner { flex-direction: column; align-items: flex-start; }
    }

    /* Во время этапа надпись загорается неоном и пульсирует; на событие эфира — вспышка */
    :host-context(html.live) .kanji {
      -webkit-text-stroke: 1.5px rgba(var(--accent-rgb), 0.8);
      filter: drop-shadow(0 0 16px rgba(var(--accent-rgb), 0.7)) drop-shadow(0 0 46px rgba(255, 92, 92, 0.25));
      animation: kanji-live 2.4s var(--ease-in-out) infinite;
    }
    :host-context(html.pulse) .kanji {
      -webkit-text-stroke-color: #ff5c5c;
      filter: drop-shadow(0 0 24px rgba(255, 92, 92, 0.8));
    }
    @keyframes kanji-live {
      0%, 100% { opacity: 0.45; }
      50% { opacity: 1; }
    }
    @media (prefers-reduced-motion: reduce) {
      :host-context(html.live) .kanji { animation: none; }
    }

    .kanji {
      position: absolute;
      right: -2vw;
      bottom: 4vw;
      z-index: -2;
      font-size: clamp(120px, 20vw, 300px);
      font-weight: 600;
      line-height: 1;
      /* только контур, без заливки — потолще, чтобы читался на фоне */
      color: transparent;
      -webkit-text-stroke: 2.5px rgba(var(--accent-rgb), 0.45);
      user-select: none;
      pointer-events: none;
    }

    .chip {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      margin: 0;
      padding: 6px 14px;
      border: 1px solid rgba(var(--accent-rgb), 0.35);
      border-radius: var(--r-pill);
      background: rgba(var(--accent-rgb), 0.08);
      color: var(--primary);
      font-size: 12px;
      font-weight: 500;
      letter-spacing: 1px;
      text-transform: uppercase;
      backdrop-filter: blur(6px);
    }
    .dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--primary);
    }
    .dot { position: relative; }
.dot::after { content: ''; position: absolute; inset: 0; border-radius: 50%; background: var(--primary); animation: ring-out 2s ease-out infinite; }
    @keyframes ring-out { from { transform: scale(1); opacity: 0.6; } to { transform: scale(3.4); opacity: 0; } }

    h1 { margin: 20px 0 24px; }
    :host-context([data-theme='legend']) .kanji { -webkit-text-stroke-color: rgba(148, 112, 15, 0.3); }
    :host-context([data-theme='legend']) .accent { background-image: linear-gradient(100deg, #94700f 0%, #e2b84a 40%, #6b4f08 70%, #94700f 100%); filter: drop-shadow(0 0 18px rgba(226, 184, 74, 0.35)); }
    .accent {
      background: linear-gradient(100deg, var(--primary) 0%, var(--primary-hover) 45%, var(--primary) 60%, var(--primary-pressed) 100%);
      background-size: 250% 100%;
      -webkit-background-clip: text;
      background-clip: text;
      color: transparent;
      filter: drop-shadow(0 0 28px rgba(var(--accent-rgb), 0.45));
      animation: shine 2.5s var(--ease-out) 0.6s both;
    }
    @keyframes shine {
      from { background-position: 100% 0; }
      to { background-position: 0 0; }
    }
    .lead { max-width: 520px; font-size: 18px; margin: 0 0 32px; }
    .cta { display: flex; flex-wrap: wrap; gap: 12px; }

    /* Подпись и логотип партнёра в hero-блоке */
    .sponsor {
      display: inline-flex;
      align-items: center;
      gap: 12px;
      max-width: 100%;
      margin-top: 32px;
      padding: 9px 13px;
      border: 1px solid var(--hairline-strong);
      border-radius: var(--r-sm);
      background: var(--surface-1);
      color: var(--ink);
      transition: border-color var(--fast), color var(--fast);
      &:hover, &:focus-visible { color: var(--primary-hover); border-color: var(--primary); }
    }
    .sponsor-lbl {
      padding-inline-end: 12px;
      border-inline-end: 1px solid var(--hairline-strong);
      font-size: 11px;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--ink-muted);
    }
    .sponsor img { display: block; width: min(185px, 42vw); height: 20px; object-fit: contain; object-position: left; }
    .sponsor-name {
      font-size: 14px;
      font-weight: 600;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      transition: color var(--fast);
    }

    h2 { margin: 12px 0 48px; max-width: 640px; }
    .steps {
      display: grid;
      gap: 24px;
      grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    }
    .step {
      h3 { font-size: 20px; margin: 16px 0 8px; }
      p { margin: 0; }
    }
    .road-sec { padding-bottom: 32px; }
    .road-sec h2 { margin: 12px 0 24px; }
    .live { padding-bottom: 0; }
    .live h2 { margin: 12px 0 32px; }

    .leaders { display: grid; gap: 24px; grid-template-columns: 1.4fr 1fr; align-items: start; }
    @media (max-width: 900px) { .leaders { grid-template-columns: 1fr; } }
    .board { list-style: none; margin: 0; padding: 8px; display: grid; gap: 2px; }
    .board li { display: grid; grid-template-columns: 28px 36px 1fr auto; gap: 12px; align-items: center; padding: 10px 12px; border-radius: var(--r-md); transition: background-color var(--fast); }
    .board li:hover { background: var(--surface-2); }
    .board li.first { background: linear-gradient(90deg, var(--primary-soft), transparent); }
    .board img, .ph, .tlogo { width: 36px; height: 36px; border-radius: 50%; background: var(--surface-3) center / cover no-repeat; }
    .tlogo { border-radius: var(--r-sm); display: grid; place-items: center; font: 600 13px var(--mono); color: var(--primary); background-color: var(--primary-soft); }
    .board li.bhead {
      display: flex; justify-content: space-between; padding: 8px 12px 12px; margin-bottom: 4px;
      border-bottom: 1px solid var(--hairline); border-radius: 0;
      font-size: 12px; font-weight: 500; letter-spacing: 1.2px; text-transform: uppercase; color: var(--primary);
    }
    .board li.bhead:hover { background: none; }
    .place { color: var(--ink-subtle); }
    .first .place { color: var(--primary); }
    .who { display: grid; min-width: 0; b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } span { font-size: 12px; } }
    .pts { font-size: 18px; color: var(--primary); }
    .more { display: inline-block; margin-top: 24px; }

    .season-leaders.with-partners { padding-bottom: clamp(24px, 4vw, 48px); }
    .partner-panel {
      display: grid;
      gap: clamp(16px, 3vw, 24px);
      padding: clamp(18px, 3vw, 32px);
      border-color: color-mix(in srgb, var(--primary) 25%, var(--hairline));
      background: linear-gradient(110deg, color-mix(in srgb, var(--primary) 8%, var(--surface-1)), var(--surface-1) 65%);
    }
    .partner-panel h2 {
      margin: 0;
      padding-left: 14px;
      border-left: 2px solid var(--primary);
      font-size: clamp(24px, 3vw, 32px);
      line-height: 1.15;
      letter-spacing: -0.035em;
    }
    .logos {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 195px), 1fr));
      gap: 12px;
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .logos li { display: flex; min-width: 0; }
    .logos a {
      position: relative;
      display: grid;
      grid-template-rows: 1fr minmax(12px, auto);
      justify-items: center;
      align-items: center;
      flex: 1;
      min-height: 132px;
      min-width: 0;
      padding: 20px clamp(10px, 2vw, 28px) 16px;
      border: 1px solid var(--hairline-strong);
      border-radius: var(--r-md);
      background: var(--surface-2);
      color: var(--ink);
      text-align: center;
      overflow-wrap: anywhere;
      transition: border-color var(--fast), background-color var(--fast);
    }
    .logos a.gen { border-color: color-mix(in srgb, var(--primary) 28%, var(--hairline)); }
    .logos a[href]:hover, .logos a:focus-visible { border-color: var(--primary); background-color: var(--surface-3); }
    .partner-brand { display: grid; place-items: center; width: min(100%, 220px); height: 66px; margin-block: 4px; }
    .partner-brand b { font-size: clamp(15px, 2vw, 22px); line-height: 1.17; }
    .partner-role { color: var(--primary); font-size: 10px; font-weight: 600; letter-spacing: 0.1em; text-transform: uppercase; }
    .partner-arrow {
      position: absolute;
      top: 8px;
      right: 12px;
      color: var(--ink-muted);
      font-size: 14px;
    }
    .logos a[href]:hover .partner-arrow, .logos a:focus-visible .partner-arrow { color: var(--primary); }
    .logos img { display: block; width: 100%; height: 100%; min-width: 0; min-height: 0; object-fit: contain; }
    .logos img.partner-banner {
      position: absolute;
      inset: 0;
      border-radius: inherit;
      object-fit: cover;
    }
    .logos a:has(.partner-banner) {
      overflow: hidden;
      border-color: color-mix(in srgb, #ee302a 52%, var(--hairline));
    }
    .logos a:has(.partner-banner) .partner-arrow {
      display: grid;
      place-items: center;
      top: 8px;
      right: 8px;
      width: 24px;
      height: 24px;
      border-radius: 50%;
      background: #130707d9;
      color: #fff;
    }
    .logos a[href]:has(.partner-banner):is(:hover, :focus-visible) { border-color: #ff625a; }
    @media (max-width: 600px) {
      .logos { grid-template-columns: repeat(auto-fit, minmax(min(100%, 118px), 1fr)); gap: 8px; }
      .logos a { min-height: 108px; padding-block: 16px 12px; }
      .partner-brand { height: 52px; }
    }
    @media (max-width: 360px) {
      .logos { grid-template-columns: 1fr; }
      .sponsor { gap: 8px; padding-inline: 9px; }
      .sponsor-lbl { padding-inline-end: 8px; }
      .sponsor img { width: 37vw; }
    }

    .day { display: block; margin-top: 10px; font-size: 11px; letter-spacing: 2px; text-transform: uppercase; color: var(--primary); }
    .step-no {
      font-size: 48px;
      line-height: 1;
      color: transparent;
      -webkit-text-stroke: 1px var(--primary);
    }
  `,
})
export class Home implements OnInit {
  protected readonly steps = ['qual', 'bracket', 'final'];

  /** идущий этап, иначе ближайший с открытой регистрацией */
  protected readonly next = signal<StageCard | null>(null);
  protected readonly nextCount = signal(0);
  /** всё для первого экрана загружено — до этого показываем лоадер, а не пустые блоки */
  protected readonly ready = signal(false);
  protected readonly live = computed(() => ((this.next()?.status === 'qualifying' || this.next()?.status === 'battles') && !this.next()?.off_air ? this.next() : null));
  protected readonly twitch = signal<string | null>(null);
  protected readonly pilots = signal<PilotStanding[]>([]);
  protected readonly teams = signal<TeamStanding[]>([]);
  protected readonly seasonTitle = signal('');
  protected readonly sponsors = signal<Sponsor[]>([]);
  protected readonly failedPartnerLogos = signal<ReadonlySet<string>>(new Set());
  protected readonly general = computed(() => this.sponsors().find((s) => s.tier === 'general') ?? null);
  private readonly lang = signal(inject(TranslocoService).getActiveLang());
  private readonly destroy = inject(DestroyRef);
  private readonly rawRoad = signal<(Omit<RoadStage, 'title'> & { title_ru: string; title_en: string | null })[]>([]);
  protected readonly road = computed<RoadStage[]>(() =>
    this.rawRoad().map((s) => ({ ...s, title: this.lang() === 'en' && s.title_en ? s.title_en : s.title_ru })),
  );

  constructor() {
    inject(TranslocoService).langChanges$.subscribe((l) => this.lang.set(l));
  }

  async ngOnInit() {
    // finally: даже если база не ответила, не оставляем вечный лоадер — покажем то, что есть
    try {
      await this.load();
    } finally {
      this.ready.set(true);
    }
    if (this.next()?.qual_day2_at) this.destroy.onDestroy(litePoll(() => this.next()?.qual_day2_at && this.refreshSchedule(), SLOW_POLL_MS));
  }

  private async load() {
    const [stages, settings, sponsors, season] = await Promise.all([
      supabase.from('stages').select('id, title_ru, title_en, track, starts_at, battles_at, qual_day2_at, qualifying_day, qual_day1_done, status, reg_closed, off_air, twitch_channel').in('status', ['registration', 'qualifying', 'qual_done', 'battles']).order('starts_at'),
      supabase.from('app_settings').select('twitch_channel').single(),
      supabase.from('sponsors').select('id, name, logo_url, url, tier').order('tier').order('sort'),
      currentSeason(),
    ]);
    const list = (stages.data ?? []) as StageCard[];
    const next = list.find((s) => s.status !== 'registration') ?? list[0] ?? null;
    this.next.set(next);
    this.twitch.set(settings.data?.twitch_channel ?? null);
    this.sponsors.set((sponsors.data ?? []) as Sponsor[]);
    // счётчик записавшихся, дорога сезона и зачёт — одновременно, а не по очереди
    const jobs: PromiseLike<unknown>[] = [];
    if (next) {
      jobs.push(
        supabase
          .from('registrations')
          .select('profile_id', { count: 'exact', head: true })
          .eq('stage_id', next.id)
          .eq('status', 'registered')
          .then(({ count }) => this.nextCount.set(count ?? 0)),
      );
    }
    if (season) {
      this.seasonTitle.set(season.title);
      jobs.push(
        this.loadRoad(season.id),
        loadStandings(season.id, season.team_counted).then((st) => {
          this.pilots.set(st.pilots.slice(0, 5));
          this.teams.set(st.teams.slice(0, 3));
        }),
      );
    }
    await Promise.allSettled(jobs);
  }

  protected stageTitle(s: StageCard) {
    const t = this.lang() === 'en' && s.title_en ? s.title_en : s.title_ru;
    return s.track ? `${t} · ${s.track}` : t;
  }

  private async refreshSchedule() {
    const stage = this.next();
    if (!stage) return;
    const { data } = await supabase.from('stages')
      .select('starts_at, battles_at, qual_day2_at, qualifying_day, qual_day1_done, status, reg_closed, off_air, twitch_channel')
      .eq('id', stage.id).single();
    if (!data) return;
    if (data.status === 'finished') return this.load();
    this.next.set({ ...stage, ...data });
    this.rawRoad.update((road) => road.map((s) => s.id === stage.id ? { ...s, status: data.status, starts_at: this.nextStageDate(data) } : s));
  }

  private nextStageDate(stage: QualificationSchedule & { status: string }) {
    if (stage.status === 'qual_done' || (stage.status === 'battles' && stage.qual_day2_at)) return stage.battles_at ?? stage.starts_at;
    if (stage.status === 'qualifying' && (betweenQualificationDays(stage) || stage.qualifying_day === 2)) return stage.qual_day2_at ?? stage.starts_at;
    return stage.starts_at;
  }

  private async loadRoad(seasonId: number) {
    const { data: stages } = await supabase
      .from('stages')
      .select('id, ord, title_ru, title_en, track, starts_at, battles_at, qual_day2_at, qualifying_day, qual_day1_done, status')
      .eq('season_id', seasonId)
      .order('ord');
    const ids = (stages ?? []).map((s) => s.id);
    const { data: wins } = ids.length
      ? await supabase.from('stage_results').select('stage_id, pilot:profiles(nickname)').in('stage_id', ids).eq('stage_place', 1)
      : { data: [] };
    const winner = new Map(((wins ?? []) as unknown as { stage_id: number; pilot: { nickname: string } | null }[]).map((w) => [w.stage_id, w.pilot?.nickname ?? null]));
    this.rawRoad.set(
      (stages ?? []).map((s) => ({ ...s, starts_at: this.nextStageDate(s), winner: winner.get(s.id) ?? null })),
    );
  }

  protected initials(name: string) {
    return name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  }

  protected hideFailedPartnerLogo(url: string) {
    this.failedPartnerLogos.update((failed) => new Set([...failed, url]));
  }

  protected toDate(iso: string) {
    return new Date(iso);
  }
}

interface StageCard extends QualificationSchedule {
  id: number;
  title_ru: string;
  title_en: string | null;
  track: string | null;
  starts_at: string | null;
  battles_at?: string | null;
  status: string;
  reg_closed?: boolean;
  off_air?: boolean;
  twitch_channel: string | null;
}
interface Sponsor {
  id: number;
  name: string;
  logo_url: string | null;
  url: string | null;
  tier: 'general' | 'partner';
}
