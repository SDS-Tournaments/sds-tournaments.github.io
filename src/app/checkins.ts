import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { Auth, supabase } from './auth';
import { SLOW_POLL_MS } from './lite';
import { openCheckinDay, QualificationDay, registrationRevision } from './qualification';

interface Stage {
  id: number;
  title_ru: string;
  title_en: string | null;
  starts_at: string | null;
  checkin_open?: boolean;
  checkin_open_day2?: boolean;
  checkin_closed: boolean;
  checkin_closed_day2: boolean;
  qual_day2_at: string | null;
  qualifying_day: number;
  status: string;
}

export interface CheckinEntry extends Stage {
  day: QualificationDay;
  open: boolean;
  closed: boolean;
  done: boolean;
}

@Injectable({ providedIn: 'root' })
export class Checkins {
  private readonly auth = inject(Auth);
  private readonly uid = computed(() => this.auth.profile()?.id ?? null);
  readonly entries = signal<CheckinEntry[]>([]);
  readonly busy = signal(false);
  readonly failed = signal<number | null>(null);
  private version = 0;
  private timer?: ReturnType<typeof setTimeout>;

  constructor() {
    effect((onCleanup) => {
      registrationRevision();
      const id = this.uid();
      untracked(() => {
        this.entries.set([]);
        this.failed.set(null);
        if (id) this.load(id);
      });
      onCleanup(() => { this.version++; clearTimeout(this.timer); });
    });
  }

  private later(id: string, ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.load(id), ms);
  }

  private async load(id: string) {
    const version = ++this.version;
    const poll = SLOW_POLL_MS * (0.8 + Math.random() * 0.4);
    if (document.visibilityState === 'hidden') return this.later(id, poll);
    const registrations = (fields: string) => supabase
      .from('registrations')
      .select(`qual_day, stage:stages!inner(${fields})`)
      .eq('profile_id', id)
      .eq('status', 'registered')
      .in('stage.status', ['registration', 'qualifying']);
    const fields = 'id, title_ru, title_en, starts_at, status, checkin_closed, qual_day2_at, qualifying_day, checkin_closed_day2';
    const result = await registrations(fields + ', checkin_open, checkin_open_day2');
    const { data } = result.error?.code === '42703' ? await registrations(fields) : result;
    if (version !== this.version) return;
    if (!data) return this.later(id, poll);
    const entries: CheckinEntry[] = [];
    for (const { qual_day, stage } of data as unknown as { qual_day: number | null; stage: Stage }[]) {
      if (stage.qual_day2_at && qual_day !== 1 && qual_day !== 2) continue;
      const day = stage.qual_day2_at && qual_day === 2 ? 2 : 1;
      const closed = day === 2 ? stage.checkin_closed_day2 || stage.qualifying_day === 2
        : stage.checkin_closed || stage.status !== 'registration';
      entries.push({ ...stage, day, closed, open: openCheckinDay(stage, qual_day) === day, done: false });
    }
    if (entries.length) {
      const { data: mine, error } = await supabase.from('stage_checkins').select('stage_id')
        .eq('profile_id', id).in('stage_id', entries.map((s) => s.id));
      if (version !== this.version) return;
      if (error) return this.later(id, poll);
      const confirmed = new Set(mine.map((row) => row.stage_id));
      for (const entry of entries) entry.done = confirmed.has(entry.id);
    }
    const at = (s: CheckinEntry) => (s.day === 2 ? s.qual_day2_at : s.starts_at) ?? '';
    this.entries.set(entries.sort((a, b) => at(a).localeCompare(at(b))));
    if (data.length) this.later(id, poll);
  }

  async set(entry: CheckinEntry, yes: boolean) {
    const id = this.uid();
    if (!id || !entry.open || this.busy() || !this.entries().includes(entry)) return;
    this.busy.set(true);
    this.failed.set(null);
    clearTimeout(this.timer);
    const version = ++this.version;
    const row = { stage_id: entry.id, profile_id: id };
    const { error } = entry.checkin_open !== undefined
      ? await supabase.rpc('set_qualification_checkin', { p_stage: entry.id, p_day: entry.day, p_confirm: yes })
      : yes ? await supabase.from('stage_checkins').insert(row) : await supabase.from('stage_checkins').delete().match(row);
    this.busy.set(false);
    if (this.uid() !== id || version !== this.version) return;
    if (error) this.failed.set(entry.id);
    else this.entries.update((rows) => rows.map((row) => row === entry ? { ...row, done: yes } : row));
    await this.load(id);
  }
}
