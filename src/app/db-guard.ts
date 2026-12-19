import { signal } from '@angular/core';

/**
 * Аварийное заграждение: база не отвечает (522/503/таймаут) — зрители перестают слать ей запросы и ждут,
 * чтобы не добивать её повторами (2026-10-31 база на Free легла в наплыв, браузеры набили 25 тыс. ошибок).
 * Штаб (админка, пульты, плашка стрима) не ограничиваем — им база нужна в первую очередь.
 * Пауза растёт: 30 с → 1 → 2 → 4 → 5 мин, у каждого зрителя со своим сдвигом ±20%, чтобы после паузы не ударить разом.
 */
export const dbBusyUntil = signal(0);

const TIMEOUT_MS = 12_000;
const FAILS_TO_OPEN = 3;
const BASE_PAUSE = 30_000;
const MAX_PAUSE = 300_000;
let fails = 0;
let pause = 0;

/** запросы штаба идут всегда */
const priority = () => /^\/(admin|judge|commentator|broadcast|overlay)/.test(location.pathname);
/** к самой базе — данные (REST); вход и функции не трогаем */
const isDb = (url: string) => url.includes('/rest/v1/');
const urlOf = (input: RequestInfo | URL) => (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);

function failed(retryAfterMs?: number) {
  fails++;
  const now = Date.now();
  // Несколько запросов часто завершаются одновременно. Пауза растёт один раз за волну.
  if (dbBusyUntil() > now) {
    if (retryAfterMs) dbBusyUntil.update(until => Math.max(until, now + retryAfterMs));
    return;
  }
  // после паузы хватает одной неудачи, чтобы снова закрыться (база ещё не поднялась)
  if (retryAfterMs === undefined && fails < FAILS_TO_OPEN && !pause) return;
  pause = Math.min(pause ? pause * 2 : BASE_PAUSE, MAX_PAUSE);
  const delay = Math.max(pause * 0.8, retryAfterMs ?? 0);
  dbBusyUntil.set(now + delay + Math.random() * pause * 0.4);
}

function retryAfterMs(value: string | null) {
  if (!value) return 0;
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

function ok() {
  // Успех ранее отправленного запроса не должен отменять Retry-After.
  if (dbBusyUntil() > Date.now()) return;
  fails = 0;
  pause = 0;
  if (dbBusyUntil()) dbBusyUntil.set(0);
}

/** Обёртка над fetch: таймаут, учёт ошибок базы, отказ без сети, пока заграждение закрыто */
export async function guardedFetch(input: RequestInfo | URL, init: RequestInit | undefined, next: (i: RequestInfo | URL, n?: RequestInit) => Promise<Response>): Promise<Response> {
  if (!isDb(urlOf(input)) || priority()) return next(input, init);
  if (Date.now() < dbBusyUntil()) throw new TypeError('Сервер перегружен — пауза');
  const t0 = Date.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  const caller = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  const abort = () => ctl.abort();
  if (caller?.aborted) abort();
  else caller?.addEventListener('abort', abort);
  try {
    const res = await next(input, { ...init, signal: ctl.signal });
    if (res.status === 429) failed(retryAfterMs(res.headers.get('Retry-After')));
    else if (res.status >= 500) failed();
    else ok();
    return res;
  } catch (e) {
    // вкладку «заморозили» (фон, сон, телефон в кармане) — таймер сработал сильно позже 12 с: это не база
    const frozen = Date.now() - t0 > TIMEOUT_MS * 1.5;
    if (!caller?.aborted && !frozen) failed();
    throw e;
  } finally {
    clearTimeout(timer);
    caller?.removeEventListener('abort', abort);
  }
}

/** для тестов */
export function resetGuard() {
  fails = 0;
  pause = 0;
  dbBusyUntil.set(0);
}
