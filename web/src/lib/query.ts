import { useCallback, useEffect, useRef, useState } from "react";

/** Shared query layer: every dashboard request goes through it.
 *  - cache with a time-to-live (stale data is shown at once and refreshed in the background)
 *  - one request per key at a time (deduplication), whoever asks
 *  - bounded automatic retries for transient failures (network, client timeout, 5xx, expired session)
 *  - never an automatic retry when the database itself gave up on a query (statement timeout,
 *    SQLSTATE 57014): repeating an expensive query only adds load. After such a failure the same
 *    query is not sent again for SLOW_COOLDOWN_MS unless the user presses "Try again".
 *  - a hard per-request timeout in the Supabase client (supabase.ts), so nothing waits forever
 *  - errors are reported with a retry; data for other inputs is never shown as current */

export const REQUEST_TIMEOUT_MS = 15_000;
export const AUTO_RETRIES = 2;
const BACKOFF_MS = [800, 2500];
export const SLOW_COOLDOWN_MS = 30_000;

interface Entry<T> { data?: T; at: number; error?: string; slowAt?: number; promise?: Promise<T> }
const cache = new Map<string, Entry<unknown>>();
/** How many parts on screen wait for each key. */
const waiting = new Map<string, number>();

/** Every part on screen that shows a key hears about its new data, whoever asked for it. */
const shown = new Map<string, Set<(data: unknown) => void>>();

/** The database cancelled the query because it ran too long (or is overloaded). */
export function isServerTimeout(message: string): boolean {
  return /57014|statement timeout|canceling statement|too many connections|53300/i.test(message);
}

export function isTransient(message: string): boolean {
  if (isServerTimeout(message)) return false;
  return /timed? ?out|Failed to fetch|NetworkError|Load failed|network|fetch|JWT expired|upstream|50[234]|520|aborted|connection/i.test(message);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Runs `fn` with retries; concurrent callers of the same key share one promise. */
export function fetchQuery<T>(key: string, fn: () => Promise<T>, opts: { retries?: number; ttlMs?: number; force?: boolean } = {}): Promise<T> {
  const e = cache.get(key) as Entry<T> | undefined;
  const ttl = opts.ttlMs ?? 60_000;
  if (!opts.force && e?.data !== undefined && Date.now() - e.at < ttl) return Promise.resolve(e.data);
  if (e?.promise) return e.promise;
  if (!opts.force && e?.slowAt && Date.now() - e.slowAt < SLOW_COOLDOWN_MS && e.error) {
    return Promise.reject(new Error(e.error));       // just failed on the server: don't send it again yet
  }
  const retries = opts.retries ?? AUTO_RETRIES;
  const run = async (): Promise<T> => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (wasLeft(msg)) {
          await sleep(60);                                     // let the page that was left let go of it
          if (!waiting.get(key) || attempt > retries) throw err;
          continue;                                            // still wanted by something on screen: ask again
        }
        if (attempt >= retries || !isTransient(msg)) throw err instanceof Error ? err : new Error(msg);
        await sleep(BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]);
      }
    }
  };
  const promise = run().then(
    (data) => { cache.set(key, { data, at: Date.now() }); shown.get(key)?.forEach((f) => f(data)); return data; },
    (err) => {
      const cur = cache.get(key);
      const msg = err instanceof Error ? err.message : String(err);
      cache.set(key, { data: cur?.data, at: cur?.at ?? 0, error: msg, slowAt: isServerTimeout(msg) ? Date.now() : undefined });
      throw err;
    },
  );
  cache.set(key, { ...(e ?? { at: 0 }), promise });
  return promise;
}

/** After a change: read again, and never settle for an answer that was asked for before the change. */
const after = new Map<string, Promise<unknown>>();
export function refreshQuery<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const running = cache.get(key)?.promise;
  if (!running) return fetchQuery(key, fn, { force: true });
  let next = after.get(key) as Promise<T> | undefined;
  if (!next) { next = running.catch(() => undefined).then(() => { after.delete(key); return fetchQuery(key, fn, { force: true }); }); after.set(key, next); }
  return next;
}

/** Two parts of a page asking the same thing at the same time share one request. Nothing is kept afterwards. */
const together = new Map<string, Promise<unknown>>();
export function share<T>(key: string, fn: () => Promise<T>): Promise<T> {
  let p = together.get(key) as Promise<T> | undefined;
  if (!p) { p = fn().finally(() => together.delete(key)); together.set(key, p); }
  return p;
}

export function cachedData<T>(key: string): T | undefined {
  return cache.get(key)?.data as T | undefined;
}

/** Other stores of loaded data that must be emptied with this one (on sign-out). */
export const onClear = new Set<() => void>();

export function clearQueryCache(prefix = ""): void {
  for (const k of [...cache.keys()]) if (k.startsWith(prefix)) cache.delete(k);
  if (!prefix) onClear.forEach((f) => f());
}

export interface Query<T> {
  data: T | undefined; error: string | null; loading: boolean; reload: () => void;
  /** true while data from earlier inputs is the only thing we have: never render it as current */
  stale: boolean;
  /** true while a background refresh of data already shown is running */
  refreshing: boolean;
}

/** React hook over fetchQuery. `key` must name every input of `fn`. */
export function useQuery<T>(key: string, fn: () => Promise<T>, opts: { ttlMs?: number; enabled?: boolean } = {}): Query<T> {
  const enabled = opts.enabled ?? true;
  const initial = cachedData<T>(key);
  const [state, setState] = useState<{ key: string; data: T | undefined; error: string | null; loading: boolean }>(
    { key, data: initial, error: null, loading: initial === undefined && enabled });
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const [tick, setTick] = useState(0);
  const forceRef = useRef(false);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    waiting.set(key, (waiting.get(key) ?? 0) + 1);
    const hear = (data: unknown) => { if (live) setState({ key, data: data as T, error: null, loading: false }); };
    shown.set(key, (shown.get(key) ?? new Set()).add(hear));
    const have = cachedData<T>(key);
    setState({ key, data: have, error: null, loading: true });
    const force = forceRef.current;
    forceRef.current = false;
    fetchQuery(key, () => fnRef.current(), { ttlMs: opts.ttlMs, force }).then(
      (data) => { if (live) setState({ key, data, error: null, loading: false }); },
      (e: unknown) => { if (live) setState({ key, data: have, error: e instanceof Error ? e.message : String(e), loading: false }); },
    );
    return () => { live = false; shown.get(key)?.delete(hear); if (!shown.get(key)?.size) shown.delete(key); const n = (waiting.get(key) ?? 1) - 1; if (n > 0) waiting.set(key, n); else waiting.delete(key); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick, enabled]);

  const reload = useCallback(() => { forceRef.current = true; setTick((t) => t + 1); }, []);

  // recover by itself when the phone comes back online or the tab becomes visible again
  // (not after a database timeout: that needs the user's "Try again", never an automatic repeat)
  const errored = state.key === key && !!state.error && !isServerTimeout(state.error);
  useEffect(() => {
    if (!errored) return;
    const again = () => { if (document.visibilityState === "visible") reload(); };
    window.addEventListener("online", again);
    document.addEventListener("visibilitychange", again);
    return () => { window.removeEventListener("online", again); document.removeEventListener("visibilitychange", again); };
  }, [errored, reload]);

  const stale = state.key !== key;
  return {
    data: stale ? cachedData<T>(key) : state.data,
    error: stale ? null : state.error,
    loading: stale ? cachedData<T>(key) === undefined : state.loading && state.data === undefined,
    refreshing: !stale && state.loading && state.data !== undefined,
    stale: stale && cachedData<T>(key) === undefined,
    reload,
  };
}

/* Leaving a page cancels the reads it started, so a slow phone connection is free for the next page. Only plain reads
 * (GET) are cancelled, never a write. A part that is still on screen (or shares the read) simply asks again. */
export const LEFT_PAGE = "The page was left before this finished";
let page = new AbortController();
export function leavePage() { page.abort(); page = new AbortController(); }
export const wasLeft = (message: string) => message.includes(LEFT_PAGE);

/** fetch with a hard timeout, for the Supabase client. A timeout surfaces as an AbortError
 *  (postgrest-js does not retry those itself; the query layer above decides). */
export function timeoutFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const ctrl = new AbortController();
  const outer = init.signal;
  if (outer) {
    if (outer.aborted) ctrl.abort(outer.reason);
    else outer.addEventListener("abort", () => ctrl.abort(outer.reason), { once: true });
  }
  let timedOut = false, left = false;
  const read = (init.method ?? "GET").toUpperCase() === "GET", mine = page.signal;
  const onLeave = () => { left = true; ctrl.abort(); };
  if (read) mine.addEventListener("abort", onLeave, { once: true });
  const t = setTimeout(() => { timedOut = true; ctrl.abort(); }, REQUEST_TIMEOUT_MS);
  return fetch(input, { ...init, signal: ctrl.signal }).catch((e: unknown) => {
    if (timedOut) {
      const err = new Error(`The request timed out after ${REQUEST_TIMEOUT_MS / 1000} s`);
      err.name = "AbortError";
      throw err;
    }
    if (left) {
      const err = new Error(LEFT_PAGE);
      err.name = "AbortError";
      throw err;
    }
    throw e;
  }).finally(() => { clearTimeout(t); mine.removeEventListener("abort", onLeave); });
}

/** For a page made of several parts: a part that fails returns `fallback` and is named in
 *  `missing`, so the rest of the page still shows (the page says which part is missing). */
export function soft<T>(p: Promise<T>, fallback: T, missing: string[], part: string): Promise<T> {
  return p.catch((e: unknown) => {
    missing.push(part);
    console.warn(`${part} could not be loaded:`, e instanceof Error ? e.message : e);
    return fallback;
  });
}
