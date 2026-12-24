/** Shapes of the Game Idea Lab. A concept is a design proposal; what we measured lives only in `evidence`. */
import { lazy, type Lang } from "../lib/lang";
import type { Experience } from "./design";

export const SCHEMA_VERSION = 1, ENGINE_VERSION = "lab-1";
export type Kind = "observed" | "estimate" | "ai" | "design" | "assumption" | "missing";
export const KIND: Record<Kind, { label: string; tone: "ok" | "info" | "ai" | "neutral" | "warn" | "none"; help: string }> = lazy({
  observed: { label: "Observed", tone: "ok", help: "Counted in the stores and lists we read." },
  estimate: { label: "Estimate", tone: "info", help: "Worked out by one of our analyses. It carries uncertainty." },
  ai: { label: "AI label", tone: "ai", help: "Rests on traits that an AI read from store descriptions." },
  design: { label: "Design choice", tone: "neutral", help: "Invented for this idea by our design rules. Not a fact about the market." },
  assumption: { label: "Assumption", tone: "warn", help: "Must be true for the idea to work. Nobody has tested it." },
  missing: { label: "Not known", tone: "none", help: "Evidence we do not have." },
});
export interface Fact { id: string; kind: Kind; topic: string; text: string; for?: "for" | "against"; n?: number; games?: number[]; source: string; link?: string }

export type Mode = "gap" | "fusion" | "transfer" | "regional" | "constraints" | "reverse" | "surprise" | "own";
export const MODES: Record<Mode, { label: string; text: string }> = lazy({
  gap: { label: "Market gaps", text: "Start from kinds of games that do well with few or weak rivals in our data." },
  fusion: { label: "Mechanic fusion", text: "Join two mechanics where one makes what the other needs." },
  transfer: { label: "Genre transfer", text: "Take a mechanic that does well in one genre into another genre." },
  regional: { label: "Regional idea", text: "What other countries play and your target country has little of." },
  constraints: { label: "Small and doable", text: "The smallest projects that fit your limits come first." },
  reverse: { label: "Start from a feeling", text: "Pick what the player should feel; the mechanics follow." },
  surprise: { label: "Surprise me", text: "Unusual mixes with a reason to work. Little or no market evidence." },
  own: { label: "My own idea", text: "Written by you." },
});

export interface Constraints { offline: boolean; noMultiplayer: boolean; noBackend: boolean; oneFinger: boolean; twoD: boolean; maxDays: number; maxArt: 1 | 2 | 3; platforms: string[] }
export interface Profile {
  name: string; team: number; experience: "beginner" | "some" | "experienced"; engines: string[]; art: 1 | 2 | 3; animation: 1 | 2 | 3; hoursWeek: number | null; prototypeDays: number;
  budget: string; platforms: string[]; likedGenres: string[]; avoidedGenres: string[]; likedMechanics: string[]; multiplayer: "no" | "maybe" | "yes"; backend: "none" | "some" | "good";
  money: string[]; audience: string; countries: string[]; session: "any" | "short" | "medium" | "long"; risk: "conservative" | "balanced" | "experimental"; originality: 0 | 1 | 2; licensedAssets: boolean; note: string;
  /** what the user told us in "Teach the Lab". Stated, never worked out; an empty list means "not said" */
  likedGames: number[]; dislikedGames: number[]; avoidedMechanics: string[]; experiences: Experience[]; styles: string[]; cameras: string[]; strengths: string[]; weaknesses: string[]; complexity: 1 | 2 | 3 | null; notSure: string[]; taught: string | null;
  /** how the Lab may learn. Off = nothing is learned and nothing learned is used */
  learn: { on: boolean; explore: "familiar" | "balanced" | "experimental"; blocked: string[] };
}
export const DEFAULT_PROFILE: Profile = {
  name: "My profile", team: 1, experience: "experienced", engines: ["Unity", "Godot", "Roblox"], art: 1, animation: 1, hoursWeek: null, prototypeDays: 7, budget: "", platforms: ["Android", "iOS"], likedGenres: [], avoidedGenres: [],
  likedMechanics: [], multiplayer: "maybe", backend: "some", money: [], audience: "", countries: [], session: "any", risk: "balanced", originality: 1, licensedAssets: true, note: "",
  likedGames: [], dislikedGames: [], avoidedMechanics: [], experiences: [], styles: [], cameras: [], strengths: [], weaknesses: [], complexity: null, notSure: [], taught: null, learn: { on: true, explore: "balanced", blocked: [] },
};

export interface Request { mode: Mode; seed: number; profile: Profile; constraints: Constraints; genres: string[]; mechanics: string[]; avoid: string[]; country: string; feeling: Experience | null; theme: string | null; risk: Profile["risk"]; weights: Weights }
export type Objective = "market" | "competition" | "different" | "compat" | "effort" | "certainty" | "personal";
export type Weights = Record<Objective, 0 | 1 | 2 | 3>;
export const OBJECTIVES: Record<Objective, { label: string; help: string }> = lazy({
  market: { label: "Market evidence", help: "How well comparable games do on the lists we read. It belongs to those games, not to this idea." },
  competition: { label: "Room", help: "How few, and how weak, the comparable games are in our data. Little competition is not proof that players want it." },
  different: { label: "Difference", help: "How far the closest game we know is from this idea. Only within our data, not worldwide." },
  compat: { label: "Fit of the mechanics", help: "How well the mechanics go together, by design rules and by what we observed." },
  effort: { label: "Small effort", help: "Fewer days, less art and less content by our effort rules." },
  certainty: { label: "Evidence we have", help: "How many of the questions about the market we can answer for this idea." },
  personal: { label: "Your taste", help: "Match with your profile. Never mixed into the market numbers." },
});
export const DEFAULT_WEIGHTS: Weights = { market: 2, competition: 1, different: 2, compat: 2, effort: 2, certainty: 1, personal: 1 };

export interface LoopNode { key: "action" | "feedback" | "challenge" | "reward" | "decision" | "progress" | "repeat"; text: string }
export interface Loops { moment: LoopNode[]; session: string[]; long: string[] }
export interface Targets { interaction: number; choice: number; reward: number; failure: number; upgrade: number; replay: number }

/** The editable design. Every field is a design choice of ours or of the user, never a measurement. */
export interface Design {
  title: string; pitch: string; audience: string; genre: string; genre2: string | null; main: string; second: string | null; supports: string[]; theme: string; setting: string | null; fantasy: string; coreLoop: string;
  input: string; camera: string; session: string; win: string; fail: string; progression: string; meta: string; economy: string; rewards: string; skill: string; difficulty: string; replay: string; social: string;
  money: string[]; art: string; tech: string[]; limits: string[]; usp: string; interaction: string; twist: string;
  loops: Loops; targets: Targets; keep: string[]; quit: string[]; decision: string; enjoyment: string; frustration: string; boredom: string; weakest: string; assumptions: string[];
}
export type Field = keyof Design;
export interface Pair { a: string; b: string; level: "observed" | "designed" | "inferred" | "unknown" | "clash"; why: string[]; doubts: string[]; n: number; expected: number; low: number; lift: number | null; graph: { common: number; jaccard: number; adar: number; allocation: number; percentile: number | null } | null }
export interface Close { id: number; name: string; overlap: number; shared: string[]; text: number | null; sameGenre: boolean; sameLoop: boolean; best: number | null }
export interface Originality { close: Close[]; common: string[]; uncommon: string[]; differ: string[]; unknown: string[]; nearest: number; duplicate: boolean; games: number }
export interface Effort { days: [number, number]; parts: { label: string; days: number }[]; art: 1 | 2 | 3; content: 1 | 2 | 3; risk: 1 | 2 | 3; reasons: string[]; scope: 1 | 3 | 7 | 14; team: string }
export interface Report { facts: Fact[]; pairs: Pair[]; originality: Originality; effort: Effort; objectives: Record<Objective, number | null>; answered: [number, number]; against: string[]; market: string | null; dataDay: string; computed: string }
export interface Concept { schema: number; key: string; design: Design; report: Report; origin: { mode: Mode; seed: number; engine: string; rules: string; dataDay: string; reason: string; parent?: string; limits?: Constraints; lang?: Lang; evidenceLang?: Lang; feeling?: Experience | null }; locked: Field[] }

export const STATUSES = ["generated", "interested", "researching", "prototype_candidate", "prototyping", "testing", "in_development", "archived"] as const;
export type Status = (typeof STATUSES)[number];
export const STATUS_LABEL: Record<Status, string> = lazy({ generated: "Generated", interested: "Interested", researching: "Researching", prototype_candidate: "Prototype candidate", prototyping: "Prototyping", testing: "Testing", in_development: "In development", archived: "Archived" });
