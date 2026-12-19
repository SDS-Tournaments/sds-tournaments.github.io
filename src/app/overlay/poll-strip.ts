import { Component, input } from '@angular/core';
import type { OverlayText } from './state';

export interface PollView {
  total: number;
  options: { k: string; label: string; pct: number }[];
  /** правильный вариант (только в показе итога после закрытия) */
  correct: string | null;
  guessed: number;
}

@Component({
  selector: 'app-poll-strip',
  styleUrl: './poll-strip.scss',
  template: `
    @let v = view();
    <span class="ps-label">
      @if (v.correct) { {{ t().pollGuessed }}: <b>{{ v.guessed }}%</b> } @else { {{ t().pollTitle }} · {{ t().pollHint }} }
    </span>
    <div class="ps-row">
      @let lp = revealX() ?? (v.total ? v.options[0].pct : 50);
      <span class="ps-v" [class.hit]="v.correct === 'leader'" [class.dim]="v.correct && v.correct !== 'leader'">{{ revealX() !== null ? round(lp) : v.options[0].pct }}%</span>
      <span class="ps-bar" [class.empty]="!v.total" [style.--x0.%]="lp">
        <span class="l" [class.hit]="v.correct === 'leader'" [class.dim]="v.correct && v.correct !== 'leader'" [style.--heat.%]="lp" [style.--p]="lp"></span>
        <span class="r" [class.hit]="v.correct === 'chaser'" [class.dim]="v.correct && v.correct !== 'chaser'" [style.--heat.%]="100 - lp" [style.--p]="100 - lp"></span>
        <!-- нет голосов — нет и столкновения -->
        @if (v.total) {
          <i class="clash" aria-hidden="true"></i>
          <!-- искры от столкновения: разлетаются веером и гаснут, по кругу с разной задержкой -->
          <span class="sparks" aria-hidden="true">
            @for (k of sparks; track $index) { <i [style.--a.deg]="k.a" [style.--l.px]="k.l" [style.--d.ms]="k.d" [style.--t.ms]="k.t"></i> }
          </span>
        }
      </span>
      <span class="ps-v" [class.hit]="v.correct === 'chaser'" [class.dim]="v.correct && v.correct !== 'chaser'">{{ revealX() !== null ? 100 - round(lp) : v.options[1].pct }}%</span>
    </div>
  `,
})
export class PollStrip {
  readonly view = input.required<PollView>();
  readonly t = input.required<OverlayText>();
  readonly revealX = input.required<number | null>();
  protected readonly round = Math.round;

  /** искры вспышки прогноза: угол разлёта, дальность, задержка и длительность (детерминированно, без рандома) */
  protected readonly sparks = Array.from({ length: 14 }, (_, i) => ({
    a: -180 + ((i * 137) % 360),
    l: 34 + ((i * 29) % 46),
    d: (i * 97) % 700,
    t: 420 + ((i * 53) % 260),
  }));
}
