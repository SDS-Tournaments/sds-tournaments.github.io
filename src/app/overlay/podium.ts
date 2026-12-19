import { Component, input } from '@angular/core';
import { CardData, PilotCard } from '../components/pilot-card';

@Component({
  selector: 'app-overlay-podium',
  imports: [PilotCard],
  styleUrl: './podium.scss',
  template: `
    <h2>{{ heading() }}</h2>
    <div class="steps">
      @for (pp of places(); track pp.id) {
        <!-- тумбы вырастают по очереди 3 → 2 → 1, сверху приземляются карточки пилотов;
             карточка победителя через пару секунд становится карточкой чемпиона, и к ней прилетает новая звезда -->
        <div class="step" [class]="'p' + pp.place">
          <div class="who">
            @if (pp.card; as c) {
              <app-pilot-card [d]="c" [downloadable]="false" [fresh]="pp.place === 1 && champUp()" />
            }
          </div>
          <span class="block"><span class="num">{{ pp.place }}</span></span>
        </div>
      }
    </div>
  `,
})
export class OverlayPodium {
  readonly heading = input.required<string>();
  readonly places = input.required<ReadonlyArray<{ id: string; place: number; card: CardData | null }>>();
  readonly champUp = input.required<boolean>();
}
