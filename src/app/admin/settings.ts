import { Component, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { supabase } from '../auth';

// Настройки сайта (только организатор): Twitch, регламент RU/EN. Discord — отдельная вкладка (discord.ts)
@Component({
  selector: 'app-admin-settings',
  imports: [FormsModule, RouterLink],
  template: `
    <h1 class="display-md">Настройки</h1>
    <form class="stack" (ngSubmit)="save()">
      <section class="card stack">
        <h2 class="h">Трансляция</h2>
        <label class="field">
          <span class="lbl">Twitch-канал по умолчанию (если у этапа свой не указан)</span>
          <input class="input" name="tw" placeholder="sad_drift_series" [(ngModel)]="twitch" />
        </label>
      </section>

      <section class="card stack" [class.alarm]="emergency">
        <h2 class="h">Аварийный сайт</h2>
        <label class="check"><input type="checkbox" name="em" [(ngModel)]="emergency" /> Включить: зрителям — только трансляция и группы квалификации</label>
        <p class="muted small">
          На случай, если база упала: перезапустите её, включите галочку и сохраните. Сайт почти перестанет обращаться к базе.
          Срабатывает у зрителей при открытии или обновлении страницы. Админка, пульты судей и комментатора, плашка в OBS работают как обычно;
          штаб после входа через Steam видит полный сайт. Не забудьте выключить, когда всё наладится.
        </p>
      </section>

      <section class="card stack">
        <h2 class="h">Мод NeXT</h2>
        <p class="muted small">На этапах с кастомной картой рядом с кнопкой скачивания показывается ссылка на канал с модом NeXT.</p>
        <label class="field">
          <span class="lbl">Discord-канал с модом NeXT (ссылка)</span>
          <input class="input mono" name="nextmod" placeholder="https://discord.gg/… или https://discord.com/channels/…" [(ngModel)]="nextMod" />
        </label>
      </section>

      <section class="card stack">
        <h2 class="h">Регламент</h2>
        <p class="muted small">
          Формат Markdown: <code>## Раздел</code> — заголовок раздела (попадает в оглавление), <code>### Подраздел</code>,
          <code>**жирный**</code>, списки через <code>- </code>, таблицы через <code>|</code>. Результат — на странице <a routerLink="/rules" target="_blank">Регламент</a>.
        </p>
        <label class="field narrow">
          <span class="lbl">Версия</span>
          <input class="input mono" name="ver" [(ngModel)]="version" />
        </label>
        <label class="field">
          <span class="lbl">Регламент (RU)</span>
          <textarea class="input mono doc" name="ru" rows="18" [(ngModel)]="ru"></textarea>
        </label>
        <label class="field">
          <span class="lbl">Регламент (EN, необязательно — иначе показывается RU)</span>
          <textarea class="input mono doc" name="en" rows="12" [(ngModel)]="en"></textarea>
        </label>
      </section>

      <div class="row">
        <button class="btn btn-primary" type="submit" [disabled]="busy()">Сохранить</button>
        @if (msg()) { <span [class]="ok() ? 'ok' : 'bad'">{{ msg() }}</span> }
      </div>
    </form>
  `,
  styles: `
    h1 { margin-bottom: 24px; }
    .stack { display: grid; gap: 16px; }
    form.stack { gap: 24px; }
    .h { font-size: 18px; }
    .field { display: grid; gap: 6px; }
    .narrow { max-width: 200px; }
    .lbl { font-size: 13px; color: var(--ink-muted); }
    .small { font-size: 13px; margin: 0; }
    code { font-family: var(--mono); color: var(--primary); }
    .doc { font-size: 13px; line-height: 1.6; resize: vertical; }
    .row { display: flex; gap: 12px; align-items: center; }
    .check { display: flex; gap: 8px; align-items: center; font-weight: 600; }
    .alarm { border-color: var(--warning); }
    .ok { color: var(--primary); }
    .bad { color: var(--error); }
  `,
})
export class AdminSettings implements OnInit {
  protected twitch = '';
  protected nextMod = '';
  protected emergency = false;
  protected version = '';
  protected ru = '';
  protected en = '';
  protected readonly busy = signal(false);
  protected readonly msg = signal<string | null>(null);
  protected readonly ok = signal(true);

  async ngOnInit() {
    const s = await supabase.from('app_settings').select('twitch_channel, next_mod_url, emergency, regulation_ru, regulation_en, regulation_version').single();
    this.twitch = s.data?.twitch_channel ?? '';
    this.nextMod = s.data?.next_mod_url ?? '';
    this.emergency = s.data?.emergency ?? false;
    this.version = s.data?.regulation_version ?? '';
    this.ru = s.data?.regulation_ru ?? '';
    this.en = s.data?.regulation_en ?? '';
  }

  async save() {
    this.busy.set(true);
    const nul = (v: string) => v.trim() || null;
    const a = await supabase.from('app_settings').update({ twitch_channel: nul(this.twitch), next_mod_url: nul(this.nextMod), emergency: this.emergency, regulation_version: nul(this.version), regulation_ru: nul(this.ru), regulation_en: nul(this.en) }).eq('id', 1).select('id');
    this.busy.set(false);
    // RLS не даёт ошибку, а просто не обновляет строку — проверяем, что строка правда записалась
    const err = a.error?.message ?? (!a.data?.length ? 'База не приняла изменения: сохранять настройки может только организатор (роль «Организатор»).' : null);
    this.msg.set(err ?? 'Сохранено');
    this.ok.set(!err);
  }
}
