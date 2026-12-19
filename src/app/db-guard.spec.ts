import { vi } from 'vitest';
import { dbBusyUntil, guardedFetch, resetGuard } from './db-guard';

const URL_DB = 'https://x.supabase.co/rest/v1/stages?select=id';
const res = (status: number) => Promise.resolve(new Response('[]', { status }));

describe('db-guard', () => {
  beforeEach(() => resetGuard());

  it('при 429 сразу учитывает Retry-After и не снимает паузу из-за параллельного ответа', async () => {
    let finish!: (response: Response) => void;
    const pending = guardedFetch(URL_DB, undefined, () => new Promise(resolve => (finish = resolve)));
    const start = Date.now();
    const limited = new Response(null, { status: 429, headers: { 'Retry-After': '90' } });
    expect(await guardedFetch(URL_DB, undefined, async () => limited)).toBe(limited);
    finish(new Response('[]'));
    await pending;
    expect(dbBusyUntil()).toBeGreaterThanOrEqual(start + 90_000);
    const next = vi.fn(() => res(200));
    await expect(guardedFetch(URL_DB, undefined, next)).rejects.toThrow();
    expect(next).not.toHaveBeenCalled();
  });

  it('при 429 принимает HTTP-дату и даёт паузу даже без заголовка', async () => {
    const until = new Date(Date.now() + 120_000).toUTCString();
    for (const header of [until, null]) {
      resetGuard();
      const start = Date.now();
      await guardedFetch(URL_DB, undefined, async () => new Response(null, {
        status: 429, headers: header ? { 'Retry-After': header } : {},
      }));
      expect(dbBusyUntil()).toBeGreaterThanOrEqual(header ? Date.parse(header) : start + 24_000);
    }
  });

  it('3 ошибки базы подряд — пауза, запросы не уходят; после паузы и успеха — снова открыто', async () => {
    const next = vi.fn(() => res(522));
    for (let i = 0; i < 3; i++) await guardedFetch(URL_DB, undefined, next);
    expect(dbBusyUntil()).toBeGreaterThan(Date.now());
    await expect(guardedFetch(URL_DB, undefined, next)).rejects.toThrow();
    expect(next).toHaveBeenCalledTimes(3); // четвёртый не ушёл в сеть
    dbBusyUntil.set(Date.now() - 1); // пауза прошла
    await guardedFetch(URL_DB, undefined, () => res(200));
    expect(dbBusyUntil()).toBe(0);
  });

  it('после паузы одна неудача снова закрывает — и пауза длиннее', async () => {
    const bad = () => res(503);
    for (let i = 0; i < 3; i++) await guardedFetch(URL_DB, undefined, bad);
    const first = dbBusyUntil() - Date.now();
    dbBusyUntil.set(Date.now() - 1);
    await guardedFetch(URL_DB, undefined, bad);
    expect(dbBusyUntil() - Date.now()).toBeGreaterThan(first);
  });

  it('вход и функции не ограничиваем', async () => {
    for (let i = 0; i < 3; i++) await guardedFetch(URL_DB, undefined, () => res(522));
    const next = vi.fn(() => res(200));
    await guardedFetch('https://x.supabase.co/auth/v1/token', undefined, next);
    expect(next).toHaveBeenCalled();
  });

  it('таймаут из-за «заморозки» вкладки (часы ушли далеко вперёд) — не ошибка базы; честный таймаут — ошибка', async () => {
    vi.useFakeTimers();
    const hang = (_: RequestInfo | URL, n?: RequestInit) =>
      new Promise<Response>((_ok, fail) => n?.signal?.addEventListener('abort', () => fail(new DOMException('aborted', 'AbortError'))));
    for (let i = 0; i < 3; i++) {
      const p = guardedFetch(URL_DB, undefined, hang).catch(() => null);
      vi.setSystemTime(Date.now() + 60_000); // вкладка спала минуту
      vi.advanceTimersByTime(12_000);
      await p;
    }
    expect(dbBusyUntil()).toBe(0);
    for (let i = 0; i < 3; i++) {
      const p = guardedFetch(URL_DB, undefined, hang).catch(() => null);
      vi.advanceTimersByTime(12_000);
      await p;
    }
    expect(dbBusyUntil()).toBeGreaterThan(0);
    vi.useRealTimers();
  });
});
