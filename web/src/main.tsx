import { Fragment, StrictMode, Suspense, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { HashRouter, Route, Routes, useLocation } from "react-router-dom";
import "./index.css";
import { configError } from "./lib/supabase";
import { AuthProvider, FullPage, RefProvider, useAsync, useAuth } from "./lib/hooks";
import { api } from "./lib/data";
import { ALL_PAGES } from "./lib/nav";
import { Layout } from "./components/Layout";
import { Login, NotAuthorized } from "./pages/Login";
import { Overview } from "./pages/Overview";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { installPreloadRecovery, lazyPage } from "./lib/lazy";
import { useLang } from "./lib/lang";
import { leavePage } from "./lib/query";
import { Empty, Page, PageSkeleton } from "./components/ui";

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
const Briefing = lazyPage(() => import("./pages/Briefing"));
const Sources = lazyPage(() => import("./pages/Sources"));
const Universe = lazyPage(() => import("./pages/Universe"));
const Network = lazyPage(() => import("./pages/Network"));
const Heatmap = lazyPage(() => import("./pages/Heatmap"));
const Regions = lazyPage(() => import("./pages/Regions"));
const Replay = lazyPage(() => import("./pages/Replay"));
const Compare = lazyPage(() => import("./pages/Compare"));
const Research = lazyPage(() => import("./pages/Research"));
const LabGenerate = lazyPage(() => import("./pages/lab/Generate"));
const LabValidate = lazyPage(() => import("./pages/lab/Validate"));
const LabBuilder = lazyPage(() => import("./pages/lab/Builder"));
const LabCompare = lazyPage(() => import("./pages/lab/CompareIdeas"));
const LabIdeas = lazyPage(() => import("./pages/lab/Ideas"));
const LabPlanner = lazyPage(() => import("./pages/lab/Planner"));
const LabTeach = lazyPage(() => import("./pages/lab/Teach"));
const LabChoose = lazyPage(() => import("./pages/lab/Choose"));
const LabForYou = lazyPage(() => import("./pages/lab/ForYou"));
const LabMe = lazyPage(() => import("./pages/lab/Me"));
const LabTests = lazyPage(() => import("./pages/lab/Tests"));
const Settings = lazyPage(() => import("./pages/Settings"));

/** One boundary per route: a failing page shows a message inside the layout, navigation still works. */
function RouteBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  // a layout effect runs before the next page starts its own reads
  const last = useRef(pathname);
  useLayoutEffect(() => { if (last.current !== pathname) { last.current = pathname; leavePage(); } }, [pathname]);
  useEffect(() => { document.title = `${ALL_PAGES.find((p) => p.to === pathname)?.label ?? "Game"} · Market Tracker`; }, [pathname]);
  // another language is another set of sentences: the page is built again, ideas on the workbench stay
  const lang = useLang();
  return <ErrorBoundary resetKey={pathname}><Fragment key={pathname.startsWith("/lab") ? lang : ""}>{children}</Fragment></ErrorBoundary>;
}

function Gate() {
  const { session, ready, error, expired, retry } = useAuth();
  const userId = session?.user.id;
  const authz = useAsync(async () => (userId ? api.isAuthorized() : false), [userId]);
  if (configError) return <FullPage text={configError} />;
  if (!ready) return error ? <FullPage text={error} retry={retry} /> : <FullPage text="Loading…" waiting />;
  if (!session) return <Login expired={expired} />;
  // never show "no access" from an answer that belongs to an earlier (signed-out) state
  if (authz.stale || (authz.loading && authz.data === undefined)) return <FullPage text="Checking access…" waiting />;
  if (authz.error) return <FullPage text={`Could not check access: ${authz.error}`} retry={authz.reload} />;
  if (!authz.data) return <NotAuthorized email={session.user.email} />;
  return (
    <RefProvider>
      <Layout>
        <RouteBoundary>
        <Suspense fallback={<PageSkeleton />}>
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
            <Route path="/lab" element={<LabGenerate />} />
            <Route path="/lab/validate" element={<LabValidate />} />
            <Route path="/lab/builder" element={<LabBuilder />} />
            <Route path="/lab/compare" element={<LabCompare />} />
            <Route path="/lab/ideas" element={<LabIdeas />} />
            <Route path="/lab/planner" element={<LabPlanner />} />
            <Route path="/lab/teach" element={<LabTeach />} />
            <Route path="/lab/choose" element={<LabChoose />} />
            <Route path="/lab/for-you" element={<LabForYou />} />
            <Route path="/lab/me" element={<LabMe />} />
            <Route path="/lab/tests" element={<LabTests />} />
            <Route path="/analytics" element={<Analytics />} />
            <Route path="/analytics/:tab" element={<Analytics />} />
            <Route path="/briefing" element={<Briefing />} />
            <Route path="/sources" element={<Sources />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/universe" element={<Universe />} />
            <Route path="/network" element={<Network />} />
            <Route path="/heatmap" element={<Heatmap />} />
            <Route path="/regions" element={<Regions />} />
            <Route path="/replay" element={<Replay />} />
            <Route path="/compare" element={<Compare />} />
            <Route path="/research" element={<Research />} />
            <Route path="*" element={<Page title="Page not found"><Empty icon="search" title="This address does not exist."><a className="link" href="#/">Go to the dashboard</a></Empty></Page>} />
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
