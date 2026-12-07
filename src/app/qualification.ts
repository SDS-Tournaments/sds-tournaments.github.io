import { GroupMeta } from './groups';

export type QualificationDay = 1 | 2;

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
