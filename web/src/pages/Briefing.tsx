import { Link, useSearchParams } from "react-router-dom";
import { api } from "../lib/data";
import { useQuery } from "../lib/query";
import { date, dateTime } from "../lib/format";
import { briefingApi, KIND, type SentenceKind } from "../lib/workspace";
import { SourceButton } from "../components/SourceInspector";
import { Badge, Card, Empty, GameIcon, Load, Page, Select } from "../components/ui";

const OPEN = new Set(["changed", "entered", "moved"]);

export default function BriefingPage() {
  const [sp, setSp] = useSearchParams();
  const day = sp.get("day") ?? "";
  const days = useQuery("briefing:days", briefingApi.days, { ttlMs: 10 * 60_000 });
  const q = useQuery(`briefing:${day}`, () => briefingApi.get(day), { ttlMs: 5 * 60_000 });
  const ids = q.data ? [...new Set(q.data.data.sections.flatMap((s) => s.items.flatMap((i) => i.apps)))].sort((a, b) => a - b) : [];
  const meta = useQuery(`meta:${ids.join(",")}`, () => api.meta(ids), { enabled: ids.length > 0, ttlMs: 30 * 60_000 });
  return (
    <Page title="Daily Briefing" subtitle="The day in plain sentences, written by fixed rules from our own data. Every sentence links to what is behind it."
      actions={(days.data?.length ?? 0) > 1 ? <Select label="Day" value={day} onChange={(v) => setSp(v ? { day: v } : {}, { replace: true })}><option value="">Newest</option>{days.data!.map((d) => <option key={d} value={d}>{date(d)}</option>)}</Select> : undefined}>
      <Load q={q} rows={6} empty={(b) => (b ? null : <Empty icon="briefing" title={day ? "No briefing was written that day." : "No briefing yet."}>It is written once a day, after the lists are read. Days before we started are never filled in.</Empty>)}>
        {(b) => (
          <>
            <Card>
              <div className="flex items-start justify-between gap-3"><h2 className="font-semibold">In short</h2><SourceButton target={{ kind: "calc", topic: "briefing", title: `Briefing of ${date(b!.day)}`, at: b!.computed_at, version: b!.method, facts: [["Compared days", b!.previous_day ? `${date(b!.previous_day)} and ${date(b!.day)}` : "only one day so far"], ["Lists compared", `${b!.data.compared} of ${b!.data.lists}`], ...(b!.data.hours !== null ? [["Time between readings", `about ${Math.round(b!.data.hours!)} hours`] as [string, string]] : [])] }} /></div>
              <ul className="mt-2 space-y-2 text-[15px] leading-snug">{b!.data.headline.map((h) => <li key={h}>{h}</li>)}</ul>
              <p className="mt-3 text-xs text-muted">Written {dateTime(b!.computed_at)}. {b!.data.compared} of {b!.data.lists} lists were complete on both days.</p>
            </Card>
            <ul className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted" aria-label="What the labels mean">{(Object.keys(KIND) as SentenceKind[]).map((k) => <li key={k} className="flex items-center gap-1.5"><Badge tone={KIND[k].tone}>{KIND[k].label}</Badge>{KIND[k].help}</li>)}</ul>
            {b!.data.sections.map((s) => (
              <details key={s.key} open={OPEN.has(s.key)} className="group overflow-hidden rounded-2xl border border-line bg-panel">
                <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-3 px-4 py-2 font-semibold"><h2>{s.title}</h2><span className="text-xs font-normal text-muted">{s.items.length} <span className="group-open:hidden">· show</span><span className="hidden group-open:inline">· hide</span></span></summary>
                <ul className="divide-y divide-line border-t border-line">
                  {s.items.map((i) => (
                    <li key={i.text} className="flex gap-3 px-4 py-3">
                      {i.apps[0] !== undefined && <Link to={`/game/${i.apps[0]}`} aria-label={b!.data.names[i.apps[0]] ?? "Game"}><GameIcon src={meta.data?.get(i.apps[0])?.icon} name={b!.data.names[i.apps[0]] ?? "?"} size={40} /></Link>}
                      <div className="min-w-0 flex-1"><p className="text-[15px] leading-snug">{i.text}</p>
                        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"><Badge tone={KIND[i.kind].tone}>{KIND[i.kind].label}</Badge>{i.links.map((l) => <Link key={l.to} className="link" to={l.to}>{l.label}</Link>)}</p></div>
                    </li>
                  ))}
                </ul>
              </details>
            ))}
          </>
        )}
      </Load>
    </Page>
  );
}
