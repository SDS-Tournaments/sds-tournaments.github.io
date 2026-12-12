import { mediaUrl } from '../data/media';
import { Component, computed, inject, input, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { supabase } from '../auth';
import { fromLocalInput, plusDay, STAGE_FLOW, STAGE_STATUS, toLocalInput } from './labels';
import { notify } from '../notify';
import { compressImage } from '../image';
import { AdminParticipants } from './participants';
import { DriveVideo } from '../components/drive-video';
import { AdminStageResults } from './stage-results';
import { AdminStageRuns } from './stage-runs';
import { betweenQualificationDays, daysUntilBattles } from '../qualification';

type Crit = 'angle' | 'style' | 'line';
interface Stage {
  id: number;
  season_id: number;
  ord: number;
  title_ru: string;
  title_en: string | null;
  description_ru: string | null;
  description_en: string | null;
  track: string | null;
  starts_at: string | null;
  battles_at: string | null;
  qual_day2_at: string | null;
  qualifying_day: number;
  qual_day1_done: boolean;
  status: (typeof STAGE_FLOW)[number];
  /** регистрация закрыта, статус тот же (0028): записаться нельзя, сняться можно */
  reg_closed: boolean;
  /** этап идёт, но трансляции сейчас нет (перерыв, между днями) — на сайте не LIVE (0031) */
  off_air: boolean;
  weights: Record<Crit, number>;
  judges: Record<Crit, string>;
  bracket_size: string;
  /** прогревочный заезд перед зачётными попытками */
  warmup: boolean;
  twitch_channel: string | null;
  /** карта трассы от дизайнера (Storage: tracks/<id>/map.webp) */
  track_map_url: string | null;
  /** зоны трассы по порядку прохождения: сколько баллов каждого критерия в зоне (сумма = вес) */
  zones: Zone[];
  /** кастомная карта (которой нет в игре): название и ссылка на скачивание — на странице этапа блок с инструкцией */
  custom_map_name: string | null;
  /** Новые ссылки скачивания; custom_map_url остаётся legacy fallback. */
  custom_map_url: string | null;
  custom_map_yandex_url: string | null;
  custom_map_google_url: string | null;
  /** видео примерного проезда (Storage: tracks/<id>/drive.mp4) */
  track_video_url: string | null;
}
interface Zone {
  name: string;
  line: number;
  angle: number;
  style: number;
}

const CRITS: { key: Crit; label: string }[] = [
  // порядок как у судей: траектория, угол, стиль
  { key: 'line', label: 'Траектория' },
  { key: 'angle', label: 'Угол' },
  { key: 'style', label: 'Стиль' },
];

@Component({
  selector: 'app-admin-stage',
  imports: [FormsModule, RouterLink, AdminParticipants, AdminStageResults, AdminStageRuns, DriveVideo],
  template: `
    @if (st(); as st) {
      <a [routerLink]="['/admin/seasons', st.season_id]" class="back">← К сезону</a>
      <header class="top">
        <h1 class="display-md">{{ st.title_ru }}</h1>
        @if (st.status !== 'draft') {
          <a class="btn btn-secondary" [routerLink]="['/commentator', st.id]">Пульт комментатора →</a>
          <a class="btn btn-primary" [routerLink]="['/judge', st.id]">Пульт судьи →</a>
        }
      </header>

      <!-- Статус этапа: шаги по порядку -->
      <ol class="flow">
        @for (k of flow; track k; let i = $index) {
          <li [class.done]="i < flowIndex()" [class.now]="i === flowIndex()">
            <button type="button" (click)="setStatus(k)" [disabled]="busy() || i === flowIndex() || blockedStatus(k)">
              <span class="dot mono">{{ i + 1 }}</span>{{ stageStatus[k] }}
            </button>
          </li>
        }
      </ol>
      @if (st.status === 'qualifying' && st.qual_day2_at) {
        <p class="reg">
          @if (waitingForDayTwo()) {
            <b>Первый день завершён</b>
            <button type="button" class="btn btn-primary" (click)="changeQualificationDay(true)" [disabled]="busy()">Начать второй день</button>
          } @else {
            <b>Квалификация · День {{ st.qualifying_day }}</b>
            @if (st.qualifying_day === 1) {
              <button type="button" class="btn btn-secondary" (click)="changeQualificationDay(false)" [disabled]="busy()">Завершить первый день</button>
            }
          }
        </p>
      }
      @if ((st.status === 'qualifying' && !waitingForDayTwo()) || st.status === 'battles') {
        <p class="reg">
          Трансляция: <b [class.off]="st.off_air">{{ st.off_air ? 'не в эфире — на сайте без LIVE' : 'в эфире — на сайте LIVE' }}</b>
          <button type="button" class="btn btn-secondary" (click)="toggleAir()" [disabled]="busy()">{{ st.off_air ? '▶ В эфир' : '⏸ Снять с эфира' }}</button>
        </p>
      }
      @if (st.status === 'registration') {
        <p class="reg">
          Запись пилотов: <b [class.off]="st.reg_closed">{{ st.reg_closed ? 'закрыта' : 'открыта' }}</b>
          <button type="button" class="btn btn-secondary" (click)="toggleReg()" [disabled]="busy()">{{ st.reg_closed ? '🔓 Открыть снова' : '🔒 Закрыть регистрацию' }}</button>
          @if (st.qual_day2_at) {
            <button type="button" class="btn btn-ghost" (click)="announceSchedule()" [disabled]="busy()">Объявить о двух днях в Discord</button>
          }
        </p>
      }

      <form class="stack" (ngSubmit)="save()">
        <section class="card stack">
          <h2 class="h">Основное</h2>
          <div class="cols">
            <label class="field"><span class="lbl">Название (RU)</span><input class="input" name="tru" [(ngModel)]="st.title_ru" required /></label>
            <label class="field"><span class="lbl">Название (EN)</span><input class="input" name="ten" [(ngModel)]="st.title_en" /></label>
            <label class="field"><span class="lbl">Трасса</span><input class="input" name="track" [(ngModel)]="st.track" /></label>
            <label class="chk">
              <input type="checkbox" name="splitQualification" [ngModel]="splitQualification" (ngModelChange)="setSplitQualification($event)" [disabled]="st.status !== 'draft' && st.status !== 'registration'" />
              <span>Два дня квалификации</span>
            </label>
            <label class="field"><span class="lbl">Квалификация · Первый день</span><input class="input mono" type="datetime-local" name="start" [(ngModel)]="startLocal" (ngModelChange)="startChanged($event)" [required]="splitQualification" /></label>
            @if (splitQualification) {
              <label class="field"><span class="lbl">Квалификация · Второй день</span><input class="input mono" type="datetime-local" name="qualDayTwo" [(ngModel)]="qualDayTwoLocal" required /></label>
            }
            <label class="field"><span class="lbl">Парные заезды (Top 32)</span><input class="input mono" type="datetime-local" name="battles" [(ngModel)]="battlesLocal" [required]="splitQualification" /></label>
            <p class="hint subtle">{{ splitQualification ? 'По умолчанию квалификация в субботу и воскресенье, Top 32 в следующую субботу. Все даты можно изменить.' : 'Для одного дня квалификации парные по умолчанию на следующий день.' }}</p>
            <label class="field"><span class="lbl">Порядковый номер</span><input class="input mono" type="number" min="1" name="ord" [(ngModel)]="st.ord" /></label>
            <label class="field"><span class="lbl">Twitch-канал</span><input class="input" name="tw" placeholder="sad_drift_series" [(ngModel)]="st.twitch_channel" /></label>
          </div>
          <label class="field"><span class="lbl">Описание (RU)</span><textarea class="input" rows="3" name="dru" [(ngModel)]="st.description_ru"></textarea></label>
          <label class="field"><span class="lbl">Описание (EN)</span><textarea class="input" rows="3" name="den" [(ngModel)]="st.description_en"></textarea></label>
        </section>

        <section class="card stack">
          <h2 class="h">Судейство</h2>
          <p class="muted small">Веса критериев в сумме — 100. Судья не сможет поставить балл больше веса.</p>
          <div class="cols">
            @for (c of crits; track c.key) {
              <div class="crit">
                <label class="field"><span class="lbl">{{ c.label }} — вес</span>
                  <input class="input mono" type="number" min="0" max="100" [name]="'w' + c.key" [(ngModel)]="st.weights[c.key]" (ngModelChange)="tick()" /></label>
                <label class="field"><span class="lbl">Судья</span>
                  <input class="input" [name]="'j' + c.key" placeholder="Ник судьи" [(ngModel)]="st.judges[c.key]" /></label>
              </div>
            }
          </div>
          <p class="sum mono" [class.bad]="weightSum() !== 100">Сумма: {{ weightSum() }} / 100</p>
          <label class="field narrow">
            <span class="lbl">Размер сетки</span>
            <select class="input" name="bs" [(ngModel)]="st.bracket_size">
              <option value="auto">Авто (по числу пилотов)</option>
              <option value="32">Top 32</option>
              <option value="16">Top 16</option>
              <option value="8">Top 8</option>
            </select>
          </label>
          <label class="chk">
            <input type="checkbox" name="warmup" [(ngModel)]="st.warmup" />
            <span>Прогревочный заезд в квалификации <span class="muted small">— выключите, чтобы сэкономить время: у пилота сразу 2 зачётные попытки</span></span>
          </label>
        </section>

        <section class="card stack">
          <h2 class="h">Трасса и зоны</h2>
          <p class="muted small">Картинка трассы от дизайнера и баллы по зонам — показываются на странице этапа. Зоны — по порядку прохождения; сумма по критерию должна совпасть с его весом.</p>
          <div class="map">
            @if (st.track_map_url) {
              <a [href]="mediaUrl(st.track_map_url)" target="_blank" rel="noopener"><img [src]="mediaUrl(st.track_map_url)" alt="Карта трассы" /></a>
            } @else {
              <div class="map-empty subtle">Картинки пока нет</div>
            }
            <div class="row">
              <label class="btn btn-secondary file">
                {{ uploading() ? 'Загружаю…' : st.track_map_url ? 'Заменить картинку' : 'Загрузить картинку' }}
                <input type="file" accept="image/png,image/jpeg,image/webp" (change)="uploadMap($event)" [disabled]="uploading()" />
              </label>
              @if (st.track_map_url) { <button type="button" class="btn btn-ghost danger" (click)="removeMap()" [disabled]="uploading()">Убрать картинку</button> }
            </div>
          </div>

          <div class="zones-wrap">
            <table class="zones">
              <thead>
                <tr><th>Зона</th>@for (c of crits; track c.key) { <th class="num">{{ c.label }}</th> }<th></th></tr>
              </thead>
              <tbody>
                @for (z of st.zones; track $index; let i = $index) {
                  <tr>
                    <td><input class="input mono" [name]="'zn' + i" placeholder="TGZ1" maxlength="12" [(ngModel)]="z.name" /></td>
                    @for (c of crits; track c.key) {
                      <td><input class="input mono" type="number" min="0" max="100" step="0.5" [name]="'z' + c.key + i" [(ngModel)]="z[c.key]" (ngModelChange)="tick()" /></td>
                    }
                    <td><button type="button" class="x" title="Удалить зону" (click)="removeZone(i)">✕</button></td>
                  </tr>
                }
              </tbody>
              @if (st.zones.length) {
                <tfoot>
                  <tr>
                    <td>Итого</td>
                    @for (c of crits; track c.key) {
                      <td class="num mono" [class.bad]="zoneSum()[c.key] !== +st.weights[c.key]">{{ zoneSum()[c.key] }} / {{ st.weights[c.key] }}</td>
                    }
                    <td></td>
                  </tr>
                </tfoot>
              }
            </table>
          </div>
          <div class="row">
            <button type="button" class="btn btn-secondary" (click)="addZone()">+ Зона</button>
            @if (zonesOff()) { <span class="bad small-note">Сумма по зонам не совпадает с весом — проверьте перед сохранением.</span> }
          </div>

          <div class="cmap">
            <h3 class="h3">Кастомная карта</h3>
            <p class="muted small">Если на этапе едут карту, которой нет в игре: укажите название и хотя бы одну ссылку на скачивание. На странице этапа появится блок «Кастомная карта» с инструкцией по установке и ссылкой на канал мода NeXT. Старую ссылку можно оставить в поле «Старая ссылка» — она сохранится для совместимости.</p>
            <div class="cols">
              <label class="field"><span class="lbl">Название карты</span><input class="input" name="cmn" placeholder="SAD City" [(ngModel)]="st.custom_map_name" /></label>
              <label class="field"><span class="lbl">Яндекс.Диск</span><input class="input mono" name="cmy" placeholder="https://disk.yandex.ru/d/…" [(ngModel)]="st.custom_map_yandex_url" /></label>
              <label class="field"><span class="lbl">Google Drive</span><input class="input mono" name="cmg" placeholder="https://drive.google.com/…" [(ngModel)]="st.custom_map_google_url" /></label>
              @if (st.custom_map_url) {
                <label class="field"><span class="lbl">Старая ссылка (legacy)</span><input class="input mono" name="cmu" [(ngModel)]="st.custom_map_url" /></label>
              }
            </div>
          </div>

          <div class="track-video">
            <h3 class="h3">Видео проезда</h3>
            <p class="muted small">Загрузите MP4 с примерным проездом по траектории (до 50 МБ). На странице этапа видео будет без звука.</p>
            @if (st.track_video_url) {
              <app-drive-video [url]="st.track_video_url" />
            }
            <div class="row">
              <label class="btn btn-secondary file">
                {{ videoUploading() ? 'Загружаю…' : st.track_video_url ? 'Заменить видео' : 'Загрузить видео MP4' }}
                <input type="file" accept="video/mp4,.mp4" (change)="uploadVideo($event)" [disabled]="videoUploading()" />
              </label>
            </div>
          </div>
        </section>

        <div class="row">
          <button class="btn btn-primary" type="submit" [disabled]="busy() || weightSum() !== 100">Сохранить</button>
          @if (msg()) { <span [class]="msgOk() ? 'ok' : 'bad'">{{ msg() }}</span> }
          @if (st.status === 'draft') {
            <button type="button" class="btn btn-ghost danger" (click)="remove()" [disabled]="busy()">Удалить этап</button>
          }
        </div>
      </form>

      @if (st.status === 'battles' || st.status === 'finished') {
        <app-admin-stage-results class="participants" [stageId]="st.id" />
      }
      @if (flowIndex() >= 2) {
        <app-admin-stage-runs class="participants" [stageId]="st.id" [stage]="st" />
      }
      @if (st.status !== 'draft') {
        <app-admin-participants class="participants" [stageId]="st.id" [splitSchedule]="!!st.qual_day2_at" [activeDay]="st.qualifying_day" [stageStatus]="st.status" />
      }
    } @else if (msg()) {
      <p class="bad">{{ msg() }}</p>
    }
  `,
  styles: `
    .back { display: inline-block; margin-bottom: 16px; font-size: 14px; }
    .top { display: flex; flex-wrap: wrap; gap: 16px; align-items: center; justify-content: space-between; margin-bottom: 24px; }
    .stack { display: grid; gap: 20px; }
    .h { font-size: 20px; }
    .cols { display: grid; gap: 16px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr)); }
    .field { display: grid; gap: 6px; }
    .chk { display: flex; gap: 10px; align-items: flex-start; cursor: pointer; input { margin-top: 3px; accent-color: var(--primary); } }
    .narrow { max-width: 280px; }
    .lbl { font-size: 13px; color: var(--ink-muted); }
    .small { font-size: 14px; margin: -8px 0 0; }
    .crit { display: grid; gap: 10px; padding: 16px; border: 1px solid var(--hairline); border-radius: var(--r-md); }
    .sum { margin: 0; color: var(--primary); }
    .row { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
    .danger { margin-left: auto; color: var(--error); }
    .participants { display: block; margin-top: 24px; }
    /* трасса и зоны */
    .map { display: grid; gap: 12px; }
    .map img { display: block; width: 100%; max-height: 420px; object-fit: contain; border-radius: var(--r-md); background: var(--surface-2); }
    .map-empty { display: grid; place-items: center; height: 140px; border: 1px dashed var(--hairline-strong); border-radius: var(--r-md); }
    .file { position: relative; input { position: absolute; inset: 0; opacity: 0; cursor: pointer; } }
    .zones-wrap { overflow-x: auto; }
    .zones { border-collapse: collapse; min-width: 480px; }
    .zones th { font: 500 13px var(--font); color: var(--ink-muted); text-align: left; padding: 0 8px 8px 0; }
    .zones td { padding: 0 8px 8px 0; }
    .zones tfoot td { white-space: nowrap; }
    .zones td .input { width: 110px; }
    .zones td:first-child .input { width: 120px; }
    .zones tfoot td { padding-top: 8px; border-top: 1px solid var(--hairline); color: var(--primary); }
    .cmap { display: grid; gap: 12px; padding-top: 16px; border-top: 1px solid var(--hairline); }
    .cmap .h3, .track-video .h3 { font-size: 15px; margin: 0; }
    .track-video { display: grid; gap: 12px; padding-top: 16px; border-top: 1px solid var(--hairline); }
    app-drive-video { max-width: 720px; }
    .zones tfoot td.bad { color: var(--error); }
    .x { border: 0; background: none; color: var(--ink-subtle); cursor: pointer; font-size: 14px; padding: 6px; &:hover { color: var(--error); } }
    .small-note { font-size: 13px; }
    .ok { color: var(--primary); }
    .bad { color: var(--error); }

    .reg { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin: -8px 0 24px; }
    .reg b { color: var(--primary); }
    .reg b.off { color: var(--warning); }
    .flow {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      list-style: none;
      padding: 0;
      margin: 0 0 24px;
      button {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 8px 14px 8px 8px;
        border: 1px solid var(--hairline-strong);
        border-radius: var(--r-pill);
        background: var(--surface-1);
        color: var(--ink-muted);
        font: 500 13px var(--font);
        cursor: pointer;
        transition: border-color var(--fast), color var(--fast);
        &:hover:not(:disabled) { border-color: var(--primary); color: var(--ink); }
        &:disabled { cursor: default; }
      }
      .dot { display: grid; place-items: center; width: 22px; height: 22px; border-radius: 50%; background: var(--surface-3); font-size: 11px; }
      .done button { color: var(--ink); }
      .done .dot { background: var(--primary-soft); color: var(--primary); }
      .now button { border-color: var(--primary); color: var(--ink); box-shadow: 0 0 16px -4px var(--primary-glow); }
      .now .dot { background: var(--primary); color: var(--on-primary); }
    }
  `,
})
export class AdminStage implements OnInit {
  protected readonly mediaUrl = mediaUrl;
  readonly id = input.required<string>();
  protected readonly st = signal<Stage | null>(null);
  protected startLocal = '';
  protected qualDayTwoLocal = '';
  protected splitQualification = false;
  protected battlesLocal = '';
  protected startChanged(v: string) {
    if (!this.qualDayTwoLocal || this.qualDayTwoLocal === plusDay(this.lastStart)) this.qualDayTwoLocal = plusDay(v);
    if (!this.battlesLocal || this.battlesLocal === this.defaultBattles(this.lastStart)) this.battlesLocal = this.defaultBattles(v);
    this.lastStart = v;
  }
  protected setSplitQualification(split: boolean) {
    const oldDefault = this.defaultBattles(this.startLocal);
    this.splitQualification = split;
    if (!this.qualDayTwoLocal) this.qualDayTwoLocal = plusDay(this.startLocal);
    if (!this.battlesLocal || this.battlesLocal === oldDefault) this.battlesLocal = this.defaultBattles(this.startLocal);
  }
  private defaultBattles(start: string) {
    return plusDay(start, this.splitQualification ? daysUntilBattles(start) : 1);
  }
  private lastStart = '';
  protected readonly busy = signal(false);
  protected readonly msg = signal<string | null>(null);
  protected readonly msgOk = signal(false);
  protected readonly crits = CRITS;
  protected readonly flow = STAGE_FLOW;
  protected readonly stageStatus = STAGE_STATUS;
  private readonly version = signal(0); // дёргаем при правке весов, чтобы пересчитать сумму
  protected readonly weightSum = computed(() => {
    this.version();
    const w = this.st()?.weights;
    return w ? CRITS.reduce((s, c) => s + (Number(w[c.key]) || 0), 0) : 0;
  });
  /** суммы баллов зон по критериям — сверяем с весами */
  protected readonly zoneSum = computed(() => {
    this.version();
    const zs = this.st()?.zones ?? [];
    return Object.fromEntries(CRITS.map((c) => [c.key, zs.reduce((s, z) => s + (Number(z[c.key]) || 0), 0)])) as Record<Crit, number>;
  });
  protected readonly zonesOff = computed(() => {
    const st = this.st();
    return !!st?.zones.length && CRITS.some((c) => this.zoneSum()[c.key] !== Number(st.weights[c.key]));
  });
  protected readonly uploading = signal(false);
  protected readonly videoUploading = signal(false);
  protected readonly flowIndex = computed(() => STAGE_FLOW.indexOf(this.st()?.status ?? 'draft'));
  protected readonly waitingForDayTwo = computed(() => betweenQualificationDays(this.st()));
  private readonly router = inject(Router);

  async ngOnInit() {
    const { data, error } = await supabase
      .from('stages')
      .select('id, season_id, ord, title_ru, title_en, description_ru, description_en, track, starts_at, battles_at, qual_day2_at, qualifying_day, qual_day1_done, status, reg_closed, off_air, weights, judges, bracket_size, warmup, twitch_channel, track_map_url, zones, custom_map_name, custom_map_url, custom_map_yandex_url, custom_map_google_url, track_video_url')
      .eq('id', this.id())
      .single();
    if (error) return this.note(error.message, false);
    this.st.set({ ...data, zones: data.zones ?? [] });
    this.startLocal = toLocalInput(data.starts_at);
    this.lastStart = this.startLocal;
    this.splitQualification = !!data.qual_day2_at || (data.status === 'draft' && !data.starts_at && !data.battles_at);
    this.qualDayTwoLocal = toLocalInput(data.qual_day2_at) || plusDay(this.startLocal);
    this.battlesLocal = toLocalInput(data.battles_at) || this.defaultBattles(this.startLocal);
  }

  protected tick() {
    this.version.update((v) => v + 1);
  }

  async save() {
    const st = this.st();
    if (!st) return;
    const starts_at = fromLocalInput(this.startLocal);
    const battles_at = fromLocalInput(this.battlesLocal);
    const qual_day2_at = this.splitQualification ? fromLocalInput(this.qualDayTwoLocal) : null;
    if (this.splitQualification && (!starts_at || !qual_day2_at || !battles_at || starts_at >= qual_day2_at || qual_day2_at >= battles_at)) {
      return this.note('Укажите по порядку даты двух дней квалификации и парных заездов.', false);
    }
    this.busy.set(true);
    const nul = (v: string | null) => v?.trim() || null;
    const { error } = await supabase
      .from('stages')
      .update({
        ord: st.ord,
        title_ru: st.title_ru.trim(),
        title_en: nul(st.title_en),
        description_ru: nul(st.description_ru),
        description_en: nul(st.description_en),
        track: nul(st.track),
        starts_at,
        qual_day2_at,
        battles_at,
        weights: { angle: +st.weights.angle, style: +st.weights.style, line: +st.weights.line },
        judges: st.judges,
        bracket_size: st.bracket_size,
        warmup: st.warmup,
        twitch_channel: nul(st.twitch_channel),
        custom_map_name: nul(st.custom_map_name),
        custom_map_url: nul(st.custom_map_url),
        custom_map_yandex_url: nul(st.custom_map_yandex_url),
        custom_map_google_url: nul(st.custom_map_google_url),
        zones: st.zones
          .filter((z) => z.name?.trim())
          .map((z) => ({ name: z.name.trim(), line: +z.line || 0, angle: +z.angle || 0, style: +z.style || 0 })),
      })
      .eq('id', st.id);
    this.busy.set(false);
    if (error) return this.note(error.code === '23505' ? 'Этап с таким номером в сезоне уже есть.' : error.message, false);
    this.st.set({ ...st, starts_at, battles_at, qual_day2_at });
    this.note('Сохранено', true);
  }

  protected addZone() {
    this.st.update((st) => st && { ...st, zones: [...st.zones, { name: '', line: 0, angle: 0, style: 0 }] });
  }

  protected removeZone(i: number) {
    this.st.update((st) => st && { ...st, zones: st.zones.filter((_, j) => j !== i) });
  }

  /** картинка трассы сохраняется сразу (без кнопки «Сохранить») — как логотипы спонсоров */
  async uploadMap(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    const st = this.st();
    if (!file || !st) return;
    this.uploading.set(true);
    try {
      const blob = await compressImage(file, 2400, 900_000);
      const path = `${st.id}/map.webp`;
      const up = await supabase.storage.from('tracks').upload(path, blob, { upsert: true, cacheControl: '604800', contentType: 'image/webp' });
      if (up.error) throw up.error;
      const url = `${supabase.storage.from('tracks').getPublicUrl(path).data.publicUrl}?v=${Date.now()}`;
      await this.setMap(url);
    } catch (err) {
      this.note((err as Error).message, false);
    } finally {
      this.uploading.set(false);
    }
  }

  async removeMap() {
    if (!confirm('Убрать картинку трассы со страницы этапа?')) return;
    await this.setMap(null);
  }

  private async setMap(url: string | null) {
    const st = this.st();
    if (!st) return;
    const { error } = await supabase.from('stages').update({ track_map_url: url }).eq('id', st.id);
    if (error) return this.note(error.message, false);
    this.st.set({ ...st, track_map_url: url });
    this.note(url ? 'Картинка трассы загружена' : 'Картинка убрана', true);
  }

  async uploadVideo(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    const st = this.st();
    if (!file || !st) return;
    if (!file.name.toLowerCase().endsWith('.mp4') || (file.type && file.type !== 'video/mp4')) return this.note('Выберите видео в формате MP4.', false);
    if (file.size > 50 * 1024 * 1024) return this.note('Размер видео не должен превышать 50 МБ.', false);
    this.videoUploading.set(true);
    try {
      const path = `${st.id}/drive.mp4`;
      const up = await supabase.storage.from('tracks').upload(path, file, { upsert: true, contentType: 'video/mp4' });
      if (up.error) throw up.error;
      const url = `${supabase.storage.from('tracks').getPublicUrl(path).data.publicUrl}?v=${Date.now()}`;
      const { error } = await supabase.from('stages').update({ track_video_url: url }).eq('id', st.id);
      if (error) throw error;
      this.st.set({ ...st, track_video_url: url });
      this.note('Видео загружено', true);
    } catch (err) {
      this.note((err as Error).message, false);
    } finally {
      this.videoUploading.set(false);
    }
  }

  protected blockedStatus(status: Stage['status']) {
    const st = this.st();
    return !!st?.qual_day2_at && (
      (st.qualifying_day !== 2 && STAGE_FLOW.indexOf(status) > STAGE_FLOW.indexOf('qualifying'))
      || (status === 'battles' && this.flowIndex() < STAGE_FLOW.indexOf('battles'))
      || (status === 'finished' && st.status !== 'battles')
    );
  }

  protected async changeQualificationDay(startDayTwo: boolean) {
    const st = this.st();
    if (!st || !confirm(startDayTwo ? 'Начать второй день квалификации и выйти в эфир?' : 'Завершить первый день квалификации и снять этап с эфира? Проверьте очередь и оценки перед завершением.')) return;
    this.busy.set(true);
    const change = startDayTwo ? { qualifying_day: 2, off_air: false } : { qual_day1_done: true, off_air: true };
    const { error } = await supabase.from('stages').update(change).eq('id', st.id);
    this.busy.set(false);
    if (error) return this.note(error.message, false);
    this.st.set({ ...st, ...change });
    this.note(startDayTwo ? 'Второй день квалификации начался' : 'Первый день квалификации завершён', true);
    if (startDayTwo) notify('stage_start', st.id, 2).then(() => notify('groups', st.id, 2));
  }

  async setStatus(status: Stage['status']) {
    const st = this.st();
    if (!st || this.blockedStatus(status)) return;
    if (st.qual_day2_at && status === 'qual_done' && !confirm('Завершить квалификацию по сохранённым результатам обоих дней?')) return;
    // Возврат назад — осознанное действие
    if (STAGE_FLOW.indexOf(status) < this.flowIndex() && !confirm(`Вернуть этап в статус «${STAGE_STATUS[status]}»?`)) return;
    this.busy.set(true);
    // старт квалы или парных — сразу в эфир
    const off_air = status === 'qualifying' || status === 'battles' ? false : st.off_air;
    const { error } = await supabase.from('stages').update({ status, off_air }).eq('id', st.id);
    this.busy.set(false);
    if (error) return this.note(error.message, false);
    this.st.set({ ...st, status, off_air });
    this.note(`Статус: ${STAGE_STATUS[status]}`, true);
    if (status === 'registration') notify('registration', st.id);
    // старт квалы, следом — какая группа едет и какая готовится
    if (status === 'qualifying') notify('stage_start', st.id).then(() => notify('groups', st.id));
    if (status === 'battles') notify('battles_start', st.id);
  }

  protected async announceSchedule() {
    const st = this.st();
    if (!st?.qual_day2_at || !confirm('Отправить в Discord объявление о двух днях квалификации, сохранённое расписание и ссылку на выбор дня?')) return;
    this.busy.set(true);
    const result = await notify('schedule', st.id);
    this.busy.set(false);
    if (!result || result.error || !result.data?.sent) {
      return this.note(result?.data?.skipped ?? result?.error?.message ?? 'Не удалось отправить объявление. Проверьте вебхуки в админке Discord.', false);
    }
    this.note('Объявление о двух днях отправлено в Discord', true);
  }

  /** снять с эфира / вернуть: этап идёт, но LIVE на сайте только когда трансляция есть */
  async toggleAir() {
    const st = this.st();
    if (!st) return;
    const off_air = !st.off_air;
    this.busy.set(true);
    const { error } = await supabase.from('stages').update({ off_air }).eq('id', st.id);
    this.busy.set(false);
    if (error) return this.note(error.message, false);
    this.st.set({ ...st, off_air });
    this.note(off_air ? 'Снято с эфира — у зрителей LIVE пропадёт при обновлении страницы (у открытых — в течение ~4 мин)' : 'В эфире', true);
  }

  /** закрыть / снова открыть запись, статус этапа не меняется */
  async toggleReg() {
    const st = this.st();
    if (!st) return;
    const reg_closed = !st.reg_closed;
    if (reg_closed && !confirm('Закрыть регистрацию? Новые пилоты не смогут записаться (сняться — смогут). Вручную записать можно в «Пилоты и санкции».')) return;
    this.busy.set(true);
    const { error } = await supabase.from('stages').update({ reg_closed }).eq('id', st.id);
    this.busy.set(false);
    if (error) return this.note(error.message, false);
    this.st.set({ ...st, reg_closed });
    this.note(reg_closed ? 'Регистрация закрыта' : 'Регистрация снова открыта', true);
  }

  async remove() {
    const st = this.st();
    if (!st || !confirm(`Удалить «${st.title_ru}»? Это нельзя отменить.`)) return;
    this.busy.set(true);
    const { error } = await supabase.from('stages').delete().eq('id', st.id);
    this.busy.set(false);
    if (error) return this.note(error.message, false);
    this.router.navigate(['/admin/seasons', st.season_id]);
  }

  private note(text: string, ok: boolean) {
    this.msg.set(text);
    this.msgOk.set(ok);
  }
}
