import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import { api, type Chart, type Status } from "./data";
import { isServerTimeout } from "./query";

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
      (e: unknown) => live && setState((s) => ({ ...s, error: e instanceof Error ? e.message : String(e), loading: false, key })),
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

interface AuthState { session: Session | null; ready: boolean }
const AuthCtx = createContext<AuthState>({ session: null, ready: false });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ session: null, ready: !supabase });
  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => setState({ session: data.session, ready: true }));
    const { data } = supabase.auth.onAuthStateChange((_e, session) => setState({ session, ready: true }));
    return () => data.subscription.unsubscribe();
  }, []);
  return <AuthCtx.Provider value={state}>{children}</AuthCtx.Provider>;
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
  if (res.loading && !res.data) return <FullPage text="Loading…" />;
  if (res.error && !res.data) return <FullPage text={`Could not load data: ${res.error}`} retry={res.reload} />;
  const charts = res.data!.charts;
  const value: Ref = {
    charts, chartById: new Map(charts.map((c) => [c.chart_id, c])), status: res.data!.status,
    analytics: res.data!.status?.analytics_installed ?? false,
  };
  return <RefCtx.Provider value={value}>{children}</RefCtx.Provider>;
}
export const useRef_ = () => useContext(RefCtx);

export function FullPage({ text, retry }: { text: string; retry?: () => void }) {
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
