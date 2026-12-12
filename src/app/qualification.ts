import { signal } from '@angular/core';
import { GroupMeta } from './groups';

export type QualificationDay = 1 | 2;

/** Ручная запись до окончания выбранного дня, в том числе после закрытия подтверждения. */
export function canAssignQualificationDay(stage: { status: string; qualifying_day: number; qual_day1_done: boolean }, day: QualificationDay) {
  return stage.status === 'registration' || stage.status === 'draft' ||
    (stage.status === 'qualifying' && (day === 2 || (stage.qualifying_day === 1 && !stage.qual_day1_done)));
}

export const registrationRevision = signal(0);

// До миграции 0042 окно в базе открывает расписание. Явное false всегда важнее времени.
export function checkinEnabled(flag: boolean | undefined, at: string | null | undefined) {
  return flag ?? (!!at && Date.now() >= Date.parse(at) - 3_600_000);
}

export function openCheckinDay(stage: QualificationSchedule & {
  status: string;
  checkin_open?: boolean;
  checkin_open_day2?: boolean;
  checkin_closed: boolean;
  checkin_closed_day2: boolean;
}, selected: number | null): QualificationDay | null {
  if (stage.qual_day2_at && selected === 2) {
    return stage.qualifying_day === 1 && ['registration', 'qualifying'].includes(stage.status)
      && checkinEnabled(stage.checkin_open_day2, stage.qual_day2_at) && !stage.checkin_closed_day2 ? 2 : null;
  }
  if (stage.qual_day2_at && selected !== 1) return null;
  return stage.status === 'registration' && checkinEnabled(stage.checkin_open, stage.starts_at) && !stage.checkin_closed ? 1 : null;
}

export interface QualificationRegistration {
  profile_id: string;
  status: string;
  qual_day: number | null;
}

export interface QualificationSelection {
  status: string;
  checkin_closed: boolean;
  checkin_closed_day2: boolean;
  registrations: QualificationRegistration[];
}

export function qualificationChoices(stage: QualificationSelection, profileId: string) {
  const mine = stage.registrations.find((r) => r.profile_id === profileId && r.status === 'registered');
  const selected = mine?.qual_day ?? null;
  const capacity = qualificationCapacity(stage.registrations.filter((r) => r.status !== 'withdrawn').length);
  const frozen = (day: number | null) => day === 1 ? stage.checkin_closed : day === 2 && stage.checkin_closed_day2;
  const days = ([1, 2] as const).map((day) => {
    const taken = stage.registrations.filter((r) => r.status === 'registered' && r.qual_day === day).length;
    const free = Math.max(0, capacity - taken);
    const closed = stage.status !== 'registration' || frozen(selected) || frozen(day);
    return { day, free, closed, selected: selected === day, canChoose: !!mine && selected !== day && !closed && free > 0 };
  });
  return { registered: !!mine, selected, days };
}

export function qualificationChoiceError(details: string | null) {
  if (details === 'qualification_day_full') return 'signup.qualFull';
  if (details === 'qualification_day_closed') return 'signup.qualClosed';
  return 'signup.qualError';
}

export interface QualificationSchedule {
  starts_at: string | null;
  qual_day2_at?: string | null;
  battles_at?: string | null;
  qualifying_day?: number;
  qual_day1_done?: boolean;
}

export interface QualificationGroups {
  group_meta?: GroupMeta[] | null;
  group_meta_day2?: GroupMeta[] | null;
}

export function qualificationGroupMeta(stage: QualificationGroups | null | undefined, day: QualificationDay) {
  return (day === 2 ? stage?.group_meta_day2 : stage?.group_meta) ?? [];
}

export function onQualificationDay(row: { qual_day?: number | null }, split: boolean, day: QualificationDay) {
  return split ? row.qual_day === day : day === 1;
}

export function qualificationCapacity(registered: number) {
  return Math.floor(registered / 2) + 5;
}

export function betweenQualificationDays(stage: Partial<QualificationSchedule> | null | undefined) {
  return !!stage?.qual_day2_at && !!stage.qual_day1_done && stage.qualifying_day !== 2;
}

export function qualificationStatusKey(stage: QualificationSchedule & { status: string }) {
  if (stage.status !== 'qualifying' || !stage.qual_day2_at) return 'stage.status.' + stage.status;
  if (betweenQualificationDays(stage)) return 'home.next.untilQualTwo';
  return stage.qualifying_day === 2 ? 'stage.qualDayTwo' : 'stage.qualDayOne';
}

/** When the first qualifying day is Saturday, Top 32 defaults to the next Saturday. */
export function daysUntilBattles(firstDay: string) {
  if (!firstDay) return 7;
  const secondDay = (new Date(firstDay).getDay() + 1) % 7;
  return 1 + ((6 - secondDay + 7) % 7 || 7);
}
