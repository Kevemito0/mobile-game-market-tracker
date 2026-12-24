/** Every page once, in seven groups. The sidebar, the phone menu and the search all read this list. */
export interface NavItem { to: string; icon: string; label: string; text: string; words?: string }
export interface NavGroup { key: string; label: string; items: NavItem[] }

export const NAV: NavGroup[] = [
  { key: "home", label: "Home", items: [
    { to: "/", icon: "overview", label: "Dashboard", text: "What changed, and what is worth your time today.", words: "home overview start" },
    { to: "/briefing", icon: "briefing", label: "Daily Briefing", text: "The day in plain sentences, each with a link to its data.", words: "news summary report today" },
    { to: "/watchlist", icon: "watchlist", label: "Watchlist", text: "Games you saved, with their latest positions.", words: "saved favorites" },
  ] },
  { key: "discover", label: "Discover", items: [
    { to: "/games", icon: "games", label: "Games", text: "Every game we track, by store, genre, tag and release year.", words: "explorer catalog" },
    { to: "/new", icon: "newgames", label: "New Releases", text: "Recently released games, and older games we only just spotted.", words: "new games" },
    { to: "/calendar", icon: "calendar", label: "Release Calendar", text: "Release dates by day or month, with what each date is based on.", words: "upcoming dates" },
    { to: "/universe", icon: "universe", label: "Game Universe", text: "A map of all games. Alike games lie close together.", words: "map similar embedding projection visual" },
    { to: "/developers", icon: "developers", label: "Developers", text: "Who makes the games, how often they release and how their games do.", words: "publishers companies studios" },
    { to: "/intelligence", icon: "intelligence", label: "Similar Games", text: "Games with alike descriptions, groups of games, and AI suggestions to check.", words: "clusters groups twins intelligence" },
  ] },
  { key: "market", label: "Market", items: [
    { to: "/rankings", icon: "rankings", label: "Rankings", text: "Any store list, by country and day.", words: "charts top free grossing paid" },
    { to: "/explorer", icon: "explorer", label: "Countries", text: "The same list side by side in different countries.", words: "regions markets compare" },
    { to: "/regions", icon: "regions", label: "World Map", text: "What each country plays, and Türkiye against other regions.", words: "regions world turkey europe asia" },
    { to: "/turkiye", icon: "turkiye", label: "Türkiye", text: "Turkish App Store lists and how they compare with other countries.", words: "turkey turkiye" },
    { to: "/play", icon: "play", label: "Google Play", text: "Google's own collections in 11 countries, and Android vs iOS.", words: "android editorial" },
    { to: "/genres", icon: "genres", label: "Genres", text: "Genres, their subgenres, new releases and store differences.", words: "categories" },
    { to: "/mechanics", icon: "mechanics", label: "Mechanics", text: "Which gameplay traits are common, which go together, which are rarely combined.", words: "traits combinations rules" },
    { to: "/trends", icon: "trends", label: "Game Trends", text: "Games rising, falling or staying on the lists, with the evidence.", words: "rising falling" },
    { to: "/replay", icon: "replay", label: "Market Replay", text: "Any recorded day again: positions, new and departed games.", words: "history time travel past" },
    { to: "/analytics", icon: "analytics", label: "Analytics", text: "Charts about genres, releases and countries over time.", words: "graphs statistics" },
  ] },
  { key: "intelligence", label: "Intelligence", items: [
    { to: "/radar", icon: "radar", label: "Opportunity Radar", text: "Kinds of games worth a closer look: what speaks for and against each, and what is unknown.", words: "ideas scores opportunities" },
    { to: "/trend-radar", icon: "trendradar", label: "Trend Radar", text: "Genres, mechanics and themes that gain or lose room, and what we cannot judge yet.", words: "growing emerging declining alerts" },
    { to: "/network", icon: "network", label: "Mechanic Network", text: "Which mechanics, themes and core loops appear together.", words: "graph links combinations lift" },
    { to: "/heatmap", icon: "heatmap", label: "Heatmap", text: "Genres, mechanics, themes and countries against each other.", words: "matrix grid table" },
    { to: "/compare", icon: "compare", label: "Game Comparison", text: "Up to five games side by side.", words: "versus side by side" },
    { to: "/market-gaps", icon: "gaps", label: "Market Gaps", text: "Few but well-placed games, missing traits and regional differences, with risks.", words: "market opportunities gaps underserved" },
  ] },
  { key: "lab", label: "Game Idea Lab", items: [
    { to: "/lab/for-you", icon: "foryou", label: "For You", text: "Ideas that fit you, kept apart from what the market shows.", words: "recommendations personal suggestions game idea lab oneri" },
    { to: "/lab/choose", icon: "choose", label: "Which would you rather build?", text: "Pick between two ideas and teach the Lab your taste.", words: "compare pair prefer game idea lab karsilastir" },
    { to: "/lab", icon: "lab", label: "Generate Ideas", text: "New game ideas from your limits, design rules and what we see in the stores.", words: "game idea lab concept generator brainstorm fikir" },
    { to: "/lab/validate", icon: "review", label: "Idea Validator", text: "Describe your own idea in Turkish or English and get honest feedback.", words: "check my idea game idea lab critique fikir" },
    { to: "/lab/builder", icon: "mechanics", label: "Concept Builder", text: "Change every part of an idea and shape its core loop.", words: "edit concept core loop designer game idea lab" },
    { to: "/lab/compare", icon: "compare", label: "Concept Comparison", text: "Up to four ideas side by side.", words: "compare ideas game idea lab" },
    { to: "/lab/ideas", icon: "folder", label: "My Ideas", text: "Your saved ideas with notes, status and every earlier version.", words: "library saved concepts game idea lab" },
    { to: "/lab/planner", icon: "calendar", label: "Prototype Planner", text: "What to build in one, three, seven or fourteen days, for Unity or Godot.", words: "prototype mvp plan unity godot game idea lab" },
    { to: "/lab/me", icon: "me", label: "My Design Profile", text: "What you told the Lab, what it learned, and how to correct it.", words: "taste preferences privacy reset export game idea lab zevk" },
    { to: "/lab/teach", icon: "teach", label: "Teach the Lab", text: "Nine short questions about your taste.", words: "onboarding setup preferences game idea lab ogret" },
    { to: "/lab/tests", icon: "health", label: "Experiment Results", text: "What happened when real people played your prototype.", words: "playtest experiments validation game idea lab" },
  ] },
  { key: "research", label: "Research", items: [
    { to: "/radar?tab=research", icon: "next", label: "Research Next", text: "Where an hour of research may teach you the most.", words: "priority to do" },
    { to: "/research", icon: "research", label: "Saved Research", text: "Your saved games, ideas, notes and followed developers.", words: "notes folders tags bookmarks favorites follow" },
    { to: "/reports", icon: "reports", label: "External Reports", text: "Outside estimates, benchmarks and search interest, kept apart from our data.", words: "market reports benchmarks" },
    { to: "/market", icon: "market", label: "Market Estimates", text: "Downloads, spending and genre growth as other sources estimate them.", words: "market intelligence revenue downloads" },
    { to: "/opportunities", icon: "opportunities", label: "Genre Evidence", text: "All we know about each genre side by side, and what is missing.", words: "opportunity explorer" },
    { to: "/sources", icon: "sources", label: "Source Explorer", text: "Every list we read: its address, how fresh it is and where to check it yourself.", words: "provenance feeds origin" },
  ] },
  { key: "system", label: "System", items: [
    { to: "/health", icon: "health", label: "Data Health", text: "How complete our data is, what is missing, and what to fix first.", words: "quality coverage" },
    { to: "/status", icon: "status", label: "Collection Status", text: "Whether today's collection worked.", words: "data status freshness runs" },
    { to: "/review", icon: "review", label: "Quick Review", text: "Check a few games a day. It shows how good the AI is, and teaches it.", words: "verify check labels" },
    { to: "/reports/import", icon: "import", label: "Import Center", text: "Bring in outside files: check first, confirm matches, undo if needed.", words: "upload csv json" },
    { to: "/settings", icon: "settings", label: "Settings", text: "Your home page, look of the app and account.", words: "preferences theme customize sign out widgets" },
    { to: "/guide", icon: "guide", label: "Guide", text: "How to read this dashboard, and what every word means.", words: "help glossary explain" },
  ] },
];
export const ALL_PAGES = NAV.flatMap((g) => g.items);

const find = (to: string) => ALL_PAGES.find((i) => i.to === to)!;
/** Phone tab bar: four pages and the menu. */
export const TABS = [find("/"), find("/rankings"), find("/radar"), find("/watchlist"), { to: "/more", icon: "menu", label: "Menu", text: "" }];
export const SHORT: Record<string, string> = { "/": "Home", "/radar": "Ideas", "/watchlist": "Watchlist" };

/** Which item the address belongs to: the longest matching path; an item with a query wins only when the query matches too. */
export function activeItem(pathname: string, search: string): string | null {
  const sp = new URLSearchParams(search);
  const hit = (to: string) => {
    const [p, q] = to.split("?");
    if (p === "/" ? pathname !== "/" : pathname !== p && !pathname.startsWith(`${p}/`)) return 0;
    if (!q) return p.length;
    return [...new URLSearchParams(q)].every(([k, v]) => sp.get(k) === v) ? p.length + 100 : 0;
  };
  const best = ALL_PAGES.map((i) => ({ to: i.to, n: hit(i.to) })).filter((x) => x.n).sort((a, b) => b.n - a.n)[0];
  if (best) return best.to;
  return pathname.startsWith("/game/") ? "/games" : null;
}

/* Filters stay when you leave a page and come back through the menu. A picked day or one opened item does not:
 * an old day must never look like today. */
const FORGET = ["day", "opp", "id", "from", "to", "tab", "q", "cmp", "game", "node", "link", "cell", "g", "lens", "trait", "ids", "new"];
const KEY = "filters:";
export function rememberFilters(pathname: string, search: string) {
  const sp = new URLSearchParams(search);
  FORGET.forEach((k) => sp.delete(k));
  try { if ([...sp].length) sessionStorage.setItem(KEY + pathname, sp.toString()); else sessionStorage.removeItem(KEY + pathname); } catch { /* private mode */ }
}
export function withFilters(to: string): string {
  const [p, q] = to.split("?");
  let kept = "";
  try { kept = sessionStorage.getItem(KEY + p) ?? ""; } catch { /* private mode */ }
  const sp = new URLSearchParams(kept);
  for (const [k, v] of new URLSearchParams(q ?? "")) sp.set(k, v);
  const s = sp.toString();
  return s ? `${p}?${s}` : p;
}
