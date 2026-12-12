import { describe, expect, it, vi } from 'vitest';
import { SUPABASE_URL } from '../supabase.config';
import { mediaUrl } from './media';
import { sharedRead } from './site';

describe('Копии на GitHub Pages', () => {
  const root = SUPABASE_URL + '/storage/v1/object/public/';
  it.each(['tracks/7/map.webp', 'team-logos/8/logo.webp'])('подставляет только точную версию %s', file => {
    const path = file + '?v=1791801145788';
    const files = { [path]: '/media-cache/test.webp' };
    expect(mediaUrl(root + path, files)).toBe('/media-cache/test.webp');
    const changed = root + file + '?v=1791801145789';
    expect(mediaUrl(changed, files)).toBe(changed);
    const external = 'https://other.example/storage/v1/object/public/' + path;
    expect(mediaUrl(external, files)).toBe(external);
    expect(mediaUrl(root + path, {})).toBe(root + path);
  });
});

describe('Общие запросы сайта', () => {
  it('объединяет параллельные чтения и обновляет устаревшие данные', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(100);
    try {
      const load = vi.fn(async () => 'ok');
      const read = sharedRead(load);
      await Promise.all([read(), read()]);
      await read();
      expect(load).toHaveBeenCalledTimes(1);
      clock.mockReturnValue(6100);
      await read();
      expect(load).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it('после ошибки сразу повторяет запрос', async () => {
    const read = sharedRead(vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(null).mockResolvedValue('ok'));
    await expect(read()).rejects.toThrow('offline');
    expect(await read()).toBeNull();
    expect(await read()).toBe('ok');
  });
});
