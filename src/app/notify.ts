import { supabase } from './auth';
import { QualificationDay } from './qualification';

/** Оповещение в Discord (фоном: ошибка Discord не должна мешать работе сайта) */
export function notify(type: 'registration' | 'schedule' | 'stage_start' | 'battles_start' | 'results' | 'protest' | 'test' | 'groups' | 'checkin_open' | 'groups_ready', id: number, day?: QualificationDay) {
  return supabase.functions.invoke('discord-notify', { body: { type, id, day } }).catch(() => {});
}
