import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { evidenceText, MAIN_DIMS, reviewApi, reviewPayload, type Answer, type ReviewCard, type ReviewDeck, type Role } from "../lib/health";
import { intelApi, METHOD_LABEL, type TaxAttr } from "../lib/intel";
import { useAsync } from "../lib/hooks";
import { storeName } from "../lib/format";
import { Badge, Card, Empty, ErrorBox, GameIcon, Load, Note, Page, Progress } from "../components/ui";

const ANSWERS: { v: Answer; label: string; on: string }[] = [{ v: "approve", label: "Yes", on: "border-up bg-up/15 text-up" }, { v: "reject", label: "No", on: "border-down bg-down/15 text-down" }, { v: "unknown", label: "Not sure", on: "border-accent bg-accent/12 text-accent" }];

const DIMS: Record<string, string> = { mechanic: "mechanic", core_loop: "core loop", genre: "genre", subgenre: "subgenre", setting: "theme", monetization: "money", players: "players" };

export default function QuickReview() {
  const q = useAsync(async () => { const [deck, tax] = await Promise.all([reviewApi.deck(), intelApi.taxonomy()]); return { deck, tax: tax.filter((t) => t.dimension in DIMS) }; }, []);
  return (
    <Page title="Quick Review" subtitle="A few games a day. Say what you see; your answers show how good the AI is and teach it." actions={<Link to="/intelligence?tab=review" className="btn">Longer review</Link>}>
      <Load q={q} empty={(d) => (d.deck ? null : <Empty title="Not set up yet" />)}>
        {(d) => <Deck deck={d.deck!} tax={d.tax} reload={q.reload} />}
      </Load>
    </Page>
  );
}

function Deck({ deck, tax, reload }: { deck: ReviewDeck; tax: TaxAttr[]; reload: () => void }) {
  const [i, setI] = useState(0), [saved, setSaved] = useState({ random: 0, any: 0 });
  const card = deck.cards[i];
  const next = (counted: boolean) => { setSaved((s) => ({ any: s.any + 1, random: s.random + (counted && card.purpose === "random" ? 1 : 0) })); setI(i + 1); window.scrollTo({ top: 0 }); };
  return (
    <>
      <Progress label="Random games checked (needed to measure the AI)" value={Math.min(deck.random_needed, deck.random_done + saved.random)} max={deck.random_needed} />
      {!deck.can_review && <Note>You can look, but only people with reviewer access can answer.</Note>}
      {!card ? (
        <Empty icon="✅" title="That's all for today">New games are picked after the next daily run. {saved.any > 0 && <button className="btn mt-3" onClick={reload}>Look again</button>}</Empty>
      ) : (
        <><p className="text-sm text-muted">Game {i + 1} of {deck.cards.length} · {deck.done_today + saved.any} done today</p><One key={card.app_id} card={card} tax={tax} can={deck.can_review} next={next} /></>
      )}
    </>
  );
}

function One({ card, tax, can, next }: { card: ReviewCard; tax: TaxAttr[]; can: boolean; next: (counted: boolean) => void }) {
  const [answers, setAnswers] = useState<Record<string, Answer>>({}), [added, setAdded] = useState<string[]>([]), [nothingElse, setNothingElse] = useState(false), [roles, setRoles] = useState<Record<string, Role>>({});
  const [find, setFind] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [long, setLong] = useState(false);
  const label = useMemo(() => new Map(tax.map((t) => [t.attr_key, t])), [tax]);
  const taken = new Set([...card.suggestions.map((s) => s.attr_key), ...added]);
  const hits = find.trim().length > 1 ? tax.filter((t) => !taken.has(t.attr_key) && `${t.label} ${t.description ?? ""}`.toLowerCase().includes(find.trim().toLowerCase())).slice(0, 6) : [];
  const payload = reviewPayload(card, answers, added, nothingElse, roles), main = card.suggestions.filter((s) => MAIN_DIMS.includes(s.dimension)), rest = card.suggestions.filter((s) => !MAIN_DIMS.includes(s.dimension));
  const send = async (p: unknown, counted: boolean) => { setBusy(true); setError(null); try { await reviewApi.submit(p); next(counted); } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); } };
  const text = card.description ?? "";
  // "main" = what the game is about, "supporting" = around it. Left empty, nothing is assumed.
  const role = (k: string) => <div role="group" aria-label={`Role of ${label.get(k)?.label ?? k}`} className="mt-2 flex flex-wrap items-center gap-2 text-sm"><span className="text-muted">Its role, if you know:</span>{(["main", "supporting"] as const).map((r) => <button key={r} type="button" aria-pressed={roles[k] === r} disabled={!can} onClick={() => setRoles((x) => { const n = { ...x }; if (n[k] === r) delete n[k]; else n[k] = r; return n; })} className={`min-h-9 rounded-full border px-3 ${roles[k] === r ? "border-accent bg-accent/12 font-semibold text-accent" : "border-line"}`}>{r === "main" ? "Main mechanic" : "Supporting"}</button>)}</div>;
  const ask = (s: ReviewCard["suggestions"][number]) => (
            <li key={s.attr_key} className="px-4 py-3">
              <div className="flex flex-wrap items-center gap-2"><b>{s.label}</b>{s.dimension !== "mechanic" && <Badge>{DIMS[s.dimension]}</Badge>}{s.official && <Badge tone="ok">from the store</Badge>}
                {s.methods && !s.official && <span className="text-xs text-muted">{s.methods.map((m) => METHOD_LABEL[m] ?? m).join(", ")}{s.confidence !== null && ` · right in about ${Math.round(s.confidence * 100)}% of similar cases`}</span>}</div>
              {label.get(s.attr_key)?.description && <p className="text-sm text-muted">{label.get(s.attr_key)!.description}</p>}
              {s.evidence && <p className="mt-1 break-words text-xs text-muted">{evidenceText(s.evidence)}</p>}
              <div role="radiogroup" aria-label={s.label} className="mt-2 grid grid-cols-3 gap-2">
                {ANSWERS.map((a) => <button key={a.v} role="radio" aria-checked={answers[s.attr_key] === a.v} disabled={!can} onClick={() => setAnswers((x) => ({ ...x, [s.attr_key]: a.v }))}
                  className={`min-h-11 rounded-xl border text-sm font-semibold ${answers[s.attr_key] === a.v ? a.on : "border-line bg-panel"}`}>{a.label}</button>)}
              </div>
              {s.dimension === "mechanic" && answers[s.attr_key] === "approve" && role(s.attr_key)}
            </li>
  );
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex items-center gap-3"><GameIcon src={card.icon} name={card.name} size={64} />
          <div className="min-w-0"><Link to={`/game/${card.app_id}`} className="block break-words text-lg font-semibold hover:text-accent">{card.name}</Link>
            <p className="text-sm text-muted">{storeName(card.store_id)}{card.genre && ` · ${card.genre}`}</p>
            <Badge tone={card.purpose === "random" ? "info" : "neutral"}>{card.purpose === "random" ? "Picked at random" : "Picked because it helps most"}</Badge></div></div>
        {card.purpose === "active" && card.reason && <p className="mt-2 text-sm text-muted">{card.reason}</p>}
        {text ? <div className="mt-3 text-sm"><p className="whitespace-pre-line break-words" lang={card.lang ?? undefined}>{long || text.length <= 320 ? text : `${text.slice(0, 320)}…`}</p>
          {text.length > 320 && <button className="mt-1 font-semibold text-accent" onClick={() => setLong(!long)}>{long ? "Show less" : "Show more"}</button>}</div>
          : <p className="mt-3 text-sm text-muted">We have no store text. Open the game page to look at the store, or skip.</p>}
      </Card>

      <Card title="Does the game have this?" pad={false}>
        {main.length === 0 && <p className="p-4 text-sm text-muted">The AI found nothing. You can add traits below.</p>}
        <ul className="divide-y divide-line">{main.map(ask)}</ul>
        {rest.length > 0 && <details className="border-t border-line"><summary className="min-h-11 cursor-pointer px-4 py-3 text-sm font-semibold">{rest.length} more, only if you like: genre, theme, money, players</summary><ul className="divide-y divide-line">{rest.map(ask)}</ul></details>}
      </Card>

      <Card title="Is something missing?">
        <div className="space-y-3 text-sm">
          {added.length > 0 && <ul className="flex flex-wrap gap-2">{added.map((k) => <li key={k}><button className="btn text-xs" onClick={() => setAdded(added.filter((x) => x !== k))} aria-label={`Remove ${label.get(k)?.label}`}>{label.get(k)?.label} ✕</button></li>)}</ul>}
          {added.filter((k) => label.get(k)?.dimension === "mechanic").map((k) => <div key={k}><b>{label.get(k)?.label}</b>{role(k)}</div>)}
          <input className="field w-full" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Add a trait, e.g. merge" aria-label="Find a trait" disabled={!can} />
          {hits.length > 0 && <ul className="divide-y divide-line rounded-xl border border-line">{hits.map((t) => <li key={t.attr_key}><button className="w-full px-3 py-2.5 text-left hover:bg-sunken" onClick={() => { setAdded([...added, t.attr_key]); setFind(""); }}><b>{t.label}</b> <span className="text-xs text-muted">{DIMS[t.dimension]}</span><span className="block text-xs text-muted">{t.description}</span></button></li>)}</ul>}
          <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="h-5 w-5" checked={nothingElse} disabled={!can} onChange={(e) => setNothingElse(e.target.checked)} />I know this game well enough: nothing else is missing</label>
          {nothingElse && !payload.complete && <p className="text-xs text-muted">The game counts as fully checked once every trait above has a Yes or a No.</p>}
        </div>
      </Card>

      {error && <ErrorBox error={error} />}
      <div className="grid grid-cols-3 gap-2">
        <button className="btn min-h-12" disabled={!can || busy} onClick={() => send({ app_id: card.app_id, action: "skipped" }, false)}>Skip</button>
        <button className="btn min-h-12" disabled={!can || busy} onClick={() => send({ app_id: card.app_id, action: "unknown" }, false)}>Can't tell</button>
        <button className="btn-primary min-h-12" disabled={!can || busy || (!payload.decisions.length && !payload.complete)} onClick={() => send(payload, true)}>{busy ? "Saving…" : "Save"}</button>
      </div>
    </div>
  );
}
