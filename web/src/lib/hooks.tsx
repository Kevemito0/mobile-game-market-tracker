import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import { api, type Chart, type Status } from "./data";
import { clearQueryCache, isServerTimeout, wasLeft } from "./query";

export interface Async<T> {
  data: T | undefined; error: string | null; loading: boolean; reload: () => void;
  /** true while `data` belongs to earlier inputs (e.g. the previous store): never render it as current */
  stale: boolean;
}

/** Runs `fn` when `deps` change. Keeps the last good data while *reloading* the same inputs,
 *  but marks it stale when the inputs changed, and ignores answers to superseded requests. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): Async<T> {
  const key = JSON.stringify(deps);
  const [state, setState] = useState<{ data: T | undefined; error: string | null; loading: boolean; key: string | null }>(
    { data: undefined, error: null, loading: true, key: null });
  const [tick, setTick] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    fnRef.current().then(
      (data) => live && setState({ data, error: null, loading: false, key }),
      (e: unknown) => {
        if (!live) return;
        const msg = e instanceof Error ? e.message : String(e);
        // cancelled because the previous page was left, but this part is still on screen: ask again
        if (wasLeft(msg)) setTick((t) => t + 1);
        else setState((s) => ({ ...s, error: msg, loading: false, key }));
      },
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  // a failed load recovers by itself when the phone is back online or the tab is shown again
  // (not a database timeout: repeating that automatically only adds load)
  const failed = state.key === key && !!state.error && !state.loading && !isServerTimeout(state.error);
  useEffect(() => {
    if (!failed) return;
    const again = () => { if (document.visibilityState === "visible") reload(); };
    window.addEventListener("online", again);
    document.addEventListener("visibilitychange", again);
    return () => { window.removeEventListener("online", again); document.removeEventListener("visibilitychange", again); };
  }, [failed, reload]);
  const stale = state.key !== key;
  return { data: state.data, error: stale ? null : state.error, loading: state.loading || stale, stale, reload };
}

// --- session ------------------------------------------------------------------------

interface AuthState { session: Session | null; ready: boolean; error: string | null; expired: boolean; retry: () => void }
const AuthCtx = createContext<AuthState>({ session: null, ready: false, error: null, expired: false, retry: () => {} });
const RESTORE_MS = 10_000;
let leaving = false;
/** Sign out on purpose (so the sign-in page does not say "your session ended"). */
export function signOut() { leaving = true; void supabase?.auth.signOut(); }

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ session: Session | null; ready: boolean; error: string | null; expired: boolean }>({ session: null, ready: !supabase, error: null, expired: false });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!supabase) return;
    let live = true, had: string | null = null;
    // a phone that wakes up offline can hang here: after a while say so and offer a retry, never wait forever
    const t = setTimeout(() => live && setState((s) => (s.ready ? s : { ...s, error: "Your sign-in could not be restored. Check your connection." })), RESTORE_MS);
    const settle = (session: Session | null, expired = false) => {
      if (!live) return;
      clearTimeout(t);
      if (had && had !== session?.user.id) clearQueryCache();      // nothing of one account stays for the next
      had = session?.user.id ?? null;
      setState({ session, ready: true, error: null, expired });
    };
    supabase.auth.getSession().then(({ data }) => settle(data.session), () => live && setState((s) => ({ ...s, error: "Your sign-in could not be restored. Check your connection." })));
    const { data } = supabase.auth.onAuthStateChange((e, session) => { settle(session, e === "SIGNED_OUT" && !leaving && had !== null); if (session) leaving = false; });
    return () => { live = false; clearTimeout(t); data.subscription.unsubscribe(); };
  }, [tick]);
  const retry = useCallback(() => { setState((s) => ({ ...s, error: null })); setTick((t) => t + 1); }, []);
  return <AuthCtx.Provider value={{ ...state, retry }}>{children}</AuthCtx.Provider>;
}
export const useAuth = () => useContext(AuthCtx);

// --- shared reference data (loaded once per session) ---------------------------------

interface Ref { charts: Chart[]; chartById: Map<string, Chart>; status: Status | null; analytics: boolean }
const RefCtx = createContext<Ref>({ charts: [], chartById: new Map(), status: null, analytics: false });

export function RefProvider({ children }: { children: ReactNode }) {
  const res = useAsync(async () => {
    const [charts, status] = await Promise.all([api.charts(), api.status().catch(() => null)]);
    return { charts, status };
  }, []);
  if (res.loading && !res.data) return <FullPage text="Loading…" waiting />;
  if (res.error && !res.data) return <FullPage text={`Could not load data: ${res.error}`} retry={res.reload} />;
  const charts = res.data!.charts;
  const value: Ref = {
    charts, chartById: new Map(charts.map((c) => [c.chart_id, c])), status: res.data!.status,
    analytics: res.data!.status?.analytics_installed ?? false,
  };
  return <RefCtx.Provider value={value}>{children}</RefCtx.Provider>;
}
export const useRef_ = () => useContext(RefCtx);

/** True once something has been loading for `ms`: time to say so and offer a way out. */
export function useSlow(ms = 12_000): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), ms); return () => clearTimeout(t); }, [ms]);
  return slow;
}

export function FullPage({ text, retry, waiting }: { text: string; retry?: () => void; waiting?: boolean }) {
  const slow = useSlow();
  if (waiting && slow) { text = "This is taking longer than usual. Your connection may be slow."; retry = retry ?? (() => window.location.reload()); }
  return (
    <div className="min-h-dvh grid place-items-center p-6 text-center text-muted" role="status">
      <div className="space-y-3">
        <p>{text}</p>
        {retry && <button className="btn" onClick={retry}>Try again</button>}
      </div>
    </div>
  );
}

// --- theme --------------------------------------------------------------------------

export function useTheme(): [boolean, () => void] {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  const toggle = () => {
    const next = !dark;
    document.documentElement.classList.toggle("dark", next);
    try { localStorage.setItem("theme", next ? "dark" : "light"); } catch { /* private mode */ }
    setDark(next);
  };
  return [dark, toggle];
}
