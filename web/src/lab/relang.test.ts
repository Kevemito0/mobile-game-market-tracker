import { describe, expect, it } from "vitest";
import { decode, type AtlasRaw } from "../lib/atlas";
import { withLang } from "../lib/lang";
import { critique } from "./critique";
import { CORE, traitName } from "./design";
import { makeCtx, type OppRow } from "./engine";
import { doc, markdown } from "./export";
import { generate, request } from "./generate";
import { plan } from "./plan";
import { relang } from "./relang";
import "./tr";

const KEYS = [...Object.keys(CORE), "fantasy", "sci_fi", "level_stages", "roguelike", "collection"], g: AtlasRaw["games"] = [];
for (let i = 0; i < 60; i++) g.push([i + 1, i % 4, [i % KEYS.length, (i * 7 + 3) % KEYS.length], [], [0], [], i + 1, null]);
const at = decode({ traits: KEYS, genres: ["genre_puzzle", "genre_action", "genre_strategy", "genre_simulation"], stores: ["apple_app_store"], markets: [], games: g, lists: {}, rules: [], same_tag: [], map: null, groups: [] }, { games: g.map((x) => [x[0], `Game ${x[0]}`, null, "Dev", null, []]) }, "2026-12-24T18:00:00Z");
const name = (k: string) => k.replace(/^genre_|^loop_/, "").replaceAll("_", " "), en = makeCtx(at, name, [] as OppRow[]), tr = withLang("tr", () => makeCtx(at, (k) => traitName(k, name), [] as OppRow[]));
const texts = (x: unknown, out: string[] = []): string[] => { if (typeof x === "string") out.push(x); else if (Array.isArray(x)) x.forEach((y) => texts(y, out)); else if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) if (!["key", "link", "id", "shared", "missing", "close", "a", "b", "level", "traits", "genre", "genre2", "main", "second", "theme", "setting", "supports", "coreLoop", "origin", "kind", "for", "belief"].includes(k)) texts(v, out); return out; };
const ENGLISH = /\b(the|and|with|your|of|is|are|this|that|to|you|we|days?|games?)\b|undefined|[{}*]/;

describe("ideas in Turkish", () => {
  it("contain no English sentence, no braces and no holes, in any way of generating", () => {
    withLang("tr", () => { for (const mode of ["fusion", "transfer", "constraints", "reverse", "surprise"] as const) { const q = request({ mode, seed: 4, feeling: mode === "reverse" ? "strategy" : null }); for (const c of generate(tr, q).concepts.slice(0, 6)) for (const s of texts([c.design, c.report, c.origin.reason, critique(tr, c, q), plan(c, "Unity", 7, tr.label, 1), plan(c, "Godot", 1, tr.label, 1)])) expect(s.replace(/Game \d+|Input System|\w+\.(cs|gd|unity|tscn|asset|tres)/g, "")).not.toMatch(ENGLISH); } });
  });
  it("say the same as the English ones: same mechanics, numbers and limits", () => {
    const q = request({ mode: "fusion", seed: 9 }), a = withLang("en", () => generate(en, q).concepts), b = withLang("tr", () => generate(tr, q).concepts);
    expect(b.map((c) => c.key)).toEqual(a.map((c) => c.key)); expect(b.map((c) => [c.report.effort.days, c.report.objectives, c.report.answered])).toEqual(a.map((c) => [c.report.effort.days, c.report.objectives, c.report.answered]));
  });
});
describe("showing a saved idea in the other language", () => {
  const q = request({ mode: "fusion", seed: 9 }), c = withLang("en", () => generate(en, q).concepts[0]), mine = { ...c, design: { ...c.design, win: "My own goal", loops: { ...c.design.loops, moment: c.design.loops.moment.map((m, i) => (i === 2 ? { ...m, text: "My own danger" } : m)) } } };
  it("writes our sentences again and keeps the user's own", () => {
    const t = relang(tr, en, mine, q.profile, "tr"); expect(t.origin.lang).toBe("tr"); expect(t.design.title).toBe(c.design.title); expect(t.design.win).toBe("My own goal"); expect(t.design.loops.moment[2].text).toBe("My own danger"); expect(t.design.loops.moment[0].text).not.toBe(c.design.loops.moment[0].text);
    expect(t.design.pitch).not.toMatch(ENGLISH); expect(t.origin.reason).not.toMatch(ENGLISH); expect([t.report.effort.days, t.report.objectives]).toEqual([c.report.effort.days, c.report.objectives]);
    const back = relang(en, tr, t, q.profile, "en"); expect(back.design).toEqual(mine.design); expect(back.origin.reason).toBe(c.origin.reason);
  });
  it("leaves a report of another day as it was written, and says so", () => {
    const old = { ...c, report: { ...c.report, dataDay: "2026-11-01" } }, t = relang(tr, en, old, q.profile, "tr"); expect(t.report).toEqual(old.report); expect(t.origin.evidenceLang).toBe("en"); expect(markdown(doc(t, tr.label, "tr", { engine: "Unity", scope: 3 }))).toContain("yazıldıkları gibi");
  });
});
