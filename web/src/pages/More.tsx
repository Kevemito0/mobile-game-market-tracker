import { Link } from "react-router-dom";
import { Icon } from "../components/Layout";
import { Page } from "../components/ui";

const ITEMS = [
  { to: "/radar", icon: "radar", title: "Opportunity Radar", text: "Game ideas worth a closer look: what supports them, what speaks against them, and what is still unknown." },
  { to: "/trend-radar", icon: "trendradar", title: "Trend Radar", text: "Genres, mechanics and themes that gain or lose room on the charts, with alerts and data readiness." },
  { to: "/trends", icon: "trends", title: "Trends", text: "Games rising, falling or staying on the charts, with the evidence for each." },
  { to: "/new", icon: "newgames", title: "New games", text: "Recently released games, and older games we only just spotted." },
  { to: "/calendar", icon: "calendar", title: "Release calendar", text: "Release dates by day or month, with what each date is based on." },
  { to: "/games", icon: "games", title: "Game explorer", text: "Every game we track, by store, genre, tag and release year." },
  { to: "/developers", icon: "developers", title: "Developers", text: "Who makes the games, how often they release and how their games do. Includes small developers with strong games." },
  { to: "/genres", icon: "genres", title: "Genres", text: "Genres, their subgenres, new releases and App Store vs Google Play." },
  { to: "/intelligence", icon: "intelligence", title: "Game intelligence", text: "What games are about, similar games, game groups, and checking AI suggestions." },
  { to: "/review", icon: "review", title: "Quick review", text: "Check a few games a day on your phone. It shows how good the AI is, and teaches it." },
  { to: "/market-gaps", icon: "gaps", title: "Market opportunities", text: "Groups of games that are few but well placed, missing traits and regional differences — with evidence and risks." },
  { to: "/mechanics", icon: "mechanics", title: "Mechanics", text: "Which gameplay traits are common, which go together, and which combinations are rare." },
  { to: "/turkiye", icon: "turkiye", title: "Türkiye", text: "Turkish App Store lists and how they compare with other countries." },
  { to: "/play", icon: "play", title: "Google Play", text: "Google's game lists in 11 countries, store details, and Android vs iOS." },
  { to: "/market", icon: "market", title: "Market intelligence", text: "Downloads, spending and genre growth as other sources estimate them, plus release news." },
  { to: "/explorer", icon: "explorer", title: "Countries", text: "The same list side by side in different countries." },
  { to: "/reports", icon: "reports", title: "Market reports", text: "Outside estimates, benchmarks and search interest — kept apart from our data." },
  { to: "/opportunities", icon: "opportunities", title: "Opportunity Explorer", text: "What we know about each kind of game, and what's missing." },
  { to: "/reports/import", icon: "import", title: "Import center", text: "Bring in outside files: check first, confirm matches, undo if needed." },
  { to: "/health", icon: "health", title: "Data health", text: "How complete our data is, what is missing, and what to fix first." },
  { to: "/status", icon: "status", title: "Data status", text: "Whether today's collection worked." },
  { to: "/guide", icon: "guide", title: "Guide", text: "What every word on this dashboard means." },
];

export default function More() {
  return (
    <Page title="More">
      <ul className="space-y-2">
        {ITEMS.map((i) => (
          <li key={i.to}>
            <Link to={i.to} className="flex items-center gap-3 rounded-2xl border border-line bg-panel p-4 hover:border-accent/60">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent/12 text-accent"><Icon name={i.icon} /></span>
              <span className="min-w-0"><span className="block font-semibold">{i.title}</span><span className="block text-sm text-muted">{i.text}</span></span>
            </Link>
          </li>
        ))}
      </ul>
    </Page>
  );
}
