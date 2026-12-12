import { supabase } from '../auth';

// Шапка, подвал и открытая страница разделяют один запрос при запуске.
export function sharedRead<T>(load: () => Promise<T>) {
  let pending: Promise<T> | undefined;
  let until = 0;
  return () => {
    if (pending && Date.now() < until) return pending;
    const request = load();
    pending = request;
    until = Date.now() + 5000;
    request.then(value => {
      if (value == null && pending === request) pending = undefined;
    }, () => {
      if (pending === request) pending = undefined;
    });
    return request;
  };
}

export const siteSettings = sharedRead(async () => {
  const { data } = await supabase.from('app_settings').select('discord_invite, twitch_channel, emergency, next_mod_url').single();
  return data;
});

export const activeSponsors = sharedRead(async () => {
  const { data } = await supabase.from('sponsors').select('id, name, logo_url, url, tier').eq('active', true).order('tier').order('sort');
  return data;
});
