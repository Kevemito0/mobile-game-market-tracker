import { Link } from "react-router-dom";
import { api, type Component, type OpportunityRow } from "../lib/data";
import { useAsync } from "../lib/hooks";
import { date, genreName } from "../lib/format";
import { ClassBadge, metricValue, period } from "../components/External";
import { Badge, Card, Empty, Help, Load, Note, Page, Progress } from "../components/ui";

const PARTS: { key: keyof Pick<OpportunityRow, "coverage" | "momentum" | "external_growth" | "external_interest" | "mechanics">; label: string; help: string }[] = [
  { key: "coverage", label: "Where it shows up", help: "How many of our ranking lists have games of this kind today. From our own collected charts." },
  { key: "momentum", label: "Moving up or down", help: "Whether games of this kind are taking more or fewer places on the lists than a week ago. From our own charts; needs at least a week of data." },
  { key: "external_growth", label: "Growth (outside source)", help: "A growth figure for this kind of game from an outside report you imported. Usually an estimate." },
  { key: "external_interest", label: "Interest (outside source)", help: "Search or video interest for this kind of game, from data you imported (e.g. Google Trends)." },
  { key: "mechanics", label: "Verified gameplay", help: "Gameplay mechanics someone checked by hand for games of this kind, each with a link as proof." },
];

export default function Opportunities() {
  const q = useAsync(async () => {
    const access = await api.externalAccess();
    if (!access.installed) return null;
    return api.opportunities();
  }, []);

  return (
    <Page title={<span className="flex flex-wrap items-center gap-2">Opportunity Explorer <Badge tone="info">preview</Badge></span>}
      subtitle="Everything we know about each kind of game, side by side — with what's still missing.">
      <Load q={q}>
        {(rows) => rows === null ? (
          <Empty icon="🧩" title="This section isn't set up yet">Run migration <code>0007_external_intelligence.sql</code> (see docs/EXTERNAL_DATA.md).</Empty>
        ) : (
          <>
            <Note>
              <b>No opportunity score yet — on purpose.</b> A score would claim to know demand, competition and earnings. We only show it once every
              input below has real data behind it; until then each genre lists exactly what we have and what's missing. Outside figures are
              marked <b>Estimate</b> when they are someone's model.{" "}
              <Link to="/guide" className="font-semibold text-accent">Guide</Link>
            </Note>
            {rows.length === 0 ? (
              <Empty icon="⏳" title="No genres to compare yet">Genres appear once games on our ranking lists have a store category.</Empty>
            ) : (
              <div className="grid gap-4 lg:grid-cols-2">
                {rows.map((r) => <GenreCard key={r.genre} r={r} />)}
              </div>
            )}
          </>
        )}
      </Load>
    </Page>
  );
}

function GenreCard({ r }: { r: OpportunityRow }) {
  return (
    <Card>
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{genreName(r.genre)}</h2>
          <span className="w-32"><Progress value={r.ready_components} max={5} label="Inputs with data" /></span>
        </div>
        <ul className="space-y-2.5">
          {PARTS.filter((p) => r[p.key].status === "available").map((p) => <Part key={p.key} label={p.label} help={p.help} c={r[p.key]} kind={p.key} />)}
        </ul>
        {PARTS.some((p) => r[p.key].status !== "available") && (
          <details className="rounded-xl bg-sunken px-3 py-2 text-sm">
            <summary className="cursor-pointer text-muted">
              Not enough data yet: {PARTS.filter((p) => r[p.key].status !== "available").map((p) => p.label.toLowerCase()).join(", ")}
            </summary>
            <ul className="mt-2 space-y-1.5">
              {PARTS.filter((p) => r[p.key].status !== "available").map((p) => (
                <li key={p.key}><b>{p.label}:</b> <span className="text-muted">{r[p.key].reason}</span></li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </Card>
  );
}

function Part({ label, help, c, kind }: { label: string; help: string; c: Component; kind: string }) {
  const ok = c.status === "available";
  return (
    <li className="flex gap-2.5 text-sm">
      <span aria-hidden="true" className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-xs ${ok ? "bg-up/15 text-up" : "bg-sunken text-muted"}`}>{ok ? "✓" : "·"}</span>
      <div className="min-w-0 flex-1">
        <p className="font-medium">{label} <Help>{help}</Help> {ok && c.data_class && <ClassBadge value={String(c.data_class)} />}</p>
        <p className={ok ? "" : "text-muted"}>{ok ? describe(kind, c) : c.reason}</p>
      </div>
    </li>
  );
}

function describe(kind: string, c: Component): React.ReactNode {
  if (kind === "coverage" || kind === "momentum") return String(c.explanation ?? "");
  if (kind === "mechanics") {
    const list = (c.mechanics as { mechanic: string; games: number }[]) ?? [];
    return `${list.map((m) => `${m.mechanic.replace(/_/g, " ")} (${m.games})`).join(", ")} — ${c.verified_games} verified.`;
  }
  const m = c as Component & { value: number | null; value_qualifier: string; value_low?: number; value_high?: number; unit: string };
  return (
    <>
      <b>{metricValue(m)}</b> — {String(c.metric_name)}{c.keyword ? ` (“${String(c.keyword)}”)` : ""}, {period(String(c.period_start), String(c.period_end))}, {String(c.market_scope)}.{" "}
      <a href={String(c.source_url)} target="_blank" rel="noopener noreferrer" className="text-accent">{String(c.source_name)}, {date(String(c.publication_date))} ↗</a>
      {Number(c.other_figures) > 0 && <span className="text-muted"> · {String(c.other_figures)} more in Market reports</span>}
    </>
  );
}
