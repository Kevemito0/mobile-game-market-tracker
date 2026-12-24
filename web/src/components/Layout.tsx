import { Offline } from "./Offline";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { NavLink, Link, useLocation } from "react-router-dom";
import { signOut } from "../lib/hooks";
import { useAuth, useTheme } from "../lib/hooks";
import { activeItem, NAV, rememberFilters, SHORT, TABS, withFilters } from "../lib/nav";
import { useScrollMemory } from "../lib/scroll";
import { CompareTray } from "./Save";
import { Icon } from "./Icon";
import { SourceProvider } from "./SourceInspector";

export { Icon };
const Search = lazy(() => import("./Search"));

const store = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

export function ThemeButton() {
  const [dark, toggle] = useTheme();
  return <button type="button" onClick={toggle} className="icon-btn" aria-label={dark ? "Switch to light theme" : "Switch to dark theme"} title={dark ? "Light theme" : "Dark theme"}><Icon name={dark ? "sun" : "moon"} /></button>;
}

export function Layout({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const loc = useLocation();
  const active = activeItem(loc.pathname, loc.search);
  const [slim, setSlim] = useState(() => store.get("nav.slim") === "1");
  const [shut, setShut] = useState<string[]>(() => (store.get("nav.shut") ?? "").split(",").filter(Boolean));
  const [searching, setSearching] = useState(false);
  useScrollMemory();
  useEffect(() => rememberFilters(loc.pathname, loc.search), [loc.pathname, loc.search]);
  useEffect(() => setSearching(false), [loc.pathname]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setSearching((s) => !s); } };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  const fold = (k: string) => setShut((s) => { const n = s.includes(k) ? s.filter((x) => x !== k) : [...s, k]; store.set("nav.shut", n.join(",")); return n; });
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

  return (
    <SourceProvider>
      <div className={`min-h-dvh md:grid ${slim ? "md:grid-cols-[4.25rem_1fr]" : "md:grid-cols-[15rem_1fr]"}`}>
        <a href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }} className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 btn">Skip to content</a>

        {/* computer: sidebar */}
        <aside className="sticky top-0 hidden h-dvh flex-col border-r border-line bg-panel md:flex">
          <div className={`flex items-center py-3 ${slim ? "flex-col gap-1" : "justify-between pl-4 pr-2"}`}>
            <Link to="/" className="flex items-center gap-2.5" aria-label="Market Tracker, home">
              <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="h-7 w-7" />
              {!slim && <span className="font-semibold leading-tight">Market Tracker</span>}
            </Link>
            <button type="button" className="icon-btn" onClick={() => { setSlim(!slim); store.set("nav.slim", slim ? "0" : "1"); }} aria-label={slim ? "Show menu names" : "Make the menu narrow"} aria-expanded={!slim}><Icon name="sidebar" /></button>
          </div>
          <div className="px-3 pb-2">
            <button type="button" onClick={() => setSearching(true)} aria-label="Search" className={`flex min-h-10 w-full items-center gap-2 rounded-lg border border-line bg-sunken text-sm text-muted hover:text-fg ${slim ? "justify-center" : "px-3"}`}>
              <Icon name="search" className="h-4 w-4" />{!slim && <><span className="flex-1 text-left">Search</span><kbd className="text-[11px]">{mac ? "⌘" : "Ctrl "}K</kbd></>}
            </button>
          </div>
          <nav aria-label="All pages" className="min-h-0 flex-1 overflow-y-auto px-3 pb-4" tabIndex={-1}>
            {NAV.map((g) => {
              const closed = !slim && shut.includes(g.key) && !g.items.some((i) => i.to === active);
              return (
                <div key={g.key} className={slim ? "border-t border-line py-1 first:border-t-0" : "mt-2"}>
                  {!slim && <button type="button" onClick={() => fold(g.key)} aria-expanded={!closed} className="flex w-full items-center justify-between rounded px-2 py-1 text-xs font-semibold text-muted hover:text-fg">
                    {g.label}<Icon name="chevron" className={`h-3.5 w-3.5 transition-transform ${closed ? "" : "rotate-90"}`} /></button>}
                  {!closed && g.items.map((n) => (
                    <Link key={n.to} to={withFilters(n.to)} aria-current={active === n.to ? "page" : undefined} title={slim ? n.label : undefined} aria-label={slim ? n.label : undefined}
                      className={`flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm ${slim ? "justify-center" : ""} ${active === n.to ? "bg-accent/12 font-semibold text-accent" : "text-fg hover:bg-sunken"}`}>
                      <Icon name={n.icon} className={`h-[18px] w-[18px] shrink-0 ${active === n.to ? "" : "text-muted"}`} />{!slim && <span className="truncate">{n.label}</span>}
                    </Link>
                  ))}
                </div>
              );
            })}
          </nav>
          <div className={`flex items-center border-t border-line p-2 ${slim ? "flex-col" : "gap-1"}`}>
            {!slim && <span className="min-w-0 flex-1 truncate pl-2 text-xs text-muted" title={session?.user.email ?? ""}>{session?.user.email}</span>}
            <ThemeButton />
            <button type="button" onClick={signOut} className="icon-btn" aria-label="Sign out" title="Sign out"><Icon name="signout" /></button>
          </div>
        </aside>

        {/* phone: top bar */}
        <header className="sticky top-0 z-20 flex items-center gap-1 border-b border-line bg-panel px-2 py-1.5 md:hidden" style={{ paddingTop: "max(0.375rem, env(safe-area-inset-top))" }}>
          <Link to="/" className="icon-btn" aria-label="Home"><img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="h-6 w-6" /></Link>
          <button type="button" onClick={() => setSearching(true)} className="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-lg border border-line bg-sunken px-3 text-sm text-muted"><Icon name="search" className="h-4 w-4 shrink-0" /><span className="truncate">Search games, mechanics, pages</span></button>
          <ThemeButton />
        </header>

        <main id="main" tabIndex={-1} className="min-w-0 outline-none"><Offline />{children}</main>

        {/* phone: tab bar */}
        <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t border-line bg-panel md:hidden" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
          {TABS.map((n) => {
            const on = n.to === "/more" ? loc.pathname === "/more" || !TABS.some((t) => t.to === active) : active === n.to;
            return (
              <NavLink key={n.to} to={n.to === "/more" ? n.to : withFilters(n.to)} aria-current={on ? "page" : undefined} className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] ${on ? "font-semibold text-accent" : "text-muted"}`}>
                <span className={`grid h-7 w-12 place-items-center rounded-full ${on ? "bg-accent/15" : ""}`}><Icon name={n.icon} /></span>{SHORT[n.to] ?? n.label}
              </NavLink>
            );
          })}
        </nav>
        {loc.pathname !== "/compare" && <CompareTray />}
        {searching && <Suspense fallback={null}><Search onClose={() => setSearching(false)} /></Suspense>}
      </div>
    </SourceProvider>
  );
}
