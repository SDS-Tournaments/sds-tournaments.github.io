import { Component, computed, effect, inject, input, OnDestroy, OnInit, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '../auth';
import { batched, litePoll } from '../lite';
import { Fail, qualStandings } from '../scoring/scoring';
import { AdminBattles } from './battles';
import { STAGE_STATUS } from './labels';
import { JudgeLive, Seat } from './judge-live';
import { GroupMeta, groupLabel, groupEndSpot, restoreSpot } from '../groups';
import { notify } from '../notify';
import { betweenQualificationDays, onQualificationDay, QualificationDay, qualificationGroupMeta } from '../qualification';

type Crit = 'angle' | 'style' | 'line';
interface Stage {
  id: number;
  title_ru: string;
  status: string;
  weights: Record<Crit, number>;
  judges: Record<Crit, string>;
  bracket_size: 'auto' | '32' | '16' | '8';
  warmup: boolean;
  group_meta: GroupMeta[];
  group_meta_day2: GroupMeta[];
  starts_at: string | null;
  qual_day2_at: string | null;
  qualifying_day: number;
  qual_day1_done: boolean;
}
interface Reg {
  profile_id: string;
  group_no: number | null;
  queue_order: number | null;
  status: string;
  qual_day: number | null;
  profile: { nickname: string; start_number: number | null; avatar_url: string | null; car: string | null } | null;
}
interface Run {
  profile_id: string;
  attempt: number;
  angle: number | null;
  style: number | null;
  line: number | null;
  spin: boolean;
  fail: Fail | null;
  total: number;
}

const CRITS: { key: Crit; label: string }[] = [
  // порядок как у судей: траектория, угол, стиль
  { key: 'line', label: 'Траектория' },
  { key: 'angle', label: 'Угол' },
  { key: 'style', label: 'Стиль' },
];
const ATTEMPTS = [
  { n: 0, label: 'Прогрев' },
  { n: 1, label: 'Попытка 1' },
  { n: 2, label: 'Попытка 2' },
];

const SEATS: { key: Seat; label: string }[] = [...CRITS, { key: 'none', label: 'Без оценки' }];
const SEAT_LABEL = Object.fromEntries(SEATS.map((s) => [s.key, s.label])) as Record<Seat, string>;

// Пульт судьи — квалификация (spec §5.1). Общий для нескольких судей (0024): каждый ставит свой критерий, главный сохраняет. Только RU.
@Component({
  selector: 'app-admin-judge',
  imports: [FormsModule, RouterLink, AdminBattles],
  providers: [JudgeLive],
  template: `
    @if (stage(); as st) {
      <header class="bar">
        <a [routerLink]="['/admin/stages', st.id]" class="back">← Этап</a>
        <h1>{{ st.title_ru }}</h1>
        <div class="modes" role="tablist">
          <button role="tab" [class.on]="mode() === 'qual'" [attr.aria-selected]="mode() === 'qual'" (click)="mode.set('qual')">Квалификация @if (st.qual_day2_at) { · День {{ activeDay() }} }</button>
          <button role="tab" [class.on]="mode() === 'battles'" [attr.aria-selected]="mode() === 'battles'" (click)="mode.set('battles')">Парные заезды</button>
        </div>
        <span class="badge" [class.off]="st.status !== 'qualifying' && st.status !== 'battles'">{{ statusLabel[st.status] }}</span>
        <span class="live"><i></i>онлайн</span>
        @if (mode() === 'qual') { <button class="btn btn-ghost small" (click)="announce()" [disabled]="busy()" title="Отправить в Discord: какая группа едет и какая готовится. Бот делает это сам, когда на трассу выходит новая группа">📣 Группы в Discord</button> }
      </header>

      @if (st.qual_day2_at && mode() === 'qual') {
        <nav class="day-switch" role="tablist" aria-label="День квалификации">
          @for (day of qualificationDays; track day) {
            <button type="button" role="tab" [class.on]="activeDay() === day" [attr.aria-selected]="activeDay() === day"
              (click)="selectDay(day)">Квалификация · День {{ day }}</button>
          }
        </nav>
        @if (activeDay() !== eventDay()) {
          <p class="warn">Открыт день {{ activeDay() }}. Можно исправлять уже сохранённые оценки. Управление очередью доступно только в текущий день.</p>
        }
      }

      <!-- кто за пультом: место (критерий) и «главный»; список подключённых судей -->
      <div class="crew card">
        <span class="lbl">Я оцениваю</span>
        <div class="seats" role="radiogroup" aria-label="Мой критерий">
          @for (s of seats; track s.key) {
            <button type="button" role="radio" [class.on]="live.seat() === s.key" [attr.aria-checked]="live.seat() === s.key" (click)="live.setSeat(s.key)">{{ s.label }}</button>
          }
        </div>
        <label class="chief"><input type="checkbox" [checked]="live.chief()" (change)="live.setChief($any($event.target).checked)" /> Главный судья <span class="subtle">— сохраняет оценки и решения</span></label>
        <div class="peers">
          @for (p of live.peers(); track $index) {
            <span class="peer" [class.boss]="p.chief">{{ p.chief ? '★ ' : '' }}{{ p.nick }} <span class="subtle">· {{ seatLabel[p.seat] }}</span></span>
          }
        </div>
        @if (live.seatClash()) { <p class="bad small">Два судьи выбрали один критерий — проверьте места</p> }
        @if (!anyChief()) { <p class="warn small">Никто не отметил «Главный судья» — сохранять оценки некому</p> }
        @if (live.error()) { <p class="bad small">{{ live.error() }}</p> }
      </div>

      @if (mode() === 'battles') {
        <app-admin-battles
          [stageId]="st.id"
          [standings]="standings()"
          [pilots]="pilotInfo()"
          [bracketSetting]="st.bracket_size"
          [judges]="st.judges"
          [qualDone]="allQualified()"
          [split]="!!st.qual_day2_at"
          [canBuild]="!st.qual_day2_at || st.status === 'qual_done'"
          [canRebuild]="live.chief() && ['battles', 'qual_done'].includes(st.status) && allQualified()"
          (started)="load()"
        />
      } @else if (waitingForDayTwo()) {
        <p class="warn">Первый день завершён. Начните второй день на <a [routerLink]="['/admin/stages', st.id]">странице этапа</a>.</p>
      } @else {
      @if (st.status !== 'qualifying') {
        <p class="warn">Этап не в статусе «Квалификация» — оценки сохранятся, но зрители увидят их только когда этап начнётся.</p>
      }
      @if (unordered()) {
        <p class="warn">Есть пилоты без группы. Назначьте группу кнопкой ⇄ в очереди или на <a [routerLink]="['/admin/stages', st.id]">странице этапа</a>.</p>
      }

      <dialog #transfer class="transfer" aria-labelledby="transfer-title" (close)="moving.set(null)">
        @if (moving(); as pilot) {
          <h2 class="h" id="transfer-title">Сменить группу</h2>
          <p><span class="mono num">№ {{ pilot.profile?.start_number ?? '—' }}</span> {{ pilot.profile?.nickname }}</p>
          <p class="muted small">@if (st.qual_day2_at) { День {{ activeDay() }} · }{{ gl(pilot.group_no) }}</p>
          <div class="destinations">
            @for (g of destinations(); track g.no) {
              <button type="button" class="destination" [disabled]="g.no === pilot.group_no" [attr.aria-pressed]="destination() === g.no" (click)="destination.set(g.no)">
                <span>{{ gl(g.no) }}</span>
                <span class="mono">{{ g.count }}</span>
              </button>
            }
          </div>
          <p class="small muted">Пилот встанет в конец выбранной группы. Оценки сохранятся.</p>
          <div class="actions">
            <button type="button" class="btn btn-secondary" (click)="transfer.close()">Отмена</button>
            <button type="button" class="btn btn-primary" [disabled]="!destination() || busy()" (click)="confirmMove(transfer)">Перенести</button>
          </div>
        }
      </dialog>

      <div class="panel">
        <!-- Очередь -->
        <aside class="queue card">
          <h2 class="h">Очередь <span class="mono subtle">{{ doneCount() }}/{{ queue().length }}</span></h2>
          <div class="attendance" role="status">
            @if (checkins()) {
              <span><b aria-hidden="true">✓</b> Подтвердили участие</span>
              <span class="mono">{{ confirmedCount() }}/{{ queue().length }}</span>
            } @else if (checkins() === null) {
              <span class="unavailable">Подтверждения недоступны</span>
            } @else {
              Загружаем подтверждения…
            }
          </div>
          <label class="queue-search">
            <input class="input mono" type="search" inputmode="numeric" autocomplete="off"
              aria-label="Найти пилота по стартовому номеру" placeholder="Поиск по номеру"
              [ngModel]="numberSearch()" (ngModelChange)="numberSearch.set($event)" />
          </label>
          <ol>
            @for (r of filteredRows(); track r.profile_id; let i = $index) {
              @if (i === 0 || r.group_no !== filteredRows()[i - 1].group_no) {
                <li class="ghead" [class.buf]="isBuffer(r.group_no)">{{ gl(r.group_no) }}</li>
              }
              <li class="qline">
                @if (r.status === 'no_show') {
                  <div class="qrow absent">
                    <span class="num mono">{{ r.profile?.start_number ?? '—' }}</span>
                    <span class="nick">{{ r.profile?.nickname }}</span>
                    <!-- у главного судьи подпись заменяет кнопка: колонка узкая, иначе ник не виден -->
                    @if (!live.chief()) { <span class="ns">неявка</span> }
                  </div>
                  @if (live.chief() && activeDay() === eventDay()) { <button class="qact back" (click)="restore(r)" [disabled]="busy()" title="Неявка — вернуть в очередь">Вернуть</button> }
                } @else {
                  <button class="qrow" [class.cur]="r.profile_id === current()?.profile_id" [class.done]="isDone(r.profile_id)" (click)="pick(r.profile_id)">
                    <span class="num mono">
                      {{ r.profile?.start_number ?? '—' }}
                      @if (checkins()?.has(r.profile_id)) {
                        <b class="confirmed" role="img" aria-label="Участие подтверждено" title="Участие подтверждено">✓</b>
                      }
                    </span>
                    <span class="nick">{{ r.profile?.nickname }}</span>
                    <span class="dots">
                      @for (a of attempts(); track a.n) {
                        <i [class.on]="hasRun(r.profile_id, a.n)" [class.spin]="runOf(r.profile_id, a.n)?.spin" [title]="a.label"></i>
                      }
                    </span>
                  </button>
                  @if (canTransfer()) {
                    <button class="qact transfer-btn" title="Сменить группу" [attr.aria-label]="'Сменить группу · ' + r.profile?.nickname"
                      [disabled]="busy()" (click)="openMove(transfer, r)">⇄</button>
                  }
                  @if (live.chief() && activeDay() === eventDay() && !ran(r.profile_id)) { <button class="qact" title="Неявка" aria-label="Неявка" (click)="noShow(r)" [disabled]="busy()">✕</button> }
                }
              </li>
            } @empty {
              <li class="queue-empty">{{ numberSearch() ? 'Пилот с таким номером не найден' : 'В очереди пока нет пилотов' }}</li>
            }
          </ol>
        </aside>

        <!-- Текущий пилот -->
        <section class="now card">
          @if (current(); as c) {
            <div class="pilot">
              <span class="plate mono">{{ c.profile?.start_number ?? '—' }}</span>
              <div>
                <p class="eyebrow">{{ gl(c.group_no) }} · в очереди {{ queue().indexOf(c) + 1 }}</p>
                <h2 class="nick-big">{{ c.profile?.nickname }}</h2>
                <p class="subtle car">{{ c.profile?.car ?? '' }}</p>
                @if (warnings().get(c.profile_id); as n) {
                  <p class="warned">⚠ Предупреждений: {{ n }} — повторное нарушение ведёт к дисквалификации</p>
                }
              </div>
            </div>

            <div class="tabs" role="tablist">
              @for (a of attempts(); track a.n) {
                <button role="tab" class="tab" [class.on]="attempt() === a.n" [class.has]="hasRun(c.profile_id, a.n)" [attr.aria-selected]="attempt() === a.n" (click)="pickAttempt(a.n)">
                  {{ a.label }}
                  @if (runOf(c.profile_id, a.n); as r) { <span class="mono">{{ a.n ? (r.spin ? failLabel(r) : r.total) : '✓' }}</span> }
                </button>
              }
            </div>

            @if (attempt() === 0) {
              <div class="warmup">
                <p class="muted">Прогревочный заезд не оценивается — отметьте, что пилот его проехал (или пропустите).</p>
                @if (live.chief()) {
                  <button class="btn btn-primary big" (click)="saveWarmup()" [disabled]="busy()">Прогрев проехал → к попытке 1</button>
                } @else { <p class="muted small">Отмечает главный судья.</p> }
              </div>
            } @else {
              <form class="scores" (ngSubmit)="save(null)">
                @for (c of crits; track c.key) {
                  <label class="score" [class.mine]="live.seat() === c.key">
                    <span class="lbl">{{ c.label }} <span class="subtle">· {{ st.judges[c.key] || 'судья' }}</span>
                      @if (marks()[c.key]) { <span class="tick" title="Балл поставлен">✓</span> } @else { <span class="wait" title="Ждём балл">…</span> }
                    </span>
                    <input class="input mono" type="number" step="0.5" min="0" [max]="st.weights[c.key]" [name]="c.key"
                      [(ngModel)]="form[c.key]" [attr.data-crit]="c.key" (ngModelChange)="typed(c.key)" [readonly]="!live.canEdit(c.key)" />
                    <span class="max mono subtle">из {{ st.weights[c.key] }}</span>
                  </label>
                }
                <div class="total">
                  <span class="lbl">Итог</span>
                  <span class="mono big-total" [class.bad]="overMax() || offGrid()">{{ formTotal() }}</span>
                  @if (offGrid()) { <span class="bad small">Шаг оценки — 0,5</span> }
                </div>
                <div class="actions">
                  @if (live.chief()) {
                    <button class="btn btn-primary big" type="submit" [disabled]="busy() || overMax() || offGrid() || !filled()">Сохранить ⏎</button>
                    @for (f of fails; track f.key) {
                      <button class="btn btn-secondary" type="button" (click)="save(f.key)" [disabled]="busy()" [title]="f.hint">{{ f.label }} (0)</button>
                    }
                  } @else {
                    <p class="muted small">Ваш балл сразу виден всем судьям. Сохраняет оценку главный судья.</p>
                  }
                </div>
              </form>
            }

            @if (live.chief() && activeDay() === eventDay()) {
              <div class="incidents">
                @if (canTransfer()) {
                  <button class="btn btn-secondary transfer-btn" (click)="openMove(transfer, c)" [disabled]="busy()">⇄ Сменить группу</button>
                }
                <button class="btn btn-ghost" (click)="disconnect(c)" [disabled]="busy()">Дисконнект → в конец группы</button>
                @if (!isBuffer(c.group_no)) { <button class="btn btn-ghost" (click)="toBuffer(c)" [disabled]="busy()" title="Например, нужен другой сервер — пилот проедет вместе с буфер-группой">→ В буфер</button> }
                @if (!ran(c.profile_id)) { <button class="btn btn-ghost" (click)="noShow(c)" [disabled]="busy()">Неявка</button> }
                @if (absentGroup().length > 1) { <button class="btn btn-ghost" (click)="noShowGroup()" [disabled]="busy()">Остальные в группе не пришли ({{ absentGroup().length }})</button> }
                <button class="btn btn-ghost danger" (click)="techLoss(c)" [disabled]="busy()">Техпоражение</button>
              </div>
            }
            @if (msg()) { <p [class]="ok() ? 'ok' : 'bad'">{{ msg() }}</p> }
          } @else {
            <div class="finished">
              <h2>Квалификация завершена ✓</h2>
              <p class="muted">Все пилоты проехали. Проверьте таблицу справа и переходите к парным заездам.</p>
            </div>
          }
        </section>

        <!-- Живая таблица -->
        <aside class="table-side card">
          <h2 class="h">Квалификация</h2>
          <table class="table">
            <thead><tr><th>#</th><th>Пилот</th><th class="num">Лучшая</th></tr></thead>
            <tbody>
              @for (row of standings(); track row.id) {
                <tr [class.cut]="row.place === 32">
                  <td class="mono">{{ row.place }}</td>
                  <td>{{ nick(row.id) }}</td>
                  <td class="num">{{ row.best }}</td>
                </tr>
              } @empty {
                <tr><td colspan="3" class="subtle">Пока нет оценок</td></tr>
              }
            </tbody>
          </table>
        </aside>
      </div>
      }
    }
  `,
  styles: `
    :host { display: block; max-width: 1680px; margin: 0 auto; padding: 24px var(--gutter) 64px; }
    .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 16px; margin-bottom: 16px; }
    .back { font-size: 14px; }
    h1 { font-size: 22px; flex: 1; }
    .badge.off { background: var(--surface-3); color: var(--ink-muted); }
    .modes { display: flex; padding: 3px; border: 1px solid var(--hairline-strong); border-radius: var(--r-pill); background: var(--surface-1); }
    .modes button {
      padding: 8px 16px; border: 0; border-radius: var(--r-pill); background: none; color: var(--ink-muted);
      font: 500 14px var(--font); cursor: pointer; transition: background-color var(--base), color var(--fast);
      &.on { background: var(--primary); color: var(--on-primary); }
    }
    .live { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--primary); text-transform: uppercase; letter-spacing: 1px; }
    .live i { width: 8px; height: 8px; border-radius: 50%; background: var(--primary); animation: pulse 2s ease-out infinite; }
    @keyframes pulse { from { box-shadow: 0 0 0 0 var(--primary-glow); } to { box-shadow: 0 0 0 8px transparent; } }
    .warn { color: var(--warning); font-size: 14px; margin: 0 0 12px; }
    .crew { display: flex; flex-wrap: wrap; gap: 10px 16px; align-items: center; padding: 12px 16px; margin-bottom: 16px; }
    .crew .lbl { font-size: 13px; color: var(--ink-muted); }
    .crew p { margin: 0; flex-basis: 100%; }
    .seats { display: flex; padding: 3px; border: 1px solid var(--hairline-strong); border-radius: var(--r-pill); background: var(--surface-1); }
    .seats button {
      padding: 6px 14px; border: 0; border-radius: var(--r-pill); background: none; color: var(--ink-muted);
      font: 500 13px var(--font); cursor: pointer; transition: background-color var(--base), color var(--fast);
      &.on { background: var(--primary); color: var(--on-primary); }
    }
    .chief { display: flex; gap: 6px; align-items: center; font-size: 14px; cursor: pointer; input { accent-color: var(--primary); } }
    .peers { display: flex; flex-wrap: wrap; gap: 6px; margin-left: auto; }
    .peer { padding: 4px 10px; border-radius: var(--r-pill); background: var(--surface-2); font-size: 12px; }
    .peer.boss { box-shadow: inset 0 0 0 1px var(--primary); }
    .small { font-size: 13px; }

    .panel { display: grid; grid-template-columns: 260px 1fr 280px; gap: 16px; align-items: start; }
    @media (max-width: 1200px) { .panel { grid-template-columns: 240px 1fr; } .table-side { grid-column: 1 / -1; } }
    .card { padding: 20px; }
    .h { font-size: 16px; margin-bottom: 12px; display: flex; justify-content: space-between; }

    .day-switch { display: flex; width: fit-content; gap: 4px; padding: 4px; margin: 14px 0; border: 1px solid var(--hairline); border-radius: var(--r-pill); background: var(--surface-1); }
    .day-switch button { border: 0; border-radius: var(--r-pill); padding: 9px 16px; background: transparent; color: var(--ink-muted); font: 500 14px var(--font); cursor: pointer; }
    .day-switch button.on { background: var(--primary); color: var(--surface-1); }
    .attendance { display: flex; justify-content: space-between; align-items: center; color: var(--ink-muted); font-size: 12px; padding-bottom: 10px; border-bottom: 1px solid var(--hairline); }
    .attendance b, .attendance .mono { color: var(--primary); }
    .attendance .unavailable { color: var(--warning); }
    .queue-search { display: block; padding: 10px 0; }
    .queue-search .input { width: 100%; min-height: 38px; padding: 8px 10px; font-size: 13px; }
    .queue-empty { padding: 16px 8px; color: var(--ink-muted); font-size: 12px; }
    .qrow .num { display: flex; align-items: center; justify-content: space-between; }
    .confirmed, .attendance b { font: 700 14px/1 var(--font); }
    .queue ol { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; max-height: 70vh; overflow-y: auto; }
    .qline { display: flex; gap: 4px; align-items: center; }
    .qline .qrow { flex: 1; min-width: 0; }
    .qrow.absent { opacity: 0.5; cursor: default; }
    .ns { font-size: 11px; color: var(--warning); }
    .qact { flex-shrink: 0; min-width: 28px; height: 28px; padding: 0 6px; border: 1px solid var(--hairline); border-radius: var(--r-sm); background: none; color: var(--ink-tertiary); font-size: 12px; cursor: pointer; &:hover:not(:disabled) { color: var(--warning); border-color: var(--warning); } }
    .transfer-btn { color: var(--primary); }
    .qact.transfer-btn { font-size: 16px; }
    .transfer { width: min(460px, 92vw); margin: auto; padding: 22px; background: var(--surface-1); color: var(--ink); border: 1px solid var(--hairline-strong); border-radius: var(--r-md); }
    .transfer::backdrop { background: rgb(0 0 0 / 72%); }
    .transfer p { margin: 6px 0; overflow-wrap: anywhere; }
    .transfer .actions { justify-content: flex-end; margin-top: 20px; }
    .destinations { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-block: 18px; }
    .destination { display: flex; align-items: center; justify-content: space-between; gap: 8px; font: 500 14px var(--font); padding: 12px; text-align: left; overflow-wrap: anywhere; border-radius: var(--r-sm); color: var(--ink); background: var(--surface-2); border: 1px solid var(--hairline-strong); cursor: pointer; }
    .destination .mono { color: var(--ink-muted); }
    .destination:disabled { opacity: .45; cursor: default; }
    .destination:hover:enabled, .destination[aria-pressed=true] { border-color: var(--primary); color: var(--primary); background: var(--primary-soft); }
    .qact.back { color: var(--primary); border-color: var(--primary); }
    .ghead { font-size: 11px; letter-spacing: 1px; text-transform: uppercase; color: var(--ink-subtle); padding: 10px 4px 4px; }
    .qrow {
      width: 100%; display: grid; grid-template-columns: 40px 1fr auto; gap: 6px; align-items: center;
      padding: 7px 8px; border: 1px solid transparent; border-radius: var(--r-sm); background: none; color: var(--ink);
      font: 14px var(--font); text-align: left; cursor: pointer;
      &:hover { background: var(--surface-2); }
      &.cur { border-color: var(--primary); background: var(--primary-soft); }
      &.done { color: var(--ink-subtle); }
    }
    .num { color: var(--primary); }
    .nick { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .dots { display: flex; gap: 3px; }
    .dots i { width: 8px; height: 8px; border-radius: 50%; background: var(--surface-3); }
    .dots i.on { background: var(--primary); }
    .dots i.spin { background: var(--error); }

    .now { display: grid; gap: 20px; }
    .pilot { display: flex; gap: 20px; align-items: center; }
    .plate {
      display: grid; place-items: center; min-width: 96px; height: 72px; padding: 0 12px;
      font-size: 44px; font-weight: 600; font-style: italic; color: var(--ink);
      text-shadow: 2px 2px 0 var(--primary); border: 1px solid var(--primary); border-radius: var(--r-md); background: var(--surface-2);
    }
    .eyebrow { margin: 0; }
    .nick-big { font-size: 32px; margin: 4px 0 2px; }
    .car { margin: 0; font-size: 14px; }
    .warned { margin: 6px 0 0; font-size: 13px; color: var(--warning); }

    .tabs { display: flex; gap: 6px; flex-wrap: wrap; }
    .tab {
      display: flex; gap: 8px; align-items: center; padding: 8px 16px; border: 1px solid var(--hairline-strong);
      border-radius: var(--r-pill); background: var(--surface-1); color: var(--ink-muted); font: 500 14px var(--font); cursor: pointer;
      &.has { color: var(--ink); }
      &.on { border-color: var(--primary); color: var(--primary); box-shadow: 0 0 16px -6px var(--primary-glow); }
    }

    .scores { display: grid; grid-template-columns: repeat(3, 1fr) auto; gap: 12px; align-items: end; }
    @media (max-width: 900px) { .scores { grid-template-columns: 1fr 1fr; } }
    .score { display: grid; gap: 6px; position: relative; }
    .score .input { font-size: 28px; height: 64px; padding-right: 56px; }
    .max { position: absolute; right: 12px; bottom: 22px; font-size: 12px; }
    .lbl { font-size: 13px; color: var(--ink-muted); }
    .score.mine .lbl { color: var(--primary); }
    .score.mine .input { border-color: var(--primary); box-shadow: 0 0 16px -8px var(--primary-glow); }
    .score .input[readonly] { opacity: 0.75; }
    .tick { color: var(--primary); margin-left: 4px; }
    .wait { color: var(--ink-subtle); margin-left: 4px; }
    .total { display: grid; gap: 6px; justify-items: end; }
    .big-total { font-size: 48px; line-height: 64px; color: var(--primary); text-shadow: 0 0 24px var(--primary-glow); }
    .big-total.bad { color: var(--error); text-shadow: none; }
    .actions { grid-column: 1 / -1; display: flex; gap: 12px; flex-wrap: wrap; }
    .big { min-height: 52px; padding: 12px 28px; font-size: 16px; }
    .warmup { display: grid; gap: 12px; justify-items: start; }
    .ghead.buf { color: var(--warning); }
    .incidents .btn { padding-inline: 10px; }
    .incidents { display: flex; gap: 8px; flex-wrap: wrap; padding-top: 16px; border-top: 1px solid var(--hairline); }
    .danger { color: var(--error); }
    .finished { text-align: center; padding: 40px 0; h2 { color: var(--primary); } }

    .table-side .table td, .table-side .table th { padding: 7px 8px; }
    tr.cut td { border-bottom: 2px solid var(--primary); }
    .ok { color: var(--primary); margin: 0; }
    .bad { color: var(--error); margin: 0; }
  `,
})
export class AdminJudge implements OnInit, OnDestroy {
  readonly id = input.required<string>();
  protected readonly stage = signal<Stage | null>(null);
  protected readonly regs = signal<Reg[]>([]);
  protected readonly runs = signal<Run[]>([]);
  protected readonly mode = signal<'qual' | 'battles'>('qual');
  protected readonly pilotInfo = computed(() => new Map(this.regs().map((r) => [r.profile_id, { nickname: r.profile?.nickname ?? '?', start_number: r.profile?.start_number ?? null }])));
  protected readonly live = inject(JudgeLive);
  protected readonly seats = SEATS;
  protected readonly qualificationDays: QualificationDay[] = [1, 2];
  protected readonly seatLabel = SEAT_LABEL;
  protected readonly anyChief = computed(() => this.live.peers().some((p) => p.chief));
  /** общий выбор (judge_live): 'q:<pilot>:<attempt>'; attempt пустой — следующая непроеханная */
  private readonly cursor = computed(() => {
    const t = this.live.target();
    if (!t?.startsWith('q:')) return null;
    const [, pid, a] = t.split(':');
    return { pid, attempt: a ? Number(a) : null };
  });
  /** черновик текущего заезда */
  private readonly runKey = computed(() => {
    const c = this.current();
    return c ? `q:${c.profile_id}:${this.attempt()}` : '';
  });
  protected readonly marks = computed(() => this.live.marksFor(this.runKey()));
  protected readonly busy = signal(false);
  protected readonly msg = signal<string | null>(null);
  protected readonly ok = signal(true);
  protected readonly crits = CRITS;
  /** без прогрева — только зачётные попытки */
  protected readonly attempts = computed(() => (this.stage()?.warmup === false ? ATTEMPTS.slice(1) : ATTEMPTS));
  protected readonly statusLabel = STAGE_STATUS;
  protected form: Record<Crit, number | null> = { angle: null, style: null, line: null };
  private readonly formVersion = signal(0);
  private channel?: RealtimeChannel;
  protected readonly activeDay = signal<QualificationDay>(1);
  protected readonly eventDay = computed<QualificationDay>(() => this.stage()?.qualifying_day === 2 ? 2 : 1);
  protected readonly waitingForDayTwo = computed(() => this.activeDay() === 2 && betweenQualificationDays(this.stage()));
  private readonly dayRegs = computed(() => this.regs().filter((r) => onQualificationDay(r, !!this.stage()?.qual_day2_at, this.activeDay())));
  private readonly groupMeta = computed(() => qualificationGroupMeta(this.stage(), this.activeDay()));
  protected readonly allQualified = computed(() => this.regs().filter((r) => r.status === 'registered').every((r) => this.isDone(r.profile_id)));

  protected readonly queue = computed(() =>
    this.dayRegs()
      .filter((r) => r.status === 'registered')
      .sort((a, b) => (a.queue_order ?? 1e9) - (b.queue_order ?? 1e9)),
  );
  /** очередь для показа: неявки остаются на своих местах серыми */
  protected readonly rows = computed(() =>
    this.dayRegs()
      .filter((r) => r.status === 'registered' || r.status === 'no_show')
      .sort((a, b) => (a.queue_order ?? 1e9) - (b.queue_order ?? 1e9)),
  );
  protected readonly numberSearch = signal('');
  protected readonly filteredRows = computed(() => {
    const query = this.numberSearch().replace(/\D/g, '');
    const rows = this.rows();
    return query ? rows.filter(r => String(r.profile?.start_number ?? '').includes(query)) : rows;
  });
  protected readonly canTransfer = computed(() => this.live.chief() && this.activeDay() === this.eventDay() && !this.waitingForDayTwo() &&
    ['registration', 'qualifying'].includes(this.stage()?.status ?? ''));
  protected readonly moving = signal<Reg | null>(null);
  protected readonly destination = signal<number | null>(null);
  protected readonly destinations = computed(() => {
    const count = Math.max(1, this.groupMeta().length, ...this.rows().map(r => r.group_no ?? 0));
    return Array.from({ length: count }, (_, i) => ({
      no: i + 1, count: this.queue().filter(r => r.group_no === i + 1).length,
    }));
  });

  protected openMove(dialog: HTMLDialogElement, r: Reg) {
    this.moving.set(r);
    this.destination.set(null);
    dialog.showModal();
  }

  protected confirmMove(dialog: HTMLDialogElement) {
    const pilot = this.moving();
    const group = this.destination();
    dialog.close();
    if (!pilot || !group || !this.canTransfer() || this.busy()) return;
    if (!this.destinations().some(g => g.no === group)) return this.note('Список групп изменился. Выберите группу заново.', false);
    void this.moveToGroup(pilot, group);
  }

  /** кто в группе текущего пилота ещё не выезжал */
  protected readonly absentGroup = computed(() => {
    const c = this.current();
    return c ? this.queue().filter((r) => r.group_no === c.group_no && !this.ran(r.profile_id)) : [];
  });
  protected readonly unordered = computed(() => this.queue().some((r) => r.queue_order === null));
  private readonly runMap = computed(() => {
    const m = new Map<string, Map<number, Run>>();
    for (const r of this.runs()) m.set(r.profile_id, (m.get(r.profile_id) ?? new Map()).set(r.attempt, r));
    return m;
  });
  protected readonly current = computed(() => {
    const sel = this.cursor()?.pid;
    return this.queue().find((r) => (sel ? r.profile_id === sel : !this.isDone(r.profile_id))) ?? null;
  });
  protected readonly attempt = computed(() => {
    const c = this.current();
    if (!c) return 1;
    return this.cursor()?.attempt ?? this.attempts().find((a) => !this.hasRun(c.profile_id, a.n))?.n ?? 2;
  });
  protected readonly doneCount = computed(() => this.queue().filter((r) => this.isDone(r.profile_id)).length);
  protected readonly checkins = signal<Set<string> | null | undefined>(undefined);
  protected readonly confirmedCount = computed(() => this.queue().filter(r => this.checkins()?.has(r.profile_id)).length);
  protected readonly standings = computed(() =>
    qualStandings(this.regs().filter((r) => r.status === 'registered').map((r) => ({
      id: r.profile_id, qualDay: r.qual_day, queueOrder: r.queue_order ?? 1e9,
      runs: [...(this.runMap().get(r.profile_id)?.values() ?? [])],
    }))),
  );
  protected readonly formTotal = computed(() => {
    this.formVersion();
    return Math.round(CRITS.reduce((s, c) => s + (Number(this.form[c.key]) || 0), 0) * 100) / 100;
  });
  protected readonly overMax = computed(() => {
    this.formVersion();
    const w = this.stage()?.weights;
    return !!w && CRITS.some((c) => (Number(this.form[c.key]) || 0) > w[c.key]);
  });
  /** оценки ставятся с шагом 0.5 (7, 7.5, 8…) */
  protected readonly offGrid = computed(() => {
    this.formVersion();
    return CRITS.some((c) => !Number.isInteger((Number(this.form[c.key]) || 0) * 2));
  });
  protected readonly filled = computed(() => {
    this.formVersion();
    return CRITS.every((c) => this.form[c.key] !== null && (this.form[c.key] as unknown) !== '');
  });

  constructor() {
    // Сверяем подтверждения при изменении состава дня, без повторного запроса на каждую оценку и перестановку.
    const roster = computed(() => this.queue().map(r => r.profile_id).sort().join(','));
    effect(onCleanup => {
      if (this.mode() !== 'qual' || this.waitingForDayTwo()) return;
      const id = Number(this.id());
      if (!roster()) {
        this.checkins.set(new Set());
        return;
      }
      this.checkins.set(undefined);
      const controller = new AbortController();
      let pending = false;
      const refresh = async () => {
        if (pending) return;
        pending = true;
        const { data } = await supabase.from('stage_checkins').select('profile_id')
          .eq('stage_id', id).abortSignal(controller.signal);
        pending = false;
        if (!controller.signal.aborted) this.checkins.set(data ? new Set(data.map(r => r.profile_id)) : null);
      };
      void refresh();
      const stop = litePoll(refresh, 15_000);
      onCleanup(() => { stop(); controller.abort(); });
    });

    // на трассу вышла новая группа — бот пишет «едет / готовится» (только с пульта главного судьи, чтобы не дублировать)
    let lastGroup: number | null = null;
    let lastDay: QualificationDay | null = null;
    effect(() => {
      const g = this.activeGroup();
      const day = this.stage()?.status === 'qualifying' && !this.waitingForDayTwo() &&
        this.activeDay() === this.eventDay() ? this.activeDay() : null;
      untracked(() => {
        if (!this.loaded) return;
        if (day && day === lastDay && g !== null && g !== lastGroup && this.live.chief() && this.mode() === 'qual') notify('groups', Number(this.id()));
        lastGroup = g;
        lastDay = day;
      });
    });

    // Поля = черновик судей, иначе сохранённая оценка (правка). Баллы с других пультов подставляются сразу,
    // кроме поля, в котором сейчас курсор, — чтобы не стирать то, что судья вводит.
    let lastKey = '';
    effect(() => {
      const key = this.runKey();
      const marks = this.marks();
      untracked(() => {
        const c = this.current();
        const r = c ? this.runOf(c.profile_id, this.attempt()) : undefined;
        const changed = key !== lastKey;
        lastKey = key;
        const focused = (document.activeElement as HTMLElement | null)?.dataset?.['crit'];
        for (const { key: k } of CRITS) {
          if (!changed && focused === k) continue;
          this.form[k] = marks[k] ? marks[k]!.score : (r?.[k] ?? null);
        }
        this.touch();
        if (changed) {
          const seat = this.live.seat();
          setTimeout(() => document.querySelector<HTMLInputElement>(`.scores input[data-crit="${seat}"]`)?.focus());
        }
      });
    });
  }

  /** ввод балла: через 300 мс уходит остальным судьям */
  private readonly timers: Partial<Record<Crit, ReturnType<typeof setTimeout>>> = {};
  protected typed(k: Crit) {
    this.touch();
    if (!this.live.canEdit(k)) return;
    clearTimeout(this.timers[k]);
    const key = this.runKey();
    this.timers[k] = setTimeout(() => this.pushMark(key, k), 300);
  }
  private pushMark(key: string, k: Crit) {
    const v = this.form[k];
    const n = v === null || (v as unknown) === '' ? null : Number(v);
    if (key && (n === null || Number.isFinite(n))) this.live.setMark(key, k, { score: n });
  }

  async ngOnInit() {
    const id = Number(this.id());
    await this.live.start(id);
    await this.load();
    if (this.stage()?.status === 'battles' || this.stage()?.status === 'finished') this.mode.set('battles');
    // Несколько пультов одновременно: любое изменение → перезагрузка (пачка событий — одна)
    const reload = batched(() => this.load());
    this.channel = supabase
      .channel(`judge-${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'qual_runs', filter: `stage_id=eq.${id}` }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'registrations', filter: `stage_id=eq.${id}` }, reload)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'stages', filter: `id=eq.${id}` }, reload)
      .subscribe();
  }

  protected selectDay(day: QualificationDay) {
    this.activeDay.set(day);
    this.daySelected = true;
    this.live.setTarget(null);
    this.msg.set(null);
  }

  ngOnDestroy() {
    if (this.channel) supabase.removeChannel(this.channel);
  }

  protected async load() {
    const id = Number(this.id());
    const [regs, runs, warns, st] = await Promise.all([
      supabase.from('registrations').select('profile_id, qual_day, group_no, queue_order, status, profile:profiles(nickname, start_number, avatar_url, car)').eq('stage_id', id),
      supabase.from('qual_runs').select('profile_id, attempt, angle, style, line, spin, fail, total').eq('stage_id', id),
      supabase.from('sanctions').select('profile_id').eq('type', 'warning'),
      supabase.from('stages').select('id, title_ru, status, weights, judges, bracket_size, warmup, starts_at, qual_day2_at, qualifying_day, qual_day1_done, group_meta, group_meta_day2').eq('id', id).single(),
    ]);
    // названия групп могли поменять на странице участников
    if (st.data) {
      this.stage.set(st.data);
      if (!this.daySelected) this.activeDay.set(st.data.qualifying_day === 2 ? 2 : 1);
    }
    this.regs.set((regs.data ?? []) as unknown as Reg[]);
    this.runs.set(runs.data ?? []);
    const w = new Map<string, number>();
    for (const s of warns.data ?? []) w.set(s.profile_id, (w.get(s.profile_id) ?? 0) + 1);
    this.warnings.set(w);
    this.loaded = true;
  }
  private loaded = false;
  private daySelected = false;

  protected gl(no: number | null) {
    return no === null ? 'Без группы' : groupLabel(no, this.groupMeta());
  }
  protected isBuffer(no: number | null) {
    return !!no && !!this.groupMeta()[no - 1]?.buffer;
  }
  /** группа, которая сейчас на трассе: первая, где есть непроехавшие */
  private readonly activeGroup = computed(() => this.queue().find((r) => !this.isDone(r.profile_id))?.group_no ?? null);

  /** «Едет / готовится» в Discord */
  announce() {
    notify('groups', Number(this.id()));
    this.note('Отправлено в Discord: какая группа едет и какая готовится', true);
  }

  /** Пилот → в буфер (в конец первой буфер-группы; если её нет — создаётся в конце очереди) */
  async toBuffer(c: Reg) {
    const st = this.stage();
    if (!st || !confirm(`${c.profile?.nickname}: перенести в буфер?`)) return;
    const meta = [...this.groupMeta()];
    // Учитываем и группы, где остались только неявки.
    const q = this.rows().filter((r) => r.group_no);
    let buf = meta.findIndex((m) => m?.buffer) + 1;
    this.busy.set(true);
    if (!buf) {
      buf = Math.max(meta.length, ...q.map((r) => r.group_no!)) + 1;
      while (meta.length < buf - 1) meta.push({});
      meta.push({ buffer: true, name: null });
      const groups = this.activeDay() === 2 ? { group_meta_day2: meta } : { group_meta: meta };
      const { error } = await supabase.from('stages').update(groups).eq('id', st.id);
      if (error) {
        this.busy.set(false);
        return this.note(error.message, false);
      }
      this.stage.set({ ...st, ...groups });
    }
    await this.moveToGroup(c, buf);
  }

  private async moveToGroup(pilot: Reg, group: number) {
    this.busy.set(true);
    try {
      const current = this.queue().find(r => r.profile_id === pilot.profile_id);
      if (!current || current.qual_day !== pilot.qual_day || current.group_no !== pilot.group_no ||
        current.queue_order !== pilot.queue_order || group === pilot.group_no) {
        return this.note('Очередь изменилась. Выберите пилота заново.', false);
      }
      const spot = groupEndSpot(this.rows(), pilot.profile_id, group);
      if (!spot) return this.note('Не удалось найти свободное место. Сохраните очередь на странице этапа.', false);
      // Защита от одновременного переноса другим судьёй, снятия или смены дня.
      const query = supabase.from('registrations').update(spot)
        .match({ stage_id: Number(this.id()), profile_id: pilot.profile_id, status: 'registered' });
      for (const key of ['qual_day', 'group_no', 'queue_order'] as const) {
        const value = pilot[key];
        if (value === null) query.is(key, null);
        else query.eq(key, value);
      }
      const { data, error } = await query.select('profile_id').maybeSingle();
      if (error) return this.note(error.message, false);
      if (!data) {
        await this.load();
        return this.note('Очередь изменилась. Проверьте место пилота.', false);
      }

      // Перенос ожидающего в более раннюю группу не должен переключить судей с идущего заезда.
      const active = this.current();
      if (active && active.profile_id !== pilot.profile_id && !this.cursor() &&
        !this.isDone(pilot.profile_id) && spot.queue_order < (active.queue_order ?? Infinity)) {
        this.pick(active.profile_id);
      }
      this.regs.update(rows => rows.map(r => r.profile_id === pilot.profile_id && r.qual_day === pilot.qual_day ? { ...r, ...spot } : r));
      if (this.cursor()?.pid === pilot.profile_id) this.advance();
      this.note(pilot.profile?.nickname + ' → ' + this.gl(group), true);
    } finally {
      this.busy.set(false);
    }
  }

  /** предупреждения пилотов (регламент 1.6: повторное → дисквалификация) */
  protected readonly warnings = signal(new Map<string, number>());

  protected runOf(pid: string, attempt: number) {
    return this.runMap().get(pid)?.get(attempt);
  }
  protected hasRun(pid: string, attempt: number) {
    return !!this.runOf(pid, attempt);
  }
  /** проехал обе зачётные (прогрев на это не влияет — его могли выключить) */
  protected isDone(pid: string) {
    return this.hasRun(pid, 1) && this.hasRun(pid, 2);
  }
  protected nick(pid: string) {
    return this.regs().find((r) => r.profile_id === pid)?.profile?.nickname ?? '?';
  }
  protected touch() {
    this.formVersion.update((v) => v + 1);
  }

  /** выбор пилота / попытки — у всех судей сразу */
  pick(pid: string) {
    this.live.setTarget(`q:${pid}:`);
  }
  pickAttempt(n: number) {
    this.live.setTarget(`q:${this.current()?.profile_id ?? ''}:${n}`);
  }

  /** После сохранения — снова «авто»: следующая попытка или следующий пилот */
  private advance() {
    this.live.setTarget(null);
  }

  private async upsertRun(row: Partial<Run>) {
    const c = this.current();
    if (!c) return false;
    this.busy.set(true);
    const { error } = await supabase
      .from('qual_runs')
      .upsert({ stage_id: Number(this.id()), profile_id: c.profile_id, attempt: this.attempt(), ...row }, { onConflict: 'stage_id,profile_id,attempt' });
    this.busy.set(false);
    if (error) {
      this.note(error.message, false);
      return false;
    }
    await this.load();
    return true;
  }

  async saveWarmup() {
    if (await this.upsertRun({ angle: null, style: null, line: null, spin: false, fail: null })) {
      this.note('Прогрев отмечен', true);
      this.advance();
    }
  }

  /** нулевые попытки: что случилось */
  protected readonly fails: { key: Fail; label: string; hint: string }[] = [
    { key: 'spin', label: 'Спин', hint: 'Развернуло' },
    { key: 'crash', label: 'Авария', hint: 'Разбился об отбойник или стену' },
    { key: 'straight', label: 'Выпрямление', hint: 'Выпрямился, проехал без заноса' },
    { key: 'offtrack', label: 'Вылет', hint: '4 колеса за пределами трассы' },
  ];
  protected failLabel(r: Run) {
    return (this.fails.find((f) => f.key === (r.fail ?? 'spin'))?.label ?? 'Спин').toUpperCase();
  }

  async save(fail: Fail | null) {
    if (!this.live.chief()) {
      const k = this.live.seat();
      if (k !== 'none') {
        clearTimeout(this.timers[k]);
        this.pushMark(this.runKey(), k);
      }
      return;
    }
    const spin = !!fail;
    if (!spin && (this.overMax() || this.offGrid())) return;
    const c = this.current();
    const scores = spin ? { angle: null, style: null, line: null } : { angle: Number(this.form.angle), style: Number(this.form.style), line: Number(this.form.line) };
    const key = this.runKey();
    if (await this.upsertRun({ ...scores, spin, fail })) {
      this.live.clear(key);
      const label = this.fails.find((f) => f.key === fail)?.label.toLowerCase();
      this.note(`${c?.profile?.nickname}: попытка ${this.attempt()} — ${spin ? label + ', 0' : this.formTotal()}`, true);
      this.advance();
    }
  }

  /** Регламент 5.1: перезаезд — в конец очереди, оставшиеся попытки после всех */
  async disconnect(c: Reg) {
    if (!confirm(`${c.profile?.nickname}: дисконнект — переставить в конец его группы?`)) return;
    // пилот встаёт последним в своей группе; остальные пилоты группы сдвигаются на одно место вперёд
    const q = this.queue();
    const group = q.filter((r) => r.group_no === c.group_no);
    const reordered = [...group.filter((r) => r.profile_id !== c.profile_id), c];
    const slots = group.map((r) => r.queue_order ?? 0).sort((x, y) => x - y);
    const changes = reordered.map((r, i) => ({ r, order: slots[i] })).filter(({ r, order }) => r.queue_order !== order);
    this.busy.set(true);
    const results = await Promise.all(
      changes.map(({ r, order }) =>
        supabase.from('registrations').update({ queue_order: order }).match({ stage_id: Number(this.id()), profile_id: r.profile_id }),
      ),
    );
    this.busy.set(false);
    const error = results.find((x) => x.error)?.error;
    if (error) return this.note(error.message, false);
    await this.load();
    this.note(`${c.profile?.nickname} переставлен в конец группы ${c.group_no ?? ''}`, true);
    this.advance();
  }

  /** Дисконнект по вине игрока — без результата в квалификации */
  async techLoss(c: Reg) {
    if (!confirm(`${c.profile?.nickname}: техническое поражение? Пилот выбывает из квалификации.`)) return;
    this.busy.set(true);
    const { error } = await supabase.from('registrations').update({ status: 'dq' }).match({ stage_id: Number(this.id()), profile_id: c.profile_id });
    this.busy.set(false);
    if (error) return this.note(error.message, false);
    await this.load();
    this.note(`${c.profile?.nickname}: техпоражение`, true);
    this.advance();
  }

  /** была ли хоть одна запись заезда, включая прогрев */
  protected ran(pid: string) {
    return !!this.runMap().get(pid)?.size;
  }

  private async markAbsent(list: Reg[]) {
    this.busy.set(true);
    const { error } = await supabase.from('registrations').update({ status: 'no_show' }).eq('stage_id', Number(this.id())).in('profile_id', list.map((r) => r.profile_id));
    this.busy.set(false);
    if (error) return this.note(error.message, false);
    const cur = this.current();
    await this.load();
    this.note(list.length > 1 ? `Неявка: ${list.length} пилотов` : `${list[0].profile?.nickname}: неявка`, true);
    if (cur && list.some((r) => r.profile_id === cur.profile_id)) this.advance();
  }

  noShow(r: Reg) {
    return this.markAbsent([r]);
  }

  noShowGroup() {
    const list = this.absentGroup();
    if (confirm(`Отметить неявку всем, кто ещё не выезжал в этой группе (${list.length})?\n\n${list.map((r) => r.profile?.nickname).join(', ')}`)) return this.markAbsent(list);
    return;
  }

  /** на своё место; если очередь его уже прошла — в конец идущей группы (restoreSpot) */
  async restore(r: Reg) {
    this.busy.set(true);
    const spot = restoreSpot(this.regs(), this.runs(), r.profile_id);
    const { error } = await supabase.from('registrations').update({ status: 'registered', ...spot }).eq('stage_id', Number(this.id())).eq('profile_id', r.profile_id);
    this.busy.set(false);
    if (error) return this.note(error.message, false);
    await this.load();
    this.note(`${r.profile?.nickname} возвращён: ${this.gl(spot.group_no)}`, true);
  }

  private note(text: string, ok: boolean) {
    this.msg.set(text);
    this.ok.set(ok);
  }
}
