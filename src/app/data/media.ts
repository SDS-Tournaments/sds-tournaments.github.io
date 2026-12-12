import { Component, computed, input, signal } from '@angular/core';
import { SUPABASE_URL } from '../supabase.config';
import index from './media-index.json';

const prefix = SUPABASE_URL + '/storage/v1/object/public/';

// Новая версия (?v=) сразу берётся из Storage, до следующей публикации.
export function mediaUrl(url: string, files: Record<string, string> = index): string {
  if (!url.startsWith(prefix)) return url;
  const path = url.slice(prefix.length);
  return Object.hasOwn(files, path) ? files[path] : url;
}

@Component({
  selector: 'app-team-logo',
  template: `
    @if (source(); as src) {
      <img [src]="src" alt="" loading="lazy" decoding="async" (error)="failed.set(src)" />
    } @else {
      {{ initials() }}
    }
  `,
  styles: `
    :host { overflow: hidden; }
    img { display: block; width: 100%; height: 100%; object-fit: cover; }
  `,
})
export class TeamLogo {
  readonly url = input.required<string | null>();
  readonly name = input.required<string>();
  protected readonly initials = computed(() => this.name().split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase());
  protected readonly failed = signal<string | null>(null);
  protected readonly source = computed(() => {
    const url = this.url();
    if (!url || this.failed() === url) return null;
    const thumb = mediaUrl(url);
    return this.failed() === thumb ? url : thumb;
  });
}
