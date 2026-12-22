import { Link } from "react-router-dom";
import { Icon } from "../components/Layout";
import { Page } from "../components/ui";

const ITEMS = [
  { to: "/turkiye", icon: "turkiye", title: "Türkiye", text: "Turkish App Store lists and how they compare with other countries." },
  { to: "/play", icon: "play", title: "Google Play", text: "Google's game lists in 11 countries, store details, and Android vs iOS." },
  { to: "/market", icon: "market", title: "Market intelligence", text: "Downloads, spending and genre growth as other sources estimate them, plus release news." },
  { to: "/explorer", icon: "explorer", title: "Countries", text: "The same list side by side in different countries." },
  { to: "/reports", icon: "reports", title: "Market reports", text: "Outside estimates, benchmarks and search interest — kept apart from our data." },
  { to: "/opportunities", icon: "opportunities", title: "Opportunity Explorer", text: "What we know about each kind of game, and what's missing." },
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
