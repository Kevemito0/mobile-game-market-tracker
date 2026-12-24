import { Link } from "react-router-dom";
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
  ["Up to date / stale", "A list is up to date when we read it fully in the last 36 hours."],
  ["Market reports", "Numbers from other companies' public reports or from Google Trends files you uploaded. Always shown apart from our own data, with a link to where they came from."],
  ["Actual / Estimate / Derived", "Actual = measured by the source. Estimate = the source's own model or guess (real numbers can be quite different). Derived = calculated from other data, like a 0–100 index."],
  ["Opportunity Explorer", "Puts everything we know about a kind of game side by side: where it ranks, whether it is moving, outside growth and interest figures, and hand-checked gameplay. It shows no score until all of that has real data."],
];

export default function Guide() {
  return (
    <Page title="Guide" subtitle="How to read this dashboard — no data background needed.">
      <Section title="What this dashboard does">
        <Card>
          <div className="space-y-2 text-[15px]">
            <p>Every day it reads the public game charts of the <b>App Store</b> in 7 countries (US, China, UK, Germany, France, Spain, Italy) and of three Android stores in China (<b>TapTap</b>, <b>Xiaomi</b>, <b>9Game</b>).</p>
            <p>It keeps every day's lists, so you can see which games are climbing, falling or new, and how a game has done over time.</p>
            <p>It shows <b>positions on lists</b> only. It does not know download numbers or revenue, and it never guesses missing data.</p>
          </div>
        </Card>
      </Section>

      <Section title="Where to start">
        <div className="grid gap-3 sm:grid-cols-2">
          {[
            ["/", "🏠 Home", "Today's number ones, the biggest movers and new arrivals."],
            ["/rankings", "📊 Rankings", "Any full list. Tap a game for its details."],
            ["/trend-radar", "🛰️ Trend Radar", "Which kinds of games are growing, slowing or filling up, and how sure we can be."],
            ["/trends", "📈 Trends", "Patterns over a week or a month, each with a reason."],
            ["/explorer", "🌍 Countries", "The same list side by side in different countries."],
            ["/watchlist", "⭐ Watchlist", "Games you save, with their position today."],
            ["/reports", "📄 Market reports", "Outside estimates and benchmarks, kept apart from our data."],
            ["/opportunities", "🧭 Opportunities", "What we know about each kind of game — and what's missing."],
            ["/status", "🩺 Data status", "Whether today's collection worked."],
          ].map(([to, title, text]) => (
            <Link key={to} to={to} className="rounded-2xl border border-line bg-panel p-4 hover:border-accent/60">
              <p className="font-semibold">{title}</p>
              <p className="mt-0.5 text-sm text-muted">{text}</p>
            </Link>
          ))}
        </div>
      </Section>

      <Section title="Words you'll see">
        <Card pad={false}>
          <dl className="divide-y divide-line">
            {TERMS.map(([t, d]) => (
              <div key={t} className="px-4 py-3">
                <dt className="font-semibold">{t}</dt>
                <dd className="mt-0.5 text-sm text-muted">{d}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </Section>

      <Section title="Good to know">
        <Card>
          <ul className="list-disc space-y-1.5 pl-5 text-[15px]">
            <li>TapTap, Xiaomi and 9Game are separate stores. Each list only reflects that store's users, not all of China.</li>
            <li>Trends need time: about a week of data for weekly patterns and a month for monthly ones.</li>
            <li>If a store can't be read on some day, that day is simply skipped — it is never counted as a game leaving the list.</li>
            <li>Google Play's own charts aren't included because the site doesn't allow automated reading of them.</li>
          </ul>
        </Card>
      </Section>
    </Page>
  );
}
