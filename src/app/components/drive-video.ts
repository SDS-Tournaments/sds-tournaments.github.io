import { Component, computed, input, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

// Сопоставляем точную версию: при замене через админку URL получает новый ?v=.
const fujiSource = 'https://dghjrbxffsmmdalzdycz.supabase.co/storage/v1/object/public/tracks/7/drive.mp4?v=1795799044167';

@Component({
  selector: 'app-drive-video',
  imports: [TranslocoPipe],
  template: `
    @if (requested() === source()) {
      <video [src]="source()" controls autoplay [muted]="true" playsinline [attr.aria-label]="'stage.driveVideo' | transloco"></video>
    } @else {
      <button type="button" class="btn btn-secondary" (click)="requested.set(source())">
        <span aria-hidden="true">▶</span> {{ 'stage.playVideo' | transloco }}
      </button>
    }
  `,
  styles: `
    :host { display: block; min-width: 0; }
    button span { color: var(--primary); }
    video { display: block; width: 100%; aspect-ratio: 21 / 9; object-fit: contain; border: 1px solid var(--hairline); border-radius: var(--r-lg); background: #000; }
  `,
})
export class DriveVideo {
  readonly url = input.required<string>();
  protected readonly source = computed(() => this.url() === fujiSource ? '/tracks/fuji-1795799044167.mp4' : this.url());
  protected readonly requested = signal<string | null>(null);
}
