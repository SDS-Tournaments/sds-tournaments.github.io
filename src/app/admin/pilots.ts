import { DatePipe } from '@angular/common';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Auth, supabase } from '../auth';
import { canAssignQualificationDay, QualificationDay } from '../qualification';
import { STAGE_STATUS } from './labels';
import { Legacy } from '../scoring/scoring';
import { CARS } from '../catalog';
import { compressImage } from '../image';

interface Pilot {
  id: string;
  steam_id: string;
  nickname: string;
  avatar_url: string | null;
  start_number: number | null;
  role: 'admin' | 'staff' | 'pilot';
  legacy: Legacy | null;
  livery_url: string | null;
  bio_ru: string | null;
  bio_en: string | null;
  car: string | null;
  /** ник / аватар заданы организатором — вход через Steam их не перезаписывает (0023) */
  custom_nickname: boolean;
  custom_avatar: boolean;
}
interface Sanction {
  id: number;
  profile_id: string;
  type: 'warning' | 'dq' | 'ban';
  reason: string;
  created_at: string;
  stage: { title_ru: string } | null;
}

interface SignupStage {
  id: number;
  title_ru: string;
  status: string;
  starts_at: string | null;
  qual_day2_at: string | null;
  qualifying_day: number;
  qual_day1_done: boolean;
}

interface PilotRegistration {
  status: string;
  qual_day: number | null;
}

const TYPE: Record<Sanction['type'], string> = { warning: 'Предупреждение', dq: 'Дисквалификация с этапа', ban: 'Бан на турниры SDS' };

// Пилоты: роли, стартовые номера, санкции (регламент 1.6). Роли и номера меняет admin, санкции выдают admin/staff.
@Component({
  selector: 'app-admin-pilots',
  imports: [FormsModule, RouterLink, DatePipe],
  template: `
    <header class="top">
      <h1 class="display-md">Пилоты и санкции</h1>
      <div class="tools">
        <input class="input search" type="search" placeholder="Ник или номер…" [(ngModel)]="query" (ngModelChange)="q.set($event)" />
        @if (isAdmin()) { <button class="btn btn-ghost danger" (click)="removeAll()" [disabled]="busy()">Удалить всех пилотов</button> }
      </div>
    </header>
    @if (msg()) { <p [class]="ok() ? 'ok' : 'bad'">{{ msg() }}</p> }

    <div class="list">
      @for (p of shown(); track p.id) {
        @let ss = sanctionsOf(p.id);
        <article class="card pilot" [class.banned]="isBanned(p.id)">
          <div class="row">
            @if (p.avatar_url) { <img [src]="p.avatar_url" alt="" width="40" height="40" loading="lazy" decoding="async" /> } @else { <span class="ph">{{ p.nickname[0] }}</span> }
            <a class="nick" [routerLink]="['/pilots', p.steam_id]" target="_blank">{{ p.nickname }}</a>
            @if (discord().get(p.id); as d) { <span class="dc mono" title="Discord">{{ d }}</span> } @else { <span class="badge nodc">нет Discord</span> }
            @if (isBanned(p.id)) { <span class="badge ban">БАН</span> }
            @else if (ss.length) { <span class="badge warn">санкций: {{ ss.length }}</span> }
            <label class="num">№ <input class="input mono" type="number" min="1" max="999" [ngModel]="p.start_number" (change)="setNumber(p, $any($event.target).value)" [disabled]="!isAdmin()" /></label>
            <select class="input role" [ngModel]="p.role" (ngModelChange)="setRole(p, $event)" [disabled]="!isAdmin() || p.id === me()">
              <option value="pilot">Пилот</option>
              <option value="staff">Судья / штаб</option>
              <option value="admin">Организатор</option>
            </select>
            <button class="btn btn-ghost" (click)="open.set(open() === p.id ? null : p.id)">{{ open() === p.id ? 'Скрыть' : 'Санкции' }}</button>
            @if (isAdmin()) { <button class="btn btn-ghost" [disabled]="busy()" (click)="editPilot(p)">{{ editFor() === p.id ? 'Скрыть' : 'Изменить' }}</button> }
            @if (isAdmin()) { <button class="btn btn-ghost" (click)="editLegacy(p)">{{ legacyFor() === p.id ? 'Скрыть' : 'До сайта' }}</button> }
            @if (isAdmin() && p.role === 'pilot') { <button class="btn btn-ghost danger" (click)="remove(p)" [disabled]="busy()" title="Удалить пилота">Удалить</button> }
          </div>

          @if (editFor() === p.id) {
            <div class="edit">
              <form class="ef" (ngSubmit)="saveNick(p)">
                <label>Ник@if (p.custom_nickname) { <span class="subtle"> · задан вручную</span> }
                  <input class="input" name="nick" maxlength="32" required [(ngModel)]="ed.nickname" /></label>
                <button class="btn btn-secondary" type="submit" [disabled]="busy() || !ed.nickname.trim() || ed.nickname.trim() === p.nickname">Сохранить ник</button>
                @if (p.custom_nickname) { <button class="btn btn-ghost" type="button" (click)="steamNick(p)" [disabled]="busy()">Брать ник из Steam</button> }
              </form>
              <form class="ef" (ngSubmit)="saveDiscord(p)">
                <label>Discord<input class="input" name="dc" maxlength="64" [(ngModel)]="ed.discord" /></label>
                <button class="btn btn-secondary" type="submit" [disabled]="busy() || ed.discord.trim().length < 2">Сохранить Discord</button>
              </form>
              <form class="ef" (ngSubmit)="saveCar(p)">
                <label>Машина
                  <select class="input" name="car" [(ngModel)]="ed.car">
                    <option value="">— не указана —</option>
                    @for (c of cars; track c) { <option [value]="c">{{ c }}</option> }
                  </select></label>
                <button class="btn btn-secondary" type="submit" [disabled]="busy() || ed.car === (p.car ?? '')">Сохранить машину</button>
              </form>
              <div class="ef">
                <label class="btn btn-secondary file">{{ p.custom_avatar ? 'Заменить аватар' : 'Загрузить аватар' }}
                  <input type="file" accept="image/png,image/jpeg,image/webp" (change)="uploadAvatar(p, $event)" [disabled]="busy()" /></label>
                @if (p.custom_avatar) { <button class="btn btn-ghost" type="button" (click)="steamAvatar(p)" [disabled]="busy()">Аватар из Steam</button> }
              </div>
              <div class="regs">
                <p class="lbl">Запись на этапы</p>
                @if (registrationNote()) {
                  <span role="status" [class]="ok() ? 'ok' : 'bad'">{{ registrationNote() }}</span>
                }
                @if (regsLoading()) {
                  <span class="subtle">Загрузка записей…</span>
                } @else if (regsError()) {
                  <button class="btn btn-ghost" (click)="loadPilotRegs(p.id)">Повторить загрузку записей</button>
                } @else {
                  @for (s of openStages(); track s.id) {
                    @let reg = regOf(s.id);
                    @let entered = reg?.status === 'registered';
                    <div class="reg">
                      <span>{{ s.title_ru }} <span class="subtle">· {{ stageStatus[s.status] }}</span></span>
                      @if (reg?.status === 'dq') {
                        <span class="badge ban">DQ</span>
                      } @else {
                        @if (reg?.status === 'no_show') { <span class="badge warn">Неявка</span> }
                        @if (s.qual_day2_at) {
                          <div class="day-options" role="group" [attr.aria-label]="'Квалификация · ' + s.title_ru">
                            @for (d of days; track d) {
                              @let selected = entered && reg?.qual_day === d;
                              <button type="button" class="day" [attr.aria-pressed]="selected"
                                [disabled]="busy() || selected || !canAssignDay(s, d)" (click)="register(p, s, d)">
                                <b>{{ selected ? '✓ ' : '' }}День {{ d }}</b>
                                <span class="mono">{{ (d === 1 ? s.starts_at : s.qual_day2_at) | date: 'dd.MM · HH:mm' }}</span>
                                <span>{{ selected ? 'Записан' : !canAssignDay(s, d) ? 'Завершён' : entered && reg?.qual_day ? 'Перенести' : 'Записать' }}</span>
                              </button>
                            }
                          </div>
                        } @else if (entered) {
                          <span class="badge">записан</span>
                        } @else {
                          <button class="btn btn-ghost" (click)="register(p, s)" [disabled]="busy()">Записать</button>
                        }
                        @if (entered) {
                          <button class="btn btn-ghost danger" (click)="unregister(p, s)" [disabled]="busy()">Снять</button>
                        }
                      }
                    </div>
                  } @empty { <p class="subtle">Нет этапов с открытой регистрацией или идущих.</p> }
                }
              </div>
            </div>
          }

          @if (legacyFor() === p.id) {
            <form class="legacy" (ngSubmit)="saveLegacy(p)">
              <p class="muted lh">Статистика до появления сайта — идёт в карточку и «паутинку» вместе с оценками на сайте (пропорционально числу заездов). Пусто или 0 заездов — не учитывается.</p>
              <div class="lg">
                <label>Зачётных заездов<input class="input mono" type="number" min="0" name="runs" [(ngModel)]="lg.runs" /></label>
                <label>Угол, %<input class="input mono" type="number" min="0" max="100" name="angle" [(ngModel)]="lg.angle" /></label>
                <label>Стиль, %<input class="input mono" type="number" min="0" max="100" name="style" [(ngModel)]="lg.style" /></label>
                <label>Траектория, %<input class="input mono" type="number" min="0" max="100" name="line" [(ngModel)]="lg.line" /></label>
                <label>Общий рейтинг (0–100)<input class="input mono" type="number" min="0" max="100" name="overall" [(ngModel)]="lg.overall" /></label>
                <label>Побед на этапах<input class="input mono" type="number" min="0" name="wins" [(ngModel)]="lg.wins" /></label>
              </div>
              <div class="row">
                <button class="btn btn-primary" type="submit" [disabled]="busy()">Сохранить</button>
                <button class="btn btn-ghost" type="button" (click)="clearLegacy(p)" [disabled]="busy() || !p.legacy">Очистить</button>
              </div>
            </form>
          }

          @if (open() === p.id) {
            <div class="mod">
              <p class="lbl">Публичный контент пилота</p>
              <div class="mod-row">
                @if (p.livery_url) { <a [href]="p.livery_url" target="_blank" rel="noopener"><img class="liv" [src]="p.livery_url" alt="Ливрея" /></a> }
                @else { <span class="subtle">Ливреи нет</span> }
                <div class="bio">
                  @if (p.bio_ru || p.bio_en) { <p>{{ p.bio_ru }}</p><p class="subtle">{{ p.bio_en }}</p> } @else { <span class="subtle">Описания нет</span> }
                </div>
              </div>
              @if (isAdmin()) {
                <div class="row">
                  <button class="btn btn-ghost" (click)="dropLivery(p)" [disabled]="busy() || !p.livery_url">Убрать ливрею</button>
                  <button class="btn btn-ghost" (click)="dropBio(p)" [disabled]="busy() || !(p.bio_ru || p.bio_en)">Очистить описание</button>
                  <button class="btn btn-ghost danger" (click)="contentBan(p)" [disabled]="busy() || isBanned(p.id)">Убрать всё и забанить навсегда</button>
                </div>
              }
            </div>
            <div class="sanctions">
              @for (s of ss; track s.id) {
                <div class="s" [class]="s.type">
                  <b>{{ type[s.type] }}</b>
                  <span class="subtle">{{ s.created_at | date: 'dd.MM.yyyy' }}@if (s.stage) { · {{ s.stage.title_ru }} }</span>
                  <p>{{ s.reason }}</p>
                  @if (isAdmin()) { <button class="x" title="Снять санкцию" (click)="removeSanction(s)">✕</button> }
                </div>
              } @empty {
                <p class="subtle">Санкций нет.</p>
              }
              <form class="add" (ngSubmit)="addSanction(p)">
                <select class="input" name="t" [(ngModel)]="form.type">
                  <option value="warning">Предупреждение</option>
                  <option value="dq">Дисквалификация с этапа</option>
                  <option value="ban">Бан на турниры SDS</option>
                </select>
                <select class="input" name="st" [(ngModel)]="form.stageId">
                  <option [ngValue]="null">— без этапа —</option>
                  @for (st of stages(); track st.id) { <option [ngValue]="st.id">{{ st.title_ru }}</option> }
                </select>
                <input class="input reason" name="r" placeholder="Причина (видна штабу)" required [(ngModel)]="form.reason" />
                <button class="btn btn-primary" type="submit" [disabled]="busy() || !form.reason.trim()">Выдать</button>
              </form>
              @if (form.type === 'ban') { <p class="warn">Бан закрывает пилоту регистрацию на все этапы SDS.</p> }
            </div>
          }
        </article>
      }
    </div>
  `,
  styles: `
    .top { display: flex; flex-wrap: wrap; gap: 16px; justify-content: space-between; align-items: center; margin-bottom: 20px; }
    .tools { display: flex; flex-wrap: wrap; gap: 8px; }
    .search { width: min(100%, 300px); }
    .danger { color: var(--error); }
    .list { display: grid; gap: 8px; }
    .pilot { padding: 12px 16px; }
    .pilot.banned { border-color: var(--error); }
    .row { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
    .row img, .ph { width: 40px; height: 40px; border-radius: 50%; flex-shrink: 0; }
    .ph { display: grid; place-items: center; background: var(--surface-3); color: var(--primary); font-weight: 600; }
    .nick { flex: 1; min-width: 120px; color: var(--ink); font-weight: 500; background: none; }
    .dc { font-size: 12px; color: var(--ink-muted); }
    .badge.nodc { background: rgba(245, 185, 66, 0.12); color: var(--warning); }
    .badge.ban { background: rgba(255, 92, 92, 0.15); color: var(--error); }
    .badge.warn { background: rgba(245, 185, 66, 0.15); color: var(--warning); }
    .num { display: flex; gap: 6px; align-items: center; color: var(--ink-subtle); font-size: 13px; input { width: 80px; min-height: 38px; } }
    .role { width: auto; min-height: 38px; }
    .mod { display: grid; gap: 10px; margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--hairline); }
    .mod .lbl { margin: 0; font-size: 12px; letter-spacing: 1px; text-transform: uppercase; color: var(--ink-subtle); }
    .mod-row { display: flex; gap: 16px; align-items: flex-start; }
    .liv { width: 200px; aspect-ratio: 16 / 9; object-fit: cover; border-radius: var(--r-sm); border: 1px solid var(--hairline-strong); }
    .bio { flex: 1; min-width: 0; font-size: 14px; p { margin: 0 0 6px; white-space: pre-wrap; } }
    .sanctions { display: grid; gap: 8px; margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--hairline); }
    .s { position: relative; padding: 10px 40px 10px 14px; border-radius: var(--r-sm); background: var(--surface-2); border-left: 3px solid var(--warning); }
    .s.dq { border-left-color: #ff9d5c; }
    .s.ban { border-left-color: var(--error); }
    .s b { margin-right: 8px; }
    .s p { margin: 4px 0 0; font-size: 14px; color: var(--ink-muted); }
    .x { position: absolute; right: 10px; top: 10px; border: 0; background: none; color: var(--ink-tertiary); cursor: pointer; &:hover { color: var(--error); } }
    .add { display: flex; flex-wrap: wrap; gap: 8px; select { width: auto; } }
    .reason { flex: 1; min-width: 200px; }
    .warn { margin: 0; font-size: 13px; color: var(--warning); }
    .edit { display: grid; gap: 12px; margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--hairline); }
    .ef { display: flex; flex-wrap: wrap; gap: 8px; align-items: end; }
    .ef label:not(.file) { display: grid; gap: 4px; font-size: 12px; color: var(--ink-subtle); min-width: 220px; }
    .file { position: relative; overflow: hidden; input { position: absolute; inset: 0; opacity: 0; cursor: pointer; } }
    .regs { display: grid; gap: 6px; }
    .regs .lbl { margin: 0; font-size: 12px; letter-spacing: 1px; text-transform: uppercase; color: var(--ink-subtle); }
    .reg { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
    .day-options { display: flex; flex-wrap: wrap; gap: 8px; }
    .day { display: grid; text-align: left; gap: 4px; padding: 10px 12px; border: 1px solid var(--hairline-strong); border-radius: var(--r-md); color: var(--ink); background: var(--surface-2); cursor: pointer; font: 14px var(--font); }
    .day span { font-size: 12px; color: var(--primary); }
    .day .mono { color: var(--ink-muted); }
    .day:hover:enabled, .day[aria-pressed=true] { border-color: var(--primary); background: var(--primary-soft); }
    .day:disabled { cursor: default; }
    .day:disabled[aria-pressed=false] { opacity: .55; }
    .legacy { display: grid; gap: 12px; margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--hairline); }
    .lh { margin: 0; font-size: 13px; }
    .lg { display: grid; gap: 10px; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }
    .lg label { display: grid; gap: 4px; font-size: 12px; color: var(--ink-subtle); }
    .ok { color: var(--primary); }
    .bad { color: var(--error); }
  `,
})
export class AdminPilots implements OnInit {
  private readonly auth = inject(Auth);
  protected readonly isAdmin = computed(() => this.auth.profile()?.role === 'admin');
  protected readonly me = computed(() => this.auth.profile()?.id);
  protected readonly pilots = signal<Pilot[]>([]);
  protected readonly sanctions = signal<Sanction[]>([]);
  /** ник Discord пилота (pilot_contacts) */
  protected readonly discord = signal(new Map<string, string>());
  protected readonly stages = signal<SignupStage[]>([]);
  /** записать вручную можно на этап с регистрацией или уже идущий (до парных) */
  protected readonly openStages = computed(() => this.stages().filter((s) => ['registration', 'qualifying', 'qual_done'].includes(s.status)));
  protected readonly stageStatus = STAGE_STATUS;
  protected readonly cars = CARS;
  protected readonly open = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly msg = signal<string | null>(null);
  protected readonly ok = signal(true);
  protected readonly type = TYPE;
  protected query = '';
  protected readonly q = signal('');
  protected form: { type: Sanction['type']; stageId: number | null; reason: string } = { type: 'warning', stageId: null, reason: '' };
  protected readonly shown = computed(() => {
    const q = this.q().trim().toLowerCase();
    return q ? this.pilots().filter((p) => p.nickname.toLowerCase().includes(q) || (this.discord().get(p.id) ?? '').toLowerCase().includes(q) || String(p.start_number ?? '').startsWith(q)) : this.pilots();
  });

  async ngOnInit() {
    await this.load();
  }

  private async load() {
    const [p, s, st, dc] = await Promise.all([
      supabase.from('profiles').select('*').order('nickname'),
      supabase.from('sanctions').select('id, profile_id, type, reason, created_at, stage:stages(title_ru)').order('created_at', { ascending: false }),
      supabase.from('stages').select('id, title_ru, status, starts_at, qual_day2_at, qualifying_day, qual_day1_done').order('id', { ascending: false }),
      supabase.from('pilot_contacts').select('profile_id, discord'),
    ]);
    this.discord.set(new Map((dc.data ?? []).map((c) => [c.profile_id, c.discord])));
    this.pilots.set((p.data ?? []) as Pilot[]);
    this.sanctions.set((s.data ?? []) as unknown as Sanction[]);
    this.stages.set(st.data ?? []);
  }

  protected sanctionsOf(id: string) {
    return this.sanctions().filter((s) => s.profile_id === id);
  }
  protected isBanned(id: string) {
    return this.sanctions().some((s) => s.profile_id === id && s.type === 'ban');
  }

  private async run(q: PromiseLike<{ error: { message: string; code?: string } | null }>, done: string) {
    this.busy.set(true);
    const { error } = await q;
    this.busy.set(false);
    this.msg.set(error ? (error.code === '23505' ? 'Этот номер уже занят другим пилотом' : error.message) : done);
    this.ok.set(!error);
    await this.load();
    return !error;
  }

  setRole(p: Pilot, role: Pilot['role']) {
    if (!confirm(`${p.nickname}: сменить роль на «${{ pilot: 'Пилот', staff: 'Судья / штаб', admin: 'Организатор' }[role]}»?`)) return this.load();
    return this.run(supabase.from('profiles').update({ role }).eq('id', p.id), `${p.nickname}: роль изменена`);
  }

  setNumber(p: Pilot, value: string) {
    const n = value === '' ? null : Number(value);
    return this.run(supabase.from('profiles').update({ start_number: n }).eq('id', p.id), `${p.nickname}: номер ${n ?? 'снят'}`);
  }

  async addSanction(p: Pilot) {
    if (this.form.type === 'ban' && !confirm(`Забанить ${p.nickname} на всех турнирах SDS?`)) return;
    const ok = await this.run(
      supabase.from('sanctions').insert({ profile_id: p.id, stage_id: this.form.stageId, type: this.form.type, reason: this.form.reason.trim() }),
      `${p.nickname}: ${TYPE[this.form.type].toLowerCase()}`,
    );
    if (ok) this.form = { type: 'warning', stageId: null, reason: '' };
  }

  /** Удаление аккаунта (edge-функция test-pilots): уходят профиль, заявки, оценки, результаты и санкции */
  private async invoke(body: object, done: (d: { deleted: number }) => string) {
    this.busy.set(true);
    const { data, error } = await supabase.functions.invoke('test-pilots', { body });
    this.busy.set(false);
    // текст ошибки функции лежит в теле ответа
    const msg = error ? ((await error.context?.json?.().catch(() => null))?.error ?? error.message) : done(data);
    this.msg.set(msg);
    this.ok.set(!error);
    await this.load();
  }

  remove(p: Pilot) {
    const banned = this.isBanned(p.id) ? '\nВнимание: у пилота бан — после удаления он сможет зайти заново уже без бана.' : '';
    if (!confirm(`Удалить пилота ${p.nickname} навсегда?\nПропадут его профиль, номер, заявки, оценки, результаты и санкции. Отменить нельзя.${banned}`)) return;
    return this.invoke({ action: 'remove', profileId: p.id }, () => `${p.nickname} удалён`);
  }

  removeAll() {
    const n = this.pilots().filter((p) => p.role === 'pilot').length;
    const typed = prompt(`Удалить ВСЕХ пилотов (${n})? Штаб и организаторы останутся.\nПропадут профили, номера, заявки, оценки, результаты и санкции. Отменить нельзя.\n\nЧтобы подтвердить, введите УДАЛИТЬ`);
    if (typed?.trim().toUpperCase() !== 'УДАЛИТЬ') return;
    return this.invoke({ action: 'remove-all' }, (d) => `Удалено пилотов: ${d.deleted}`);
  }

  // ── правка пилота: ник, Discord, машина, аватар, запись на этап ──
  protected readonly editFor = signal<string | null>(null);
  protected ed = { nickname: '', discord: '', car: '' };
  protected readonly days = [1, 2] as const;
  protected readonly canAssignDay = canAssignQualificationDay;
  protected readonly registrationNote = signal('');
  protected readonly regsLoading = signal(false);
  protected readonly regsError = signal(false);
  private readonly pilotRegs = signal(new Map<number, PilotRegistration>());
  protected regOf(stageId: number) {
    return this.pilotRegs().get(stageId);
  }

  async editPilot(p: Pilot) {
    if (this.editFor() === p.id) return this.editFor.set(null);
    this.ed = { nickname: p.nickname, discord: this.discord().get(p.id) ?? '', car: p.car ?? '' };
    this.registrationNote.set('');
    this.editFor.set(p.id);
    await this.loadPilotRegs(p.id);
  }
  protected async loadPilotRegs(id: string) {
    if (this.editFor() !== id) return;
    this.regsLoading.set(true);
    const { data, error } = await supabase.from('registrations').select('stage_id, status, qual_day').eq('profile_id', id);
    if (this.editFor() !== id) return;
    this.regsLoading.set(false);
    this.regsError.set(!!error);
    this.pilotRegs.set(new Map((data ?? []).map((r) => [r.stage_id, r])));
  }

  saveNick(p: Pilot) {
    const nickname = this.ed.nickname.trim();
    return this.run(supabase.from('profiles').update({ nickname, custom_nickname: true }).eq('id', p.id), `${p.nickname} → ${nickname}`);
  }
  steamNick(p: Pilot) {
    return this.run(supabase.from('profiles').update({ custom_nickname: false }).eq('id', p.id), `${p.nickname}: ник обновится из Steam при следующем входе пилота`);
  }
  saveDiscord(p: Pilot) {
    const discord = this.ed.discord.trim();
    return this.run(supabase.from('pilot_contacts').upsert({ profile_id: p.id, discord, updated_at: new Date().toISOString() }), `${p.nickname}: Discord ${discord}`);
  }
  saveCar(p: Pilot) {
    return this.run(supabase.from('profiles').update({ car: this.ed.car || null }).eq('id', p.id), `${p.nickname}: машина ${this.ed.car || 'не указана'}`);
  }

  async uploadAvatar(p: Pilot, e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.busy.set(true);
    try {
      const blob = await compressImage(file, 256, 100_000);
      const path = `${p.id}/avatar.webp`;
      const { error } = await supabase.storage.from('avatars').upload(path, blob, { upsert: true, contentType: 'image/webp' });
      if (error) throw error;
      const url = `${supabase.storage.from('avatars').getPublicUrl(path).data.publicUrl}?v=${Date.now()}`;
      await this.run(supabase.from('profiles').update({ avatar_url: url, custom_avatar: true }).eq('id', p.id), `${p.nickname}: аватар заменён`);
    } catch (err) {
      this.busy.set(false);
      this.msg.set((err as Error).message ?? 'Не удалось загрузить картинку');
      this.ok.set(false);
    }
  }
  async steamAvatar(p: Pilot) {
    if (!confirm(`${p.nickname}: вернуть аватар из Steam? Он обновится при следующем входе пилота.`)) return;
    await supabase.storage.from('avatars').remove([`${p.id}/avatar.webp`]);
    await this.run(supabase.from('profiles').update({ custom_avatar: false }).eq('id', p.id), `${p.nickname}: аватар обновится из Steam при следующем входе`);
  }

  /** штаб записывает без проверок Steam / номера / Discord (prepare_registration) */
  async register(p: Pilot, s: SignupStage, day: QualificationDay | null = null) {
    const reg = this.regOf(s.id);
    if (this.busy() || this.regsLoading() || this.regsError() || reg?.status === 'dq') return;
    if (s.qual_day2_at && (!day || !canAssignQualificationDay(s, day))) return;
    if (reg?.status === 'registered' && reg.qual_day === day) return;
    if (!p.start_number && !confirm('У ' + p.nickname + ' нет стартового номера. Всё равно записать?')) return;
    if (reg?.qual_day && reg.qual_day !== day &&
      !confirm('Перенести ' + p.nickname + ' в день ' + day + '? Место в группе и подтверждение участия сбросятся.')) return;
    const key = { stage_id: s.id, profile_id: p.id };
    const values = { status: 'registered', qual_day: day };
    const table = supabase.from('registrations');
    let query;
    if (reg) {
      // Не перезаписываем более свежую запись другого организатора или самого пилота.
      const update = table.update(values).match(key).eq('status', reg.status);
      query = reg.qual_day === null ? update.is('qual_day', null) : update.eq('qual_day', reg.qual_day);
    } else {
      query = table.insert({ ...key, ...values });
    }
    this.busy.set(true);
    const { data, error } = await query.select('stage_id').maybeSingle();
    this.ok.set(!!data && !error);
    this.registrationNote.set(error?.code === '23505' || (!error && !data) ? 'Запись изменилась. Проверьте день ещё раз.' :
      error?.message ?? p.nickname + ' записан на «' + s.title_ru + '»' + (day ? ', день ' + day : '') + '. Проверьте группу на странице этапа.');
    await this.loadPilotRegs(p.id);
    this.busy.set(false);
  }
  async unregister(p: Pilot, s: { id: number; title_ru: string }) {
    this.registrationNote.set('');
    if (!confirm(`Снять ${p.nickname} с этапа «${s.title_ru}»?`)) return;
    await this.run(
      supabase.from('registrations').update({ status: 'withdrawn', group_no: null, queue_order: null }).match({ stage_id: s.id, profile_id: p.id }),
      `${p.nickname} снят с «${s.title_ru}»`,
    );
    await this.loadPilotRegs(p.id);
  }

  protected readonly legacyFor = signal<string | null>(null);
  protected lg: Legacy = {};

  editLegacy(p: Pilot) {
    if (this.legacyFor() === p.id) return this.legacyFor.set(null);
    this.lg = { ...p.legacy };
    this.legacyFor.set(p.id);
  }

  saveLegacy(p: Pilot) {
    const n = (v: unknown, max = Infinity) => (v === null || v === undefined || v === '' ? null : Math.min(max, Math.max(0, Math.round(Number(v)))));
    const lg: Legacy = { runs: n(this.lg.runs), angle: n(this.lg.angle, 100), style: n(this.lg.style, 100), line: n(this.lg.line, 100), overall: n(this.lg.overall, 100), wins: n(this.lg.wins) };
    const empty = Object.values(lg).every((v) => !v);
    return this.run(supabase.from('profiles').update({ legacy: empty ? null : lg }).eq('id', p.id), `${p.nickname}: данные до сайта сохранены`);
  }

  clearLegacy(p: Pilot) {
    if (!confirm(`Очистить данные до сайта у ${p.nickname}?`)) return;
    this.lg = {};
    return this.run(supabase.from('profiles').update({ legacy: null }).eq('id', p.id), `${p.nickname}: данные до сайта очищены`);
  }

  /** Ливрея: убрать файл из хранилища и ссылку из профиля */
  private async wipeLivery(p: Pilot) {
    await supabase.storage.from('liveries').remove([`${p.id}/livery.webp`]);
    return supabase.from('profiles').update({ livery_url: null }).eq('id', p.id);
  }

  async dropLivery(p: Pilot) {
    if (!confirm(`Убрать ливрею у ${p.nickname}?`)) return;
    await this.run(this.wipeLivery(p), `${p.nickname}: ливрея убрана`);
  }

  dropBio(p: Pilot) {
    if (!confirm(`Очистить описание у ${p.nickname}?`)) return;
    return this.run(supabase.from('profiles').update({ bio_ru: null, bio_en: null }).eq('id', p.id), `${p.nickname}: описание очищено`);
  }

  /** Недопустимый контент: всё публичное пилота убирается, бан навсегда (регистрация на этапы закрыта) */
  async contentBan(p: Pilot) {
    if (!confirm(`${p.nickname}: убрать ливрею и описание и выдать пожизненный бан за недопустимый контент?`)) return;
    this.busy.set(true);
    await this.wipeLivery(p);
    await supabase.from('profiles').update({ bio_ru: null, bio_en: null }).eq('id', p.id);
    // логотип команды капитана тоже убираем — он публичный
    const { data: team } = await supabase.from('teams').select('id, logo_url').eq('captain_id', p.id).maybeSingle();
    if (team?.logo_url) {
      await supabase.storage.from('team-logos').remove([`${team.id}/logo.webp`]);
      await supabase.from('teams').update({ logo_url: null }).eq('id', team.id);
    }
    await this.run(
      supabase.from('sanctions').insert({ profile_id: p.id, type: 'ban', reason: 'Недопустимый контент (ливрея / описание / логотип) — пожизненный бан' }),
      `${p.nickname}: контент убран, пожизненный бан`,
    );
  }

  removeSanction(s: Sanction) {
    if (!confirm(`Снять санкцию «${TYPE[s.type]}»?`)) return;
    return this.run(supabase.from('sanctions').delete().eq('id', s.id), 'Санкция снята');
  }
}
