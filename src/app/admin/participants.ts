import { CdkDrag, CdkDragDrop, CdkDragHandle, CdkDropList, CdkDropListGroup, moveItemInArray, transferArrayItem } from '@angular/cdk/drag-drop';
import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, DestroyRef, inject, input, isDevMode, OnChanges, OnInit, signal, SimpleChanges } from '@angular/core';
import { supabase } from '../auth';
import { litePoll } from '../lite';
import { notify } from '../notify';
import { assignGroups } from '../scoring/scoring';
import { confirmedFirst, GroupMeta, groupLabel, restoreSpot } from '../groups';
import { canAssignQualificationDay, checkinEnabled, onQualificationDay, qualificationCapacity, QualificationDay, qualificationGroupMeta } from '../qualification';

interface Reg {
  profile_id: string;
  group_no: number | null;
  queue_order: number | null;
  status: string;
  qual_day: number | null;
  created_at: string;
  profile: { nickname: string; start_number: number | null; avatar_url: string | null } | null;
  team: { name: string } | null;
}

const SAVE_CHUNK = 10;
const SAVE_PAUSE_MS = 1000;

// Участники этапа: группы по 10 и очередь квалификации (перетаскиванием)
@Component({
  selector: 'app-admin-participants',
  imports: [CdkDropListGroup, CdkDropList, CdkDrag, CdkDragHandle, NgTemplateOutlet],
  template: `
    <section class="card stack">
      <header class="top">
        <h2 class="h">Участники <span class="count mono">{{ splitSchedule() ? dayCounts()[1] + dayCounts()[2] + withoutDay().length : total() }}</span></h2>
        <button class="btn btn-ghost" (click)="refresh()" [disabled]="busy() || loading()">↻ Обновить</button>
      </header>
      @if (splitSchedule()) {
        <div class="tabs" role="group" aria-label="Дни квалификации">
          @for (d of days; track d) {
            <button type="button" [attr.aria-pressed]="tab() === d" [disabled]="busy() || loading()" (click)="selectDay(d)">
              День {{ d }} <span class="mono">{{ dayCounts()[d] }}/{{ capacity() }}</span>
            </button>
          }
          <button type="button" [attr.aria-pressed]="tab() === 0" [disabled]="busy() || loading()" (click)="selectDay(0)">
            Нераспределённые <span class="mono">{{ withoutDay().length }}</span>
          </button>
        </div>
      }
      @if (msg()) { <span role="status" [class]="ok() ? 'ok' : 'bad'">{{ msg() }}</span> }
      @if (loading()) {
        <p class="subtle">Загрузка участников…</p>
      } @else if (loadFailed()) {
        <p class="bad">Не удалось загрузить участников. Нажмите «Обновить».</p>
      } @else if (tab() === 0) {
        @if (canAssignRemaining() && withoutDay().length) {
          <div class="row"><button type="button" class="btn btn-secondary" (click)="assignRemaining()" [disabled]="busy()">Распределить по дням</button></div>
        }
        <ol>
          @for (r of withoutDay(); track r.profile_id) {
            <li class="pilot pending">
              <span class="num mono">{{ r.profile?.start_number ?? '—' }}</span>
              <span class="who">{{ r.profile?.nickname }}</span>
              @for (d of days; track d) {
                @if (canAssignDay(d)) {
                  <button type="button" class="btn btn-ghost back" (click)="moveToDay(r, d)" [disabled]="busy()">День {{ d }}</button>
                }
              }
              <button class="x" title="Снять с этапа" [disabled]="busy()" (click)="withdraw(r)">✕</button>
            </li>
          } @empty {
            <li class="subtle">Все пилоты распределены по дням.</li>
          }
        </ol>
      } @else {
      <div class="row">
        <button class="btn btn-secondary" (click)="split(false)" [disabled]="busy() || !total()">По 10, по порядку регистрации</button>
        <button class="btn btn-secondary" (click)="split(true)" [disabled]="busy() || !total()">🎲 Перемешать и по 10</button>
        <button class="btn btn-ghost" (click)="addGroup()" [disabled]="busy()">+ Группа</button>
        <button class="btn btn-ghost" (click)="addGroup(true)" [disabled]="busy()" title="Запасная группа для внештатных ситуаций">+ Буфер</button>
      </div>
      @if (canCheckIn()) {
        <div class="checkin">
          <span>Подтвердили участие: <b class="mono">{{ confirmedCount() }}</b> из {{ total() }} · <span class="subtle">{{ checkinNote() }}</span></span>
          @if (manual() && !opened() && !closed()) {
            <button class="btn btn-primary" (click)="openCheckin()" [disabled]="busy()">Открыть подтверждение{{ splitSchedule() ? ' · День ' + day() : '' }}</button>
          } @else {
            <button class="btn btn-primary" (click)="closeAndRebuild()" [disabled]="busy() || !total()">{{ closed() ? 'Перестроить группы ещё раз' : 'Закрыть подтверждение и перестроить группы' }}</button>
          }
        </div>
      }
      <p class="muted small">Тяните за ⠿ в заголовке, чтобы переместить группу вместе с пилотами, или за ⠿ в строке, чтобы изменить порядок выезда или группу пилота. Затем сохраните очередь.</p>

      <!-- содержимое строки пилота: ручка перетаскивания остаётся снаружи, иначе cdkDragHandle не найдёт cdkDrag -->
      <ng-template #row let-r>
        <span class="num mono">{{ r.profile?.start_number ?? '—' }}</span>
        <span class="who"><span class="nick">{{ r.profile?.nickname }}</span>@if (r.status === 'no_show') { <span class="ns">неявка</span> } @else if (discord().get(r.profile_id); as d) { <span class="dc mono subtle" title="Discord">{{ d }}</span> } @else { <span class="nodc">нет Discord</span> }</span>
        @if (r.status === 'no_show' && canRestore()) {
          <button class="btn btn-ghost back" (click)="restore(r)" [disabled]="busy() || dirty()">Вернуть</button>
        } @else {
          <span class="team subtle">{{ r.team?.name ?? '' }}</span>
        }
        @if (canMoveDay()) {
          <button type="button" class="btn btn-ghost back" (click)="moveToDay(r, day() === 1 ? 2 : 1)" [disabled]="busy() || dirty()">В день {{ day() === 1 ? 2 : 1 }}</button>
        }
        <button class="ci" [class.on]="checked().has(r.profile_id)" [attr.aria-pressed]="checked().has(r.profile_id)" [disabled]="busy()" title="Подтвердил участие" aria-label="Подтвердил участие" (click)="toggleCheck(r)">✓</button>
        <button class="x" title="Снять с этапа" [disabled]="busy() || dirty()" (click)="withdraw(r)">✕</button>
      </ng-template>

      <div cdkDropList cdkDropListOrientation="mixed" cdkDropListElementContainer=".groups"
        [cdkDropListDisabled]="busy()" (cdkDropListDropped)="dropGroup($event)">
        <div cdkDropListGroup [cdkDropListGroupDisabled]="busy()">
          @if (unassigned().length) {
            <div class="group pool">
              <h3>Без группы <span class="mono subtle">{{ unassigned().length }}</span></h3>
              <ol cdkDropList [cdkDropListData]="unassigned()" (cdkDropListDropped)="drop($event)">
                @for (r of unassigned(); track r.profile_id) {
                  <li cdkDrag class="pilot" [class.absent]="r.status === 'no_show'">
                    <span cdkDragHandle class="grip" title="Перетащить пилота">⠿</span>
                    <ng-container [ngTemplateOutlet]="row" [ngTemplateOutletContext]="{ $implicit: r }" />
                  </li>
                }
              </ol>
            </div>
          }
          <div class="groups">
            @for (g of groups(); track g; let gi = $index) {
              @let m = meta()[gi];
              <div class="group" cdkDrag [class.buffer]="m?.buffer">
                <h3>
                  <span cdkDragHandle class="grip group-grip" title="Перетащить группу">⠿</span>
                  @if (m?.buffer) {
                    <input class="gname" [disabled]="busy()" [value]="m.name ?? ''" placeholder="Буфер" maxlength="40" aria-label="Название буфера" (input)="rename(gi, $any($event.target).value)" />
                  } @else {
                    <span>{{ label(gi) }}</span>
                  }
                  <span class="gtools">
                    <span class="mono subtle">{{ g.length }}</span>
                    <button class="mv" title="Выше" (click)="moveGroup(gi, -1)" [disabled]="busy() || gi === 0">▲</button>
                    <button class="mv" title="Ниже" (click)="moveGroup(gi, 1)" [disabled]="busy() || gi === groups().length - 1">▼</button>
                    @if (m?.buffer) { <button class="mv" [title]="g.length ? 'Убрать буфер — пилоты станут обычной группой' : 'Убрать буфер'" [disabled]="busy()" (click)="unbuffer(gi)">✕</button> }
                    @else if (!g.length) { <button class="mv" title="Убрать пустую группу" [disabled]="busy()" (click)="removeGroup(gi)">✕</button> }
                  </span>
                </h3>
                <ol cdkDropList [cdkDropListData]="g" (cdkDropListDropped)="drop($event)">
                  @for (r of g; track r.profile_id) {
                    <li cdkDrag class="pilot" [class.absent]="r.status === 'no_show'">
                      <span cdkDragHandle class="grip" title="Перетащить пилота">⠿</span>
                      <ng-container [ngTemplateOutlet]="row" [ngTemplateOutletContext]="{ $implicit: r }" />
                    </li>
                  } @empty {
                    <li class="empty subtle">Перетащите сюда пилотов</li>
                  }
                </ol>
              </div>
            }
          </div>
        </div>
      </div>

      @if (!total()) { <p class="subtle">Пока никто не зарегистрировался.</p> }

      <div class="row" [class.save-bar]="dirty()">
        @if (dirty()) { <span class="small">Очередь изменена</span> }
        <button class="btn btn-primary" (click)="save()" [disabled]="busy() || !dirty()">Сохранить очередь</button>
        @if (dev) {
          <span class="testzone">
            <button class="btn btn-ghost" (click)="testPilots('create')" [disabled]="busy()">+ 24 тестовых пилота</button>
            <button class="btn btn-ghost" (click)="testPilots('create', 100)" [disabled]="busy()">+ 100 тестовых</button>
            <button class="btn btn-ghost" (click)="testPilots('delete')" [disabled]="busy()">Удалить тестовых</button>
          </span>
        }
      </div>
      }
    </section>
  `,
  styles: `
    .stack { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
    .top { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between; }
    .h { font-size: 20px; }
    .count { margin-left: 6px; color: var(--primary); }
    .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .small { font-size: 14px; margin: 0; }
    .groups { display: grid; gap: 16px; grid-template-columns: repeat(auto-fill, minmax(min(100%, 350px), 1fr)); }
    .save-bar { position: sticky; bottom: 10px; padding: 10px 12px; background: var(--surface-1); border: 1px solid var(--primary); border-radius: var(--r-md); z-index: 2; }
    .tabs { display: flex; flex-wrap: wrap; gap: 4px; border-bottom: 1px solid var(--hairline); }
    .tabs button { background: none; border: 0; border-bottom: 2px solid transparent; padding: 12px; font: 600 14px var(--font); color: var(--ink-muted); cursor: pointer; }
    .tabs button[aria-pressed=true] { border-color: var(--primary); color: var(--primary); }
    .tabs button:hover { color: var(--ink); }
    .tabs .mono { margin-left: 6px; font-size: 13px; }
    .pilot.pending { grid-template-columns: 36px minmax(0, 1fr) repeat(3, auto); overflow-wrap: anywhere; }
    .checkin { display: flex; flex-wrap: wrap; gap: 10px 16px; align-items: center; justify-content: space-between; padding: 12px 14px; border: 1px solid var(--primary); border-radius: var(--r-md); background: var(--primary-soft); }
    .checkin b { color: var(--primary); }
    .group {
      min-width: 0; display: flex; flex-direction: column; background: var(--surface-1);
      border: 1px solid var(--hairline-strong);
      border-radius: var(--r-md);
      padding: 12px;
      h3 { font-size: 14px; font-weight: 500; margin: 0 0 10px; display: flex; gap: 8px; align-items: center; justify-content: space-between; }
    }
    .gtools { margin-left: auto; display: flex; gap: 2px; align-items: center; .subtle { margin-right: 6px; } }
    .mv {
      width: 26px; height: 26px; border: 1px solid var(--hairline); border-radius: var(--r-sm); background: none; color: var(--ink-muted); font-size: 11px; cursor: pointer;
      &:hover:not(:disabled) { color: var(--primary); border-color: var(--primary); }
      &:disabled { opacity: 0.3; cursor: default; }
    }
    .buffer { border-style: dashed; border-color: var(--warning); background: color-mix(in srgb, var(--warning) 5%, transparent); }
    .gname { min-width: 0; flex: 1; padding: 4px 8px; border: 1px solid var(--hairline-strong); border-radius: var(--r-sm); background: var(--surface-2); color: var(--warning); font: 600 14px var(--font); }
    .pool { margin-bottom: 16px; border-style: dashed; border-color: var(--primary); }
    ol { flex: 1; align-content: start; list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; min-height: 44px; }
    .pilot {
      display: grid;
      grid-template-columns: 20px 40px minmax(0, 1fr) repeat(4, auto);
      align-items: center;
      gap: 8px;
      padding: 8px 10px;
      border-radius: var(--r-sm);
      background: var(--surface-2);
      font-size: 14px;
    }
    .grip { display: grid; place-items: center; cursor: grab; color: var(--ink-muted); font: 20px/1 var(--font); touch-action: none; user-select: none; min-height: 32px; }
    .group-grip { width: 30px; border-radius: var(--r-sm); color: var(--primary); background: var(--primary-soft); }
    .grip:hover { color: var(--primary); }
    ol.cdk-drop-list-receiving { outline: 1px dashed var(--primary); outline-offset: 3px; border-radius: var(--r-sm); }
    .group.cdk-drag-preview { opacity: .94; max-height: 220px; overflow: hidden; }
    .group:has(.cdk-drop-list-dragging) .empty { display: none; }
    .num { color: var(--primary); }
    .nick { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .team { font-size: 12px; max-width: 64px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    /* ник и под ним Discord */
    .who { display: grid; min-width: 0; line-height: 1.25; }
    .dc, .nodc { font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .nodc { color: var(--warning); }
    .absent { opacity: 0.55; }
    .ns { font-size: 11px; color: var(--warning); }
    .back { padding: 2px 8px; font-size: 12px; }
    .ci { width: 24px; height: 24px; padding: 0; border: 1px solid var(--hairline-strong); border-radius: var(--r-sm); background: none; color: var(--ink-tertiary); cursor: pointer; &.on { border-color: var(--primary); background: var(--primary); color: var(--on-primary); } }
    .x { border: 0; background: none; color: var(--ink-tertiary); cursor: pointer; &:hover { color: var(--error); } }
    .empty { padding: 10px; font-size: 13px; text-align: center; }
    .cdk-drag-preview { box-shadow: 0 8px 24px rgba(0, 0, 0, 0.6), 0 0 0 1px var(--primary); }
    .cdk-drag-placeholder { opacity: 0.3; }
    .cdk-drag-animating, .cdk-drop-list-dragging .pilot:not(.cdk-drag-placeholder) { transition: transform 250ms var(--ease-out); }
    @media (max-width: 600px) {
      .pilot { gap: 4px; padding: 6px 4px; grid-template-columns: 22px 32px minmax(0, 1fr) repeat(4, auto); }
      .team { display: none; }
      .group { padding: 8px; }
      .back { padding: 2px 4px; }
    }
    .testzone { margin-left: auto; display: flex; flex-wrap: wrap; gap: 4px; padding-left: 12px; border-left: 1px dashed var(--warning); }
    .testzone .btn { color: var(--warning); }
    .ok { color: var(--primary); }
    .bad { color: var(--error); }
  `,
})
export class AdminParticipants implements OnInit, OnChanges {
  readonly stageId = input.required<number>();
  readonly splitSchedule = input(false);
  readonly activeDay = input(1);
  readonly stageStatus = input('');
  protected readonly days = [1, 2] as const;
  protected readonly tab = signal<QualificationDay | 0>(1);
  protected readonly day = computed<QualificationDay>(() => this.tab() || 1);
  protected readonly loading = signal(false);
  protected readonly loadFailed = signal(false);
  private loadVersion = 0;
  protected readonly dayCounts = signal({ 1: 0, 2: 0 });
  protected readonly capacity = signal(0);
  protected readonly withoutDay = signal<Reg[]>([]);
  protected readonly canAssignRemaining = computed(() => ['draft', 'registration'].includes(this.status()));
  protected readonly canCheckIn = computed(() => this.status() === 'registration' ||
    (this.splitSchedule() && this.status() === 'qualifying' && this.activeDay() === 1 && this.day() === 2));
  protected canAssignDay(day: QualificationDay) {
    return canAssignQualificationDay({ status: this.status(), qualifying_day: this.activeDay(), qual_day1_done: this.firstDayDone() }, day);
  }
  protected readonly canMoveDay = computed(() => this.splitSchedule() && this.canAssignDay(this.day() === 1 ? 2 : 1));
  protected readonly canRestore = computed(() => !this.splitSchedule() ||
    (this.status() === 'qualifying' && this.activeDay() === this.day() && !(this.day() === 1 && this.firstDayDone())));
  private readonly firstDayDone = signal(false);
  protected readonly unassigned = signal<Reg[]>([]);
  protected readonly groups = signal<Reg[][]>([]);
  /** буфер и название — по позиции группы, параллельно groups */
  protected readonly meta = signal<GroupMeta[]>([]);
  /** ник Discord участника (pilot_contacts) */
  protected readonly discord = signal(new Map<string, string>());
  protected readonly total = signal(0);
  protected readonly status = signal('');
  protected readonly closed = signal(false);
  protected readonly opened = signal(false);
  protected readonly manual = signal(false);
  /** кто нажал «Я буду» или кого отметил админ */
  protected readonly checked = signal(new Set<string>());
  protected readonly confirmedCount = computed(() => [...this.unassigned(), ...this.groups().flat()].filter((r) => r.status === 'registered' && this.checked().has(r.profile_id)).length);
  protected readonly busy = signal(false);
  protected readonly dirty = signal(false);
  protected readonly msg = signal<string | null>(null);
  protected readonly ok = signal(true);
  // shortcut: кнопки тестовых пилотов только на локальном сайте; для пробного этапа на проде — включить там же
  protected readonly dev = isDevMode();

  private readonly destroy = inject(DestroyRef);

  ngOnInit() {
    // только галочки — опрос не трогает группы, которые админ может сейчас перетаскивать
    this.destroy.onDestroy(litePoll(() => this.tab() && !this.loading() && !this.busy() && this.canCheckIn() && this.loadChecks(), 15_000));
  }

  ngOnChanges(changes: SimpleChanges) {
    if (changes['activeDay'] || changes['stageId']) this.tab.set(this.activeDay() === 2 ? 2 : 1);
    if (!this.splitSchedule()) this.tab.set(1);
    void this.load();
  }

  protected refresh() {
    if (!this.dirty() || confirm('Обновить список без сохранения очереди?')) void this.load();
  }

  protected async selectDay(day: QualificationDay | 0) {
    if (day === this.tab() || (this.dirty() && !confirm('Переключить день без сохранения очереди?'))) return;
    this.msg.set(null);
    this.tab.set(day);
    await this.load();
  }

  protected async assignRemaining() {
    if (!confirm('Распределить пилотов без выбранного дня по свободным местам?')) return;
    this.busy.set(true);
    const { data, error } = await supabase.rpc('assign_remaining_qualification_days', { p_stage: this.stageId() });
    this.busy.set(false);
    if (error) return this.note(error.message, false);
    await this.load();
    this.note(`Распределено пилотов: ${data}`, true);
  }

  protected async moveToDay(r: Reg, day: QualificationDay) {
    if (!this.canAssignDay(day) || this.busy() || this.dirty()) return;
    if (r.qual_day && !confirm('Перенести ' + r.profile?.nickname + ' в день ' + day + '? Место в группе и подтверждение сбросятся.')) return;
    if (this.dayCounts()[day] >= this.capacity() && !confirm('Мест на этот день нет. Записать сверх лимита? Доступно только организатору.')) return;
    this.busy.set(true);
    const { error } = await supabase.rpc('move_pilot_qualification_day', { p_stage: this.stageId(), p_pilot: r.profile_id, p_day: day });
    this.busy.set(false);
    if (error) return this.note(error.message, false);
    await this.load();
    this.note(`${r.profile?.nickname ?? 'Пилот'} · День ${day}`, true);
  }

  private async loadChecks() {
    const version = this.loadVersion;
    const { data } = await supabase.from('stage_checkins').select('profile_id').eq('stage_id', this.stageId());
    if (!data || version !== this.loadVersion) return false;
    this.checked.set(new Set(data.map((c) => c.profile_id)));
    return true;
  }

  protected checkinNote() {
    if (this.closed()) return 'закрыто';
    if (!this.manual() && !this.opened()) return 'откроется за час до старта · для ручного открытия нужна миграция 0042';
    return this.opened() ? 'открыто, пилоты нажимают «Я буду»' : 'ещё не открыто';
  }

  protected async openCheckin() {
    const second = this.day() === 2;
    this.busy.set(true);
    const { data, error } = await supabase.from('stages')
      .update(second ? { checkin_open_day2: true } : { checkin_open: true })
      .eq('id', this.stageId()).select('checkin_open, checkin_open_day2').single();
    this.busy.set(false);
    if (error) return this.note(error.message, false);
    this.opened.set(second ? data.checkin_open_day2 : data.checkin_open);
    if (!this.opened()) return this.note('Окно уже закрыто или день начался. Обновите список.', false);
    this.note('Подтверждение открыто. Анонс можно отправить в разделе Discord.', true);
  }

  async toggleCheck(r: Reg) {
    const row = { stage_id: this.stageId(), profile_id: r.profile_id };
    const on = this.checked().has(r.profile_id);
    const { error } = on ? await supabase.from('stage_checkins').delete().match(row) : await supabase.from('stage_checkins').insert(row);
    if (error) return this.note(error.message, false);
    const next = new Set(this.checked());
    if (on) next.delete(r.profile_id);
    else next.add(r.profile_id);
    this.checked.set(next);
  }

  /** Подтвердившие занимают первые группы, остальные — за ними; буферы не меняются */
  async closeAndRebuild() {
    if (this.dirty()) return this.note('Сначала сохраните очередь или нажмите «Обновить»', false);
    if (!(await this.load()) || !this.canCheckIn()) return;
    const pilots = [...this.groups().flat(), ...this.unassigned()].map((r) => r.profile_id);
    if (!pilots.length) return;
    const selectedDay = this.day();
    const { count, error: e0 } = await supabase.from('qual_runs').select('profile_id', { count: 'exact', head: true }).eq('stage_id', this.stageId()).in('profile_id', pilots);
    if (e0) return this.note(e0.message, false);
    if (this.tab() !== selectedDay || this.loading() || this.busy() || this.dirty()) return;
    if (count) return this.note('Уже есть оценки — перестраивать группы нельзя', false);
    if (!confirm(`Закрыть подтверждение и перестроить группы?\n\nПодтвердили: ${this.confirmedCount()} из ${this.total()}. Они займут первые группы, остальные пойдут за ними. Буферы не изменятся. В Discord уйдёт сообщение.`)) return;
    this.busy.set(true);
    const { error } = await supabase.from('stages').update(this.day() === 2 ? { checkin_closed_day2: true } : { checkin_closed: true }).eq('id', this.stageId());
    if (error) {
      this.busy.set(false);
      return this.note(error.message, false);
    }
    if (!(await this.load())) {
      this.busy.set(false);
      return;
    }
    if (!this.closed() || !this.canCheckIn() || this.tab() !== selectedDay) {
      this.busy.set(false);
      return this.note('Состояние этапа изменилось. Проверьте очередь.', false);
    }
    const current = [...this.groups().filter((_, i) => !this.meta()[i]?.buffer).flat(), ...this.unassigned()];
    this.arrange(confirmedFirst(current, (r) => r.status === 'registered' && this.checked().has(r.profile_id)));
    if (!(await this.save())) return;
    notify('groups_ready', this.stageId(), this.day());
    this.note('Группы перестроены. Запрос на отправку в Discord передан.', true);
  }

  async restore(r: Reg) {
    this.busy.set(true);
    const { data: runs, error: e0 } = await supabase.from('qual_runs').select('profile_id, attempt').eq('stage_id', this.stageId());
    if (e0) {
      this.busy.set(false);
      return this.note(e0.message, false);
    }
    const spot = restoreSpot([...this.unassigned(), ...this.groups().flat()], runs ?? [], r.profile_id);
    const { error } = await supabase.from('registrations').update({ status: 'registered', ...spot }).eq('stage_id', this.stageId()).eq('profile_id', r.profile_id);
    this.busy.set(false);
    if (error) return this.note(error.message, false);
    await this.load();
    this.note(`${r.profile?.nickname} возвращён`, true);
  }

  async load() {
    const version = ++this.loadVersion;
    this.loading.set(true);
    try {
      const loaded = await this.loadParticipants(version);
      if (version === this.loadVersion) this.loadFailed.set(!loaded);
      return loaded;
    } finally {
      if (version === this.loadVersion) this.loading.set(false);
    }
  }

  private async loadParticipants(version: number) {
    const { data, error } = await supabase
      .from('registrations')
      .select('profile_id, qual_day, group_no, queue_order, status, created_at, profile:profiles(nickname, start_number, avatar_url), team:teams(name)')
      .eq('stage_id', this.stageId())
      .neq('status', 'withdrawn')
      .order('queue_order', { nullsFirst: false })
      .order('created_at');
    if (error) return this.note(error.message, false);
    const { data: st, error: stageError } = await supabase.from('stages')
      .select('*')
      .eq('id', this.stageId()).single();
    if (version !== this.loadVersion) return false;
    if (stageError) return this.note(stageError.message, false);
    const day = this.day();
    const all = data as unknown as Reg[];
    const registered = all.filter((r) => r.status === 'registered');
    const rows = all.filter((r) => (r.status === 'registered' || r.status === 'no_show') &&
      onQualificationDay(r, !!st.qual_day2_at, day));
    this.withoutDay.set(registered.filter((r) => r.qual_day === null));
    this.dayCounts.set({ 1: registered.filter((r) => r.qual_day === 1).length, 2: registered.filter((r) => r.qual_day === 2).length });
    this.capacity.set(qualificationCapacity(all.length));
    this.status.set(st.status);
    this.firstDayDone.set(st.qual_day1_done);
    this.closed.set(day === 2 ? st.checkin_closed_day2 : st.checkin_closed);
    const flag = day === 2 ? st.checkin_open_day2 : st.checkin_open;
    this.manual.set(typeof flag === 'boolean');
    this.opened.set(checkinEnabled(flag, day === 2 ? st.qual_day2_at : st.starts_at));
    if (!(await this.loadChecks())) return this.note('Не удалось получить подтверждения. Обновите список.', false);
    const { data: dc } = await supabase.from('pilot_contacts').select('profile_id, discord').in('profile_id', all.map((r) => r.profile_id));
    if (version !== this.loadVersion) return false;
    this.discord.set(new Map((dc ?? []).map((c) => [c.profile_id, c.discord])));
    const max = Math.max(0, ...rows.map((r) => r.group_no ?? 0));
    const meta = qualificationGroupMeta(st, day);
    const count = Math.max(max, meta.length);
    this.groups.set(Array.from({ length: count }, (_, g) => rows.filter((r) => r.group_no === g + 1)));
    this.meta.set(Array.from({ length: count }, (_, g) => meta[g] ?? {}));
    this.unassigned.set(rows.filter((r) => !r.group_no));
    this.total.set(rows.filter((r) => r.status === 'registered').length);
    this.dirty.set(false);
    return true;
  }

  /** по 10 раскладываются все, кроме буферов — они остаются как есть, в конце */
  split(shuffle: boolean) {
    const all = [...this.unassigned(), ...this.groups().filter((_, i) => !this.meta()[i]?.buffer).flat()];
    all.sort((a, b) => a.created_at.localeCompare(b.created_at));
    if (shuffle)
      for (let i = all.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1)); // Фишер–Йетс
        [all[i], all[j]] = [all[j], all[i]];
      }
    this.arrange(all);
  }

  /** список → обычные группы по 10, буферы в конце как были */
  private arrange(ordered: Reg[]) {
    const buffers = this.groups().flatMap((g, i) => (this.meta()[i]?.buffer ? [{ g, m: this.meta()[i] }] : []));
    const rows = assignGroups(ordered);
    const count = Math.max(0, ...rows.map((r) => r.group));
    this.groups.set([...Array.from({ length: count }, (_, g) => rows.filter((r) => r.group === g + 1).map((r) => r.item)), ...buffers.map((b) => b.g)]);
    this.meta.set([...Array.from({ length: count }, () => ({})), ...buffers.map((b) => b.m)]);
    this.unassigned.set([]);
    this.dirty.set(true);
  }

  addGroup(buffer = false) {
    this.groups.update((g) => [...g, []]);
    this.meta.update((m) => [...m, buffer ? { buffer: true, name: null } : {}]);
    this.dirty.set(true);
  }

  protected label(gi: number) {
    return groupLabel(gi + 1, this.meta());
  }

  dropGroup(e: CdkDragDrop<unknown>) {
    if (e.isPointerOverContainer) this.reorderGroup(e.previousIndex, e.currentIndex);
  }

  moveGroup(gi: number, dir: -1 | 1) {
    this.reorderGroup(gi, gi + dir);
  }

  private reorderGroup(from: number, to: number) {
    if (this.busy() || from === to || !this.groups()[from] || !this.groups()[to]) return;
    const groups = [...this.groups()];
    const meta = [...this.meta()];
    moveItemInArray(groups, from, to);
    moveItemInArray(meta, from, to);
    this.groups.set(groups);
    this.meta.set(meta);
    this.dirty.set(true);
  }

  removeGroup(gi: number) {
    this.groups.update((g) => g.filter((_, i) => i !== gi));
    this.meta.update((m) => m.filter((_, i) => i !== gi));
    this.dirty.set(true);
  }

  /** убрать буфер: пустой — удаляется, с пилотами — становится обычной группой на том же месте */
  unbuffer(gi: number) {
    if (!this.groups()[gi].length) return this.removeGroup(gi);
    if (!confirm('Убрать буфер? Пилоты из него станут обычной группой (' + groupLabel(gi + 1, this.meta().map((m, i) => (i === gi ? {} : m))) + ').')) return;
    this.meta.update((m) => m.map((x, i) => (i === gi ? {} : x)));
    this.dirty.set(true);
  }

  rename(gi: number, name: string) {
    this.meta.update((m) => m.map((x, i) => (i === gi ? { ...x, name } : x)));
    this.dirty.set(true);
  }

  drop(e: CdkDragDrop<Reg[]>) {
    if (this.busy() || !e.isPointerOverContainer || (e.previousContainer === e.container && e.previousIndex === e.currentIndex)) return;
    if (e.previousContainer === e.container) moveItemInArray(e.container.data, e.previousIndex, e.currentIndex);
    else transferArrayItem(e.previousContainer.data, e.container.data, e.previousIndex, e.currentIndex);
    // новые ссылки, чтобы перерисовались счётчики
    this.groups.update((g) => [...g]);
    this.unassigned.update((u) => [...u]);
    this.dirty.set(true);
  }

  async save(): Promise<boolean> {
    this.busy.set(true);
    // пустые обычные группы выкидываем, пустой буфер оставляем — он может понадобиться по ходу квалы
    const kept = this.groups()
      .map((g, i) => ({ g, m: this.meta()[i] ?? {} }))
      .filter((x) => x.g.length || x.m.buffer);
    const groups = kept.map((x) => x.g);
    const meta: GroupMeta[] = kept.map((x) => (x.m.buffer ? { buffer: true, name: x.m.name?.trim() || null } : {}));
    let queue = 0;
    const rows = [
      ...groups.flatMap((g, gi) => g.map((r) => ({ r, group_no: gi + 1, queue_order: ++queue }))),
      ...this.unassigned().map((r) => ({ r, group_no: null, queue_order: null })),
    ]
      // только изменённые: перезапись всех ~140 строк разом положила базу 2026-10-31 (каждая строка — событие каждому подписчику)
      .filter((x) => x.r.group_no !== x.group_no || x.r.queue_order !== x.queue_order)
      .map((x) => ({ stage_id: this.stageId(), profile_id: x.r.profile_id, group_no: x.group_no, queue_order: x.queue_order }));
    const day = this.day();
    const { error: e1 } = await supabase.from('stages').update(day === 2 ? { group_meta_day2: meta } : { group_meta: meta }).eq('id', this.stageId());
    let error = e1;
    // порциями с паузой: каждая строка — событие каждому открытому пульту, лимит Realtime на Free — 100 сообщений в секунду
    for (let i = 0; !error && i < rows.length; i += SAVE_CHUNK) {
      if (i) {
        this.note(`Сохраняю… ${i} из ${rows.length}`, true);
        await new Promise((r) => setTimeout(r, SAVE_PAUSE_MS));
      }
      const batch = rows.slice(i, i + SAVE_CHUNK);
      ({ error } = this.splitSchedule()
        ? await supabase.rpc('save_qualification_queue', { p_stage: this.stageId(), p_day: day, p_rows: batch })
        : await supabase.from('registrations').upsert(batch));
    }
    this.busy.set(false);
    if (error) {
      this.note(error.message, false);
      return false;
    }
    await this.load();
    this.note('Очередь сохранена', true);
    return true;
  }

  async withdraw(r: Reg) {
    if (!confirm(`Снять ${r.profile?.nickname} с этапа?`)) return;
    const { error } = await supabase
      .from('registrations')
      .update({ status: 'withdrawn', group_no: null, queue_order: null })
      .eq('stage_id', this.stageId())
      .eq('profile_id', r.profile_id);
    if (error) return this.note(error.message, false);
    await this.load();
  }

  async testPilots(action: 'create' | 'delete', count = 24) {
    if (action === 'delete' && !confirm('Удалить всех тестовых пилотов (test-…) со всеми их заездами?')) return;
    this.busy.set(true);
    const { data, error } = await supabase.functions.invoke('test-pilots', { body: { action, stageId: this.stageId(), count } });
    this.busy.set(false);
    if (error) return this.note(error.message, false);
    await this.load();
    this.note(action === 'create' ? `Тестовых пилотов на этапе: ${data.total}` : `Удалено: ${data.deleted}`, true);
  }

  private note(text: string, ok: boolean) {
    this.msg.set(text);
    this.ok.set(ok);
  }
}
