import { useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Icon } from "../components/Icon";
import { GLOSSARY } from "../lib/glossary";
import { NAV } from "../lib/nav";
import { Card, Page, Section } from "../components/ui";

const TERMS: [string, string][] = [
  ["Rank / position", "A game's place on a list. #1 is the top. A smaller number means more popular."],
  ["▲ 5 / ▼ 3 / =", "How many places a game moved since the day before: up 5, down 3, or no change. “—” means we have no earlier day to compare with."],
  ["Top Free / Top Paid", "The store's lists of the most downloaded free games and the most bought paid games."],
  ["Top Grossing", "The store's list of games that earn the most. It is only an order — we don't know the actual money amounts."],
  ["New on the list", "The first time we saw a game on a list. It may be a brand-new game or an older one that just became popular."],
  ["Just released / older game", "Whether a game that is new on a list was released in the last 30 days, based on the store's release date."],
  ["Climbing / Falling", "A game that moved clearly up or down a list over a week (at least 15% of the list's length)."],
  ["Rising star", "A game that recently appeared on a list and has stayed on it most days since."],
  ["Always popular", "A game that was on a list almost every day for a month, near the top."],
  ["Quick fade", "A game that appeared for a few days and then disappeared from the list."],
  ["Game type (genre)", "The kind of game — puzzle, strategy, role-playing… — as the store itself labels it."],
  ["Rating", "The average score players give in the store. App Store uses 5 stars, TapTap and 9Game use 10 points, so they can't be compared directly."],
  ["Up to date / stale", "A list is up to date when we read it fully in the last 36 hours. Even then it is the order we saw at that time, not a live chart."],
  ["External reports", "Numbers from other companies' public reports or from Google Trends files you uploaded. Always shown apart from our own data, with a link to where they came from."],
  ["Actual / Estimate / Derived", "Actual = measured by the source. Estimate = the source's own model or guess (real numbers can be quite different). Derived = calculated from other data, like a 0–100 index."],
  ["Genre Evidence", "Puts everything we know about a kind of game side by side: where it ranks, whether it is moving, outside growth and interest figures, and hand-checked gameplay. It shows no score until all of that has real data."],
];

export default function Guide() {
  const [sp] = useSearchParams();
  const open = sp.get("term");
  useEffect(() => { if (open) document.getElementById(`t-${open}`)?.scrollIntoView({ block: "center" }); }, [open]);
  return (
    <Page title="Guide" subtitle="How to read this dashboard. No data background needed.">
      <Section title="What this dashboard does">
        <Card>
          <div className="space-y-2 text-[15px]">
            <p>Once or twice a day it reads the public game charts of the <b>App Store</b> in ten countries (US, China, UK, Germany, France, Spain, Italy, Türkiye, Japan, South Korea) and of three Android stores in China (<b>TapTap</b>, <b>Xiaomi</b>, <b>9Game</b>).</p>
            <p>It keeps every day's lists, so you can see which games climb, fall or are new, and which kinds of games they are.</p>
            <p>It knows <b>positions on lists</b>. It does not know downloads or revenue, and it never fills in missing data.</p>
          </div>
        </Card>
      </Section>
      <Section title="Finding an idea in six steps">
        <ol className="grid gap-3 sm:grid-cols-2">{([["Look at what changed", "/briefing", "Daily Briefing", "Read the day in a minute."], ["Pick a lead", "/radar", "Opportunity Radar", "Kinds of games with signs of demand and not too much competition."],
          ["Look for reasons against it", "/market-gaps", "Market Gaps", "Every finding lists its risks and what is missing."], ["Put its games side by side", "/compare", "Game Comparison", "Up to five games: what all of them have, and what only one has."], ["Play the games behind it", "/games", "Games", "Open three to five of them. No number replaces that."], ["Write down what you think", "/research", "Saved Research", "Keep games, notes and open questions in folders. Only you can see them."]] as const).map(([t, to, l, d], i) => (
          <li key={to} className="rounded-2xl border border-line bg-panel p-4"><p className="font-semibold"><span className="mr-2 text-accent tabular-nums">{i + 1}</span>{t}</p><p className="mt-0.5 text-sm text-muted">{d}</p><Link className="link text-sm" to={to}>{l}</Link></li>))}</ol>
      </Section>
      <Section title="From a lead to a game of your own">
        <Card><div className="space-y-2 text-[15px]"><p>The <Link className="link" to="/lab">Game Idea Lab</Link> builds ideas from your limits, from design rules and from what we see in the stores. You can also <Link className="link" to="/lab/validate">describe your own idea</Link> in Turkish or English.</p>
          <p>The Lab can also learn what you like to build: <Link className="link" to="/lab/teach">answer nine short questions</Link> or <Link className="link" to="/lab/choose">compare two ideas</Link>, then open <Link className="link" to="/lab/for-you">For You</Link>. What it learned, and how to correct or delete it, is in <Link className="link" to="/lab/me">My Design Profile</Link>. It only learns your taste, never what sells.</p>
          <p>Every sentence carries a label: seen, estimated, sorted by AI, our design choice, a guess, or not known. There is no score for success, because nobody can know it. A <Link className="link" to="/lab/planner">prototype</Link> and five people who play it tell you more than any number here.</p>
          <p>Your ideas, notes and tests are private. No analysis of the market uses them.</p></div></Card>
      </Section>
      <Section title="Technical words, in plain language" hint="Tap one to see how it is calculated and where it can mislead you.">
        <Card pad={false}><div className="divide-y divide-line">{GLOSSARY.map((g) => (
          <details key={g.key} id={`t-${g.key}`} open={open === g.key} className="scroll-mt-20">
            <summary className="min-h-11 cursor-pointer px-4 py-3"><b>{g.name}</b><span className="block text-sm text-muted sm:ml-2 sm:inline">{g.short}</span></summary>
            <dl className="space-y-2 px-4 pb-4 text-sm">{([["How it is calculated", g.how], ["Why it matters", g.why], ["What can mislead you", g.careful]] as const).map(([k, v]) => <div key={k}><dt className="font-semibold">{k}</dt><dd className="text-muted">{v}</dd></div>)}
              {g.to && <div><Link className="link" to={g.to}>See it in the data</Link></div>}</dl>
          </details>))}</div></Card>
      </Section>
      <Section title="Words on the lists">
        <Card pad={false}><dl className="divide-y divide-line">{TERMS.map(([t, d]) => <div key={t} className="px-4 py-3"><dt className="font-semibold">{t}</dt><dd className="mt-0.5 text-sm text-muted">{d}</dd></div>)}</dl></Card>
      </Section>
      <Section title="Every page">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{NAV.map((g) => (
          <div key={g.key} className="rounded-2xl border border-line bg-panel p-4"><p className="mb-1.5 text-sm font-semibold text-muted">{g.label}</p>
            <ul className="space-y-2">{g.items.map((i) => <li key={i.to} className="flex gap-2"><Icon name={i.icon} className="mt-0.5 h-4 w-4 shrink-0 text-accent" /><span className="min-w-0 text-sm"><Link to={i.to} className="font-semibold hover:text-accent">{i.label}</Link><span className="block text-xs text-muted">{i.text}</span></span></li>)}</ul></div>))}</div>
      </Section>
      <Section title="Good to know">
        <Card>
          <ul className="list-disc space-y-1.5 pl-5 text-[15px]">
            <li>TapTap, Xiaomi and 9Game are separate stores. Each list only reflects that store's users, not all of China.</li>
            <li>Your phone can show another position than ours. Tap the small i next to a position to see the country, list and time, and to compare on Apple's own page.</li>
            <li>Directions need time: about two weeks of lists for a first direction, four or more for a steady one.</li>
            <li>Market Replay shows only days we recorded. What we learned about a game later is left out, unless you ask for today's knowledge.</li>
            <li>If a list can't be read on some day, that day is left out. It never counts as a game leaving the list.</li>
            <li>Google Play's own charts aren't included because Google doesn't allow automatic reading of them.</li>
          </ul>
        </Card>
      </Section>
    </Page>
  );
}
