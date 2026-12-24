import { StrictMode, Suspense, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { HashRouter, Route, Routes, useLocation } from "react-router-dom";
import "./index.css";
import { configError } from "./lib/supabase";
import { AuthProvider, FullPage, RefProvider, useAsync, useAuth } from "./lib/hooks";
import { api } from "./lib/data";
import { Layout } from "./components/Layout";
import { Login, NotAuthorized } from "./pages/Login";
import { Overview } from "./pages/Overview";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { installPreloadRecovery, lazyPage } from "./lib/lazy";

installPreloadRecovery();

const Rankings = lazyPage(() => import("./pages/Rankings"));
const GameDetails = lazyPage(() => import("./pages/GameDetails"));
const NewGames = lazyPage(() => import("./pages/NewGames"));
const Calendar = lazyPage(() => import("./pages/Calendar"));
const GameExplorer = lazyPage(() => import("./pages/GameExplorer"));
const Genres = lazyPage(() => import("./pages/Genres"));
const MatchReview = lazyPage(() => import("./pages/MatchReview"));
const Intelligence = lazyPage(() => import("./pages/Intelligence"));
const Mechanics = lazyPage(() => import("./pages/Mechanics"));
const MarketGaps = lazyPage(() => import("./pages/MarketGaps"));
const Radar = lazyPage(() => import("./pages/Radar"));
const Analytics = lazyPage(() => import("./pages/Analytics"));
const Trends = lazyPage(() => import("./pages/Trends"));
const TrendRadar = lazyPage(() => import("./pages/TrendRadar"));
const Explorer = lazyPage(() => import("./pages/Explorer"));
const Watchlist = lazyPage(() => import("./pages/Watchlist"));
const DataStatus = lazyPage(() => import("./pages/DataStatus"));
const Guide = lazyPage(() => import("./pages/Guide"));
const Reports = lazyPage(() => import("./pages/Reports"));
const ImportReport = lazyPage(() => import("./pages/ImportReport"));
const Opportunities = lazyPage(() => import("./pages/Opportunities"));
const DataHealth = lazyPage(() => import("./pages/DataHealth"));
const Developers = lazyPage(() => import("./pages/Developers"));
const QuickReview = lazyPage(() => import("./pages/QuickReview"));
const More = lazyPage(() => import("./pages/More"));
const MarketIntel = lazyPage(() => import("./pages/MarketIntel"));
const Turkiye = lazyPage(() => import("./pages/Turkiye"));
const GooglePlay = lazyPage(() => import("./pages/GooglePlay"));

/** One boundary per route: a failing page shows a message inside the layout, navigation still works. */
function RouteBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return <ErrorBoundary resetKey={pathname}>{children}</ErrorBoundary>;
}

function Gate() {
  const { session, ready } = useAuth();
  const userId = session?.user.id;
  const authz = useAsync(async () => (userId ? api.isAuthorized() : false), [userId]);
  if (configError) return <FullPage text={configError} />;
  if (!ready) return <FullPage text="Loading…" />;
  if (!session) return <Login />;
  // never show "no access" from an answer that belongs to an earlier (signed-out) state
  if (authz.stale || (authz.loading && authz.data === undefined)) return <FullPage text="Checking access…" />;
  if (authz.error) return <FullPage text={`Could not check access: ${authz.error}`} retry={authz.reload} />;
  if (!authz.data) return <NotAuthorized email={session.user.email} />;
  return (
    <RefProvider>
      <Layout>
        <RouteBoundary>
        <Suspense fallback={<FullPage text="Loading…" />}>
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/rankings" element={<Rankings />} />
            <Route path="/game/:appId" element={<GameDetails />} />
            <Route path="/trends" element={<Trends />} />
            <Route path="/trend-radar" element={<TrendRadar />} />
            <Route path="/explorer" element={<Explorer />} />
            <Route path="/watchlist" element={<Watchlist />} />
            <Route path="/status" element={<DataStatus />} />
            <Route path="/health" element={<DataHealth />} />
            <Route path="/developers" element={<Developers />} />
            <Route path="/review" element={<QuickReview />} />
            <Route path="/guide" element={<Guide />} />
            <Route path="/reports" element={<Reports />} />
            <Route path="/reports/import" element={<ImportReport />} />
            <Route path="/opportunities" element={<Opportunities />} />
            <Route path="/more" element={<More />} />
            <Route path="/market" element={<MarketIntel />} />
            <Route path="/turkiye" element={<Turkiye />} />
            <Route path="/play" element={<GooglePlay />} />
            <Route path="/new" element={<NewGames />} />
            <Route path="/calendar" element={<Calendar />} />
            <Route path="/games" element={<GameExplorer />} />
            <Route path="/genres" element={<Genres />} />
            <Route path="/genres/:genre" element={<Genres />} />
            <Route path="/reports/matches" element={<MatchReview />} />
            <Route path="/intelligence" element={<Intelligence />} />
            <Route path="/mechanics" element={<Mechanics />} />
            <Route path="/market-gaps" element={<MarketGaps />} />
            <Route path="/radar" element={<Radar />} />
            <Route path="/analytics" element={<Analytics />} />
            <Route path="/analytics/:tab" element={<Analytics />} />
            <Route path="*" element={<FullPage text="Page not found." />} />
          </Routes>
        </Suspense>
        </RouteBoundary>
      </Layout>
    </RefProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary fullPage>
      <HashRouter>
        <AuthProvider><Gate /></AuthProvider>
      </HashRouter>
    </ErrorBoundary>
  </StrictMode>,
);
