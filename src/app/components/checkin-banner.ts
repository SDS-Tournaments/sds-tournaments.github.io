import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { Checkins } from '../checkins';

@Component({
  selector: 'app-checkin-banner',
  imports: [TranslocoPipe],
  template: `
    @if (stage(); as s) {
      <div class="box" [class.ok]="s.done" role="status">
        @if (s.done) {
          <p class="t">✓ {{ 'checkin.done' | transloco: { stage: name() } }}</p>
          <button type="button" class="btn btn-ghost" (click)="checkins.set(s, false)" [disabled]="checkins.busy()">{{ 'checkin.cancel' | transloco }}</button>
        } @else {
          <div>
            <p class="t">{{ 'checkin.title' | transloco: { stage: name() } }}</p>
            <p class="d">{{ 'checkin.text' | transloco }}</p>
          </div>
          <button type="button" class="btn btn-primary" (click)="checkins.set(s, true)" [disabled]="checkins.busy()">{{ 'checkin.yes' | transloco }}</button>
        }
        @if (checkins.failed() === s.id) { <p class="bad">{{ 'checkin.error' | transloco }}</p> }
      </div>
    }
  `,
  styles: `
    /* внизу экрана: шапка фиксированная и закрыла бы плашку наверху, а так она видна на любой странице при любой прокрутке */
    .box { position: fixed; z-index: 90; left: 16px; right: 16px; bottom: 16px; max-width: 680px; margin-inline: auto; display: flex; flex-wrap: wrap; gap: 12px 20px; align-items: center; justify-content: space-between; padding: 14px 18px; border-radius: var(--r-md);
      border: 1px solid var(--warning); background: color-mix(in srgb, var(--warning) 14%, var(--surface-1)); box-shadow: 0 12px 40px rgba(0, 0, 0, 0.6); }
    .box.ok { border-color: var(--primary); background: color-mix(in srgb, var(--primary) 12%, var(--surface-1)); }
    .box > div { flex: 1 1 280px; }
    .t { margin: 0; font-weight: 600; color: var(--ink); }
    .d { margin: 2px 0 0; font-size: 14px; color: var(--ink-muted); }
    .bad { flex-basis: 100%; margin: 0; font-size: 14px; color: var(--error); }
  `,
})
export class CheckinBanner {
  protected readonly checkins = inject(Checkins);
  protected readonly stage = computed(() => this.checkins.entries().find((entry) => entry.open));
  private readonly t = inject(TranslocoService);
  private readonly lang = toSignal(this.t.langChanges$, { initialValue: this.t.getActiveLang() });
  protected readonly name = computed(() => {
    const s = this.stage();
    const title = (this.lang() === 'en' && s?.title_en) || s?.title_ru || '';
    return s?.qual_day2_at ? `${title} · ${this.t.translate(s.day === 2 ? 'stage.qualDayTwo' : 'stage.qualDayOne')}` : title;
  });
}
