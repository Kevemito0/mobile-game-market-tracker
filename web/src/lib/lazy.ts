import { lazy, type ComponentType } from "react";

/* Page code is split into chunks named by content hash. Two things make a chunk fail to load:
 *  - a new deploy replaced the files while an old copy of the app was open (the old chunk
 *    now answers 404), which is common on phones that keep tabs for days;
 *  - a flaky mobile connection drops the request.
 * Without handling, React unmounts the whole app and the screen goes blank until a refresh.
 * Here: retry once, then reload the page once to pick up the current build; if that already
 * happened recently, give up and let the route error boundary show a message. */

const RELOAD_KEY = "chunk-reload-at";
const RELOAD_WINDOW_MS = 30_000;

export function isChunkError(e: unknown): boolean {
  const m = e instanceof Error ? `${e.name} ${e.message}` : String(e);
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported module|Failed to fetch|ChunkLoadError|Unable to preload CSS|module script/i.test(m);
}

/** Reloads the page at most once per RELOAD_WINDOW_MS. Returns false when it already did. */
export function reloadOnce(): boolean {
  let last = 0;
  try { last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0); } catch { /* private mode */ }
  if (Date.now() - last < RELOAD_WINDOW_MS) return false;
  try { sessionStorage.setItem(RELOAD_KEY, String(Date.now())); } catch { /* private mode */ }
  window.location.reload();
  return true;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Resolves when the device is online again (at once when it already is). Reloading while offline would lose the whole app. */
function online(): Promise<void> {
  if (typeof navigator === "undefined" || navigator.onLine !== false) return Promise.resolve();
  return new Promise((r) => window.addEventListener("online", () => r(), { once: true }));
}

export function lazyPage<T extends ComponentType<object>>(load: () => Promise<{ default: T }>) {
  return lazy(async () => {
    try {
      return await load();
    } catch (e) {
      if (!isChunkError(e)) throw e;
      await online();
      await wait(600);
      try {
        return await load();
      } catch (e2) {
        await online();
        if (isChunkError(e2) && reloadOnce()) {
          // keep Suspense showing "Loading…" while the page reloads
          return new Promise<{ default: T }>(() => {});
        }
        throw e2;
      }
    }
  });
}

/** Vite fires this when a preload (CSS or a shared chunk) fails. */
export function installPreloadRecovery() {
  window.addEventListener("vite:preloadError", (ev) => {
    if (navigator.onLine !== false && reloadOnce()) ev.preventDefault();
  });
}
