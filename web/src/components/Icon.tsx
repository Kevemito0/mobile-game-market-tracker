/** Line icons on a 24-pixel grid; one path each. Always next to a word or with an aria-label on the button. */
const ICONS: Record<string, string> = {
  overview: "M3 12l9-8 9 8M5 10v10h5v-6h4v6h5V10",
  rankings: "M4 19h4V9H4zm6 0h4V5h-4zm6 0h4v-7h-4z",
  trendradar: "M3 19c4 0 5-9 9-9s4 4 9-6M17 4h4v4M3 5v14h18",
  trends: "M3 17l6-6 4 4 8-8M15 7h6v6",
  explorer: "M12 21a9 9 0 100-18 9 9 0 000 18zM3.6 9h16.8M3.6 15h16.8M12 3a14 14 0 010 18M12 3a14 14 0 000 18",
  watchlist: "M12 17.3l-6.2 3.7 1.6-7L2 9.2l7.1-.6L12 2l2.9 6.6 7.1.6-5.4 4.8 1.6 7z",
  status: "M12 8v4l3 2M12 21a9 9 0 110-18 9 9 0 010 18z",
  guide: "M9.1 9a3 3 0 015.8 1c0 2-3 3-3 3M12 17h.01M12 21a9 9 0 110-18 9 9 0 010 18z",
  reports: "M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6",
  opportunities: "M12 3l2.5 5.5L20 9l-4 4 1 6-5-3-5 3 1-6-4-4 5.5-.5z",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  market: "M3 3v18h18M7 15l3-4 3 2 5-7",
  turkiye: "M12 21a9 9 0 100-18 9 9 0 000 18zM14.5 9.5a3.5 3.5 0 100 5M16 12l3-1-1.9 2.4V11.6L19 13z",
  play: "M6 3.5v17l14-8.5z",
  newgames: "M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6",
  calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  games: "M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-4.3-4.3",
  genres: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  analytics: "M12 3a9 9 0 109 9h-9zM15 3.5A9 9 0 0120.5 9H15z",
  gaps: "M4 20V4M4 20h16M8 15l3-4 3 2 5-6M17 7h2v2",
  radar: "M12 21a9 9 0 100-18 9 9 0 000 18zM12 16a4 4 0 100-8 4 4 0 000 8zM12 12l6-6",
  mechanics: "M7 7m-3 0a3 3 0 106 0 3 3 0 10-6 0M17 7m-3 0a3 3 0 106 0 3 3 0 10-6 0M12 17m-3 0a3 3 0 106 0 3 3 0 10-6 0M9 9l2 5M15 9l-2 5M10 7h4",
  health: "M3 12h4l2-6 4 12 3-8 1 2h4",
  developers: "M4 21V8l8-5 8 5v13M4 21h16M9 21v-5h6v5M9 11h.01M15 11h.01",
  review: "M4 5h16v14H4zM8 12l3 3 5-6",
  import: "M12 4v11m0 0l-4-4m4 4l4-4M5 20h14",
  intelligence: "M12 3l1.8 4.2L18 9l-4.2 1.8L12 15l-1.8-4.2L6 9l4.2-1.8zM18 15l.9 2.1L21 18l-2.1.9L18 21l-.9-2.1L15 18l2.1-.9z",
  search: "M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-4.3-4.3",
  briefing: "M5 4h11l3 3v13H5zM8 9h7M8 13h8M8 17h5",
  regions: "M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14",
  universe: "M12 12m-2.5 0a2.5 2.5 0 105 0 2.5 2.5 0 10-5 0M12 3v.01M20 8v.01M4 9v.01M6 19v.01M18 18v.01M20.5 13c-2 4-13 5-17-1M8 4.5c5-1 10 3 8.5 9.5",
  network: "M6 6m-2 0a2 2 0 104 0 2 2 0 10-4 0M18 7m-2 0a2 2 0 104 0 2 2 0 10-4 0M7 18m-2 0a2 2 0 104 0 2 2 0 10-4 0M17 17m-3 0a3 3 0 106 0 3 3 0 10-6 0M8 6l8 1M6.3 8L7 16M9 18h5M17.8 9l-.5 5",
  heatmap: "M4 4h5v5H4zM9.5 4h5v5h-5zM15 4h5v5h-5zM4 9.5h5v5H4zM15 9.5h5v5h-5zM4 15h5v5H4zM9.5 15h5v5h-5z",
  replay: "M4 12a8 8 0 108-8H7M10 1L7 4l3 3M10 9l5 3-5 3z",
  compare: "M8 4v16M16 4v16M4 8h8M4 13h8M12 9h8M12 16h8",
  research: "M5 4h14v16l-7-4-7 4z",
  next: "M4 12h13M12 6l6 6-6 6M21 5v14",
  sources: "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 7m-2 0a2 2 0 104 0 2 2 0 10-4 0M9 17m-2 0a2 2 0 104 0 2 2 0 10-4 0",
  clock: "M12 7v5l3 2M12 21a9 9 0 110-18 9 9 0 010 18z",
  check: "M5 12.5l4.5 4.5L19 7.5",
  fit: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
  close: "M6 6l12 12M18 6L6 18",
  back: "M15 5l-7 7 7 7",
  chevron: "M9 6l6 6-6 6",
  menu: "M4 7h16M4 12h16M4 17h16",
  sidebar: "M4 5h16v14H4zM9 5v14",
  up: "M12 19V5M6 11l6-6 6 6",
  down: "M12 5v14M6 13l6 6 6-6",
  info: "M12 11v5M12 8h.01M12 21a9 9 0 110-18 9 9 0 010 18z",
  warning: "M12 4l9 16H3zM12 10v4M12 17h.01",
  empty: "M4 13l2.5-7h11L20 13v6H4zM4 13h5l1.5 2.5h3L15 13h5",
  lock: "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 017 0v3",
  ext: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  play_btn: "M8 5v14l11-7z",
  pause: "M8 5v14M16 5v14",
  lab: "M9 3h6M10 3v6l-5 9a2 2 0 002 3h10a2 2 0 002-3l-5-9V3M7.5 15h9",
  plus: "M12 5v14M5 12h14",
  folder: "M3 6h6l2 2h10v11H3z",
  bell: "M6 16V11a6 6 0 1112 0v5l2 2H4zM10 21h4",
  sun: "M12 3v2m0 14v2m9-9h-2M5 12H3m15.4-6.4L17 7M7 17l-1.4 1.4m12.8 0L17 17M7 7 5.6 5.6M12 16a4 4 0 100-8 4 4 0 000 8z",
  moon: "M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z",
  signout: "M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10",
};

/** Older pages name their empty state with an emoji; those look different on every phone, so each maps to a line icon. */
const FROM_EMOJI: Record<string, string> = {
  "🗂️": "empty", "⏳": "clock", "✅": "check", "⭐": "watchlist", "🌍": "explorer", "🌱": "newgames", "📅": "calendar", "📊": "analytics", "📥": "import",
  "📭": "empty", "🔍": "search", "🔒": "lock", "🔔": "bell", "🙂": "check", "🧩": "mechanics", "🧪": "health",
};

export const hasIcon = (name: string) => name in ICONS;

export function Icon({ name, className = "h-5 w-5", fill }: { name: string; className?: string; fill?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill={fill ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[FROM_EMOJI[name] ?? name] ?? ICONS.empty} /></svg>
  );
}
