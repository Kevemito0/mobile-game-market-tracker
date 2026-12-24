import type { ReactNode } from "react";
import { NavLink, Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth, useTheme } from "../lib/hooks";

const ICONS: Record<string, string> = {
  overview: "M3 12l9-8 9 8M5 10v10h5v-6h4v6h5V10",
  rankings: "M4 19h4V9H4zm6 0h4V5h-4zm6 0h4v-7h-4z",
  trendradar: "M3 19c4 0 5-9 9-9s4 4 9-6M17 4h4v4M3 5v14h18",
  trends: "M3 17l6-6 4 4 8-8M15 7h6v6",
  explorer: "M12 21a9 9 0 100-18 9 9 0 000 18zM3.6 9h16.8M3.6 15h16.8M12 3a14 14 0 010 18M12 3a14 14 0 000 18",
  watchlist: "M12 17.3l-6.2 3.7 1.6-7L2 9.2l7.1-.6L12 2l2.9 6.6 7.1.6-5.4 4.8 1.6 7z",
  status: "M12 8v4l3 2M12 21a9 9 0 110-18 9 9 0 010 18z",
  guide: "M9.1 9a3 3 0 015.8 1c0 2-3 3-3 3M12 17h.01M12 21a9 9 0 110-18 9 9 0 010 18z",
  reports: "M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6",
  opportunities: "M12 3l2.5 5.5L20 9l-4 4 1 6-5-3-5 3 1-6-4-4 5.5-.5z",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  market: "M3 3v18h18M7 15l3-4 3 2 5-7",
  turkiye: "M12 21a9 9 0 100-18 9 9 0 000 18zM14.5 9.5a3.5 3.5 0 100 5M16 12l3-1-1.9 2.4V11.6L19 13z",
  play: "M6 3.5v17l14-8.5z",
  newgames: "M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6",
  calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  games: "M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-4.3-4.3",
  genres: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  analytics: "M12 3a9 9 0 109 9h-9zM15 3.5A9 9 0 0120.5 9H15z",
  gaps: "M4 20V4M4 20h16M8 15l3-4 3 2 5-6M17 7h2v2",
  radar: "M12 21a9 9 0 100-18 9 9 0 000 18zM12 16a4 4 0 100-8 4 4 0 000 8zM12 12l6-6",
  mechanics: "M7 7m-3 0a3 3 0 106 0 3 3 0 10-6 0M17 7m-3 0a3 3 0 106 0 3 3 0 10-6 0M12 17m-3 0a3 3 0 106 0 3 3 0 10-6 0M9 9l2 5M15 9l-2 5M10 7h4",
  health: "M3 12h4l2-6 4 12 3-8 1 2h4",
  developers: "M4 21V8l8-5 8 5v13M4 21h16M9 21v-5h6v5M9 11h.01M15 11h.01",
  review: "M4 5h16v14H4zM8 12l3 3 5-6",
  import: "M12 4v11m0 0l-4-4m4 4l4-4M5 20h14",
  intelligence: "M12 3l1.8 4.2L18 9l-4.2 1.8L12 15l-1.8-4.2L6 9l4.2-1.8zM18 15l.9 2.1L21 18l-2.1.9L18 21l-.9-2.1L15 18l2.1-.9z",
};

const NAV = [
  { to: "/", key: "overview", label: "Home" },
  { to: "/rankings", key: "rankings", label: "Rankings" },
  { to: "/analytics", key: "analytics", label: "Analytics" },
  { to: "/radar", key: "radar", label: "Opportunity Radar" },
  { to: "/trend-radar", key: "trendradar", label: "Trend Radar" },
  { to: "/trends", key: "trends", label: "Trends" },
  { to: "/explorer", key: "explorer", label: "Countries" },
  { to: "/watchlist", key: "watchlist", label: "Watchlist" },
  { to: "/new", key: "newgames", label: "New games" },
  { to: "/calendar", key: "calendar", label: "Release calendar" },
  { to: "/games", key: "games", label: "Game explorer" },
  { to: "/developers", key: "developers", label: "Developers" },
  { to: "/genres", key: "genres", label: "Genres" },
  { to: "/intelligence", key: "intelligence", label: "Intelligence" },
  { to: "/review", key: "review", label: "Quick review" },
  { to: "/mechanics", key: "mechanics", label: "Mechanics" },
  { to: "/market-gaps", key: "gaps", label: "Market opportunities" },
  { to: "/turkiye", key: "turkiye", label: "Türkiye" },
  { to: "/play", key: "play", label: "Google Play" },
  { to: "/market", key: "market", label: "Market intelligence" },
  { to: "/reports", key: "reports", label: "Market reports" },
  { to: "/opportunities", key: "opportunities", label: "Opportunities" },
  { to: "/reports/import", key: "import", label: "Import center" },
  { to: "/health", key: "health", label: "Data health" },
  { to: "/status", key: "status", label: "Data status" },
  { to: "/guide", key: "guide", label: "Guide" },
];

/** Phone tab bar: four main pages and "More" for the rest. */
const TABS = [NAV[0], NAV[1], NAV[2], NAV.find((n) => n.key === "watchlist")!, { to: "/more", key: "more", label: "More" }];

export function Icon({ name, className = "h-5 w-5" }: { name: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[name]} /></svg>
  );
}

function ThemeButton() {
  const [dark, toggle] = useTheme();
  return (
    <button onClick={toggle} className="icon-btn" aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}>
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        {dark ? <path d="M12 3v2m0 14v2m9-9h-2M5 12H3m15.4-6.4L17 7M7 17l-1.4 1.4m12.8 0L17 17M7 7 5.6 5.6M12 16a4 4 0 100-8 4 4 0 000 8z" />
          : <path d="M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z" />}
      </svg>
    </button>
  );
}

function SignOut({ compact }: { compact?: boolean }) {
  return (
    <button onClick={() => supabase?.auth.signOut()} className={compact ? "icon-btn" : "btn w-full"} aria-label="Sign out">
      {compact ? <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10" /></svg> : "Sign out"}
    </button>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  return (
    <div className="min-h-dvh md:grid md:grid-cols-[15rem_1fr]">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 btn">Skip to content</a>

      {/* desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-line bg-panel md:flex">
        <Link to="/" className="flex items-center gap-2.5 px-5 py-5">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="h-7 w-7" />
          <span className="font-semibold leading-tight">Market Tracker<span className="block text-xs font-normal text-muted">Mobile game market</span></span>
        </Link>
        <nav aria-label="Main" className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-3">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.to === "/" || n.to === "/reports"}
              className={({ isActive }) => `flex items-center gap-3 rounded-lg px-3 py-2 text-sm ${isActive ? "bg-accent/12 font-medium text-accent" : "text-muted hover:bg-sunken hover:text-fg"}`}>
              <Icon name={n.key} />{n.label}
            </NavLink>
          ))}
        </nav>
        <div className="space-y-2 border-t border-line p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-xs text-muted" title={session?.user.email ?? ""}>{session?.user.email}</span>
            <ThemeButton />
          </div>
          <SignOut />
        </div>
      </aside>

      {/* mobile top bar */}
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-line bg-panel/90 px-4 py-2 backdrop-blur md:hidden"
        style={{ paddingTop: "max(0.5rem, env(safe-area-inset-top))" }}>
        <Link to="/" className="flex items-center gap-2 font-semibold">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="h-6 w-6" />Market Tracker
        </Link>
        <div className="flex items-center gap-1">
          <NavLink to="/guide" className="icon-btn" aria-label="Guide"><Icon name="guide" /></NavLink>
          <NavLink to="/status" className="icon-btn" aria-label="Data status"><Icon name="status" /></NavLink>
          <ThemeButton />
          <SignOut compact />
        </div>
      </header>

      <main id="main" className="min-w-0">{children}</main>

      {/* mobile bottom navigation */}
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t border-line bg-panel/95 backdrop-blur md:hidden"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
        {TABS.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.to === "/"}
            className={({ isActive }) => `flex flex-col items-center gap-0.5 py-2 text-[11px] ${isActive ? "font-semibold text-accent" : "text-muted"}`}>
            {({ isActive }) => <><span className={`grid h-7 w-12 place-items-center rounded-full ${isActive ? "bg-accent/15" : ""}`}><Icon name={n.key} /></span>{n.label}</>}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
