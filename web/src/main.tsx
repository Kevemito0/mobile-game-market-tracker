import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import { HashRouter, Route, Routes } from "react-router-dom";
import "./index.css";
import { configError } from "./lib/supabase";
import { AuthProvider, FullPage, RefProvider, useAsync, useAuth } from "./lib/hooks";
import { api } from "./lib/data";
import { Layout } from "./components/Layout";
import { Login, NotAuthorized } from "./pages/Login";
import { Overview } from "./pages/Overview";

const Rankings = lazy(() => import("./pages/Rankings"));
const GameDetails = lazy(() => import("./pages/GameDetails"));
const Trends = lazy(() => import("./pages/Trends"));
const Explorer = lazy(() => import("./pages/Explorer"));
const Watchlist = lazy(() => import("./pages/Watchlist"));
const DataStatus = lazy(() => import("./pages/DataStatus"));
const Guide = lazy(() => import("./pages/Guide"));
const Reports = lazy(() => import("./pages/Reports"));
const ImportReport = lazy(() => import("./pages/ImportReport"));
const Opportunities = lazy(() => import("./pages/Opportunities"));
const More = lazy(() => import("./pages/More"));
const MarketIntel = lazy(() => import("./pages/MarketIntel"));
const Turkiye = lazy(() => import("./pages/Turkiye"));

function Gate() {
  const { session, ready } = useAuth();
  const userId = session?.user.id;
  const authz = useAsync(async () => (userId ? api.isAuthorized() : false), [userId]);
  if (configError) return <FullPage text={configError} />;
  if (!ready) return <FullPage text="Loading…" />;
  if (!session) return <Login />;
  // never show "no access" from an answer that belongs to an earlier (signed-out) state
  if (authz.stale || (authz.loading && authz.data === undefined)) return <FullPage text="Checking access…" />;
  if (authz.error) return <FullPage text={`Could not check access: ${authz.error}`} />;
  if (!authz.data) return <NotAuthorized email={session.user.email} />;
  return (
    <RefProvider>
      <Layout>
        <Suspense fallback={<FullPage text="Loading…" />}>
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/rankings" element={<Rankings />} />
            <Route path="/game/:appId" element={<GameDetails />} />
            <Route path="/trends" element={<Trends />} />
            <Route path="/explorer" element={<Explorer />} />
            <Route path="/watchlist" element={<Watchlist />} />
            <Route path="/status" element={<DataStatus />} />
            <Route path="/guide" element={<Guide />} />
            <Route path="/reports" element={<Reports />} />
            <Route path="/reports/import" element={<ImportReport />} />
            <Route path="/opportunities" element={<Opportunities />} />
            <Route path="/more" element={<More />} />
            <Route path="/market" element={<MarketIntel />} />
            <Route path="/turkiye" element={<Turkiye />} />
            <Route path="*" element={<FullPage text="Page not found." />} />
          </Routes>
        </Suspense>
      </Layout>
    </RefProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <HashRouter>
      <AuthProvider><Gate /></AuthProvider>
    </HashRouter>
  </StrictMode>,
);
