/** Turkish coverage: reads the source of the Lab and of everything personal, and asks for a Turkish text for every sentence in it. */
import { parseAst } from "vite";
import { afterEach, describe, expect, it } from "vitest";
import { CORE, EXPERIENCES, fill, SUPPORT, THEMES, traitName } from "../lab/design";
import { ek, MECH_TR, THEME_TR, TRAIT_TR } from "../lab/tr.design";
import { TR } from "../lab/tr";
import { cap, lazy, low, lower, setLang, T, withLang } from "./lang";

type Node = { type: string; [k: string]: unknown };
const files = import.meta.glob(["../lab/*.ts", "../taste/*.ts", "../components/lab/*.tsx", "../components/taste/*.tsx", "../pages/lab/*.tsx", "../components/ui.tsx", "!**/*.test.ts", "!**/tr*.ts"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const words = (s: string) => /[A-Za-z]{2,}/.test(s.replace(/\{\d+\}/g, "")) && !/^(tr|en|ok|bad|warn|info|none|ai|neutral|risk|opp|people|genre_\w+|loop_\w+)$/.test(s);
const FRIENDLY = [...(files["../components/ui.tsx"].split("friendlyError")[1] ?? "").matchAll(/return "([^"]+)"/g)].map((m) => m[1]);
export function collect(): Map<string, string> {
  const out = new Map<string, string>(), str = (n: Node, f: string) => { if (n.type === "Literal" && typeof n.value === "string" && words(n.value)) out.set(n.value, f); };
  for (const [f, src] of Object.entries(files)) {
    const walk = (x: unknown, table = false): void => {
      if (Array.isArray(x)) { x.forEach((y) => walk(y, table)); return; }
      if (!x || typeof x !== "object" || !("type" in x)) return;
      const n = x as Node;
      if (n.type === "TaggedTemplateExpression" && (n.tag as Node).name === "T") { const q = (n.quasi as Node).quasis as { value: { cooked: string } }[], k = q.map((p, i) => p.value.cooked + (i < q.length - 1 ? `{${i}}` : "")).join(""); if (words(k)) out.set(k, f); }
      if (n.type === "CallExpression" && ["say", "sayLab"].includes((n.callee as Node).name as string)) (n.arguments as Node[]).forEach((a) => { str(a, f); if (a.type === "ConditionalExpression") { str(a.consequent as Node, f); str(a.alternate as Node, f); } });
      if (n.type === "CallExpression" && (n.callee as Node).name === "plural") str((n.arguments as Node[])[1], f);
      const lz = n.type === "CallExpression" && (n.callee as Node).name === "lazy";
      if (table && n.type === "Literal") str(n, f);
      if (n.type === "JSXOpeningElement" && (n.name as Node).name === "Page") for (const a of n.attributes as Node[]) if (a.value) str(a.value as Node, f);
      for (const [k, v] of Object.entries(n)) if (k !== "type" && !(table && n.type === "Property" && k === "key")) walk(v, table || lz);
    };
    walk(parseAst(src, { lang: f.endsWith("tsx") ? "tsx" : "ts" }) as unknown);
  }
  for (const m of Object.values(CORE)) { out.set(m.camera, "camera"); m.systems.forEach((s) => out.set(s, "systems")); }
  for (const s of [...FRIENDLY, "Children", "Adults who want to relax", "Players who like a challenge", "low", "medium", "high"]) out.set(s, "shared");
  return out;
}
afterEach(() => setLang("en"));

describe("Turkish", () => {
  const all = collect();
  it("has a text for every sentence of the Lab", () => { const miss = [...all].filter(([k]) => !(k in TR)); if (import.meta.env.VITE_MISSING) console.log(`\n@@${JSON.stringify(miss)}@@`); expect(miss.map(([k]) => k)).toEqual([]); });
  it("uses every value of a sentence at most as often as it exists", () => { for (const [k, t] of Object.entries(TR)) { const n = new Set(k.match(/\{\d+\}/g) ?? []); for (const x of t.match(/\{\d+\}/g) ?? []) expect(n.has(x), `${k} → ${t}`).toBe(true); } });
  it("keeps the design rules the same in both languages", () => {
    for (const [k, m] of Object.entries(CORE)) { const en = withLang("en", () => [Object.keys(m.makes), Object.keys(m.takes)]), tr = withLang("tr", () => [Object.keys(m.makes), Object.keys(m.takes)]); expect(tr, k).toEqual(en); expect(MECH_TR[k].t.every((x) => x.length > 4), k).toBe(true); }
    for (const t of THEMES) expect(THEME_TR[t.key].words, t.key).toHaveLength(withLang("en", () => t.words.length));
    for (const k of [...Object.keys(CORE), ...Object.keys(SUPPORT), ...Object.values(CORE).flatMap((m) => [m.loop, ...m.genres])]) expect(TRAIT_TR[k], k).toBeTruthy();
  });
  it("leaves no braces and no English in the filled sentences", () => { withLang("tr", () => { for (const th of THEMES) for (const m of Object.values(CORE)) for (const s of [m.act, m.see, m.hard, m.choose, m.again, m.bore, m.annoy, ...Object.values(m.makes), ...Object.values(m.takes)]) { const x = fill(s!, th); expect(x).not.toMatch(/[{}*]|undefined|\b(the|and|with|your)\b/); } }); });
  it("puts the right endings on words", () => {
    const e = (w: string, ...c: string[]) => c.map((x) => ek(w, x));
    expect(e("dişli", "i", "e", "leri", "de", "in")).toEqual(["dişliyi", "dişliye", "dişlileri", "dişlide", "dişlinin"]); expect(e("mektup", "i", "ler", "de")).toEqual(["mektubu", "mektuplar", "mektupta"]);
    expect(e("yılan balığı*", "i", "ler", "leri", "den", "")).toEqual(["yılan balığını", "yılan balıkları", "yılan balıklarını", "yılan balığından", "yılan balığı"]); expect(e("çiçek", "i", "den", "lerin")).toEqual(["çiçeği", "çiçekten", "çiçeklerin"]);
    expect(e("arı", "i", "e", "ler", "le")).toEqual(["arıyı", "arıya", "arılar", "arıyla"]); expect(e("oyun odası*", "de", "ler", "leri")).toEqual(["oyun odasında", "oyun odaları", "oyun odalarını"]); expect(e("böcek", "i", "in")).toEqual(["böceği", "böceğin"]);
  });
  it("reads tables and sentences in the chosen language and falls back to English", () => {
    const t = lazy({ a: "Satisfaction", n: 3, b: { c: "no such text" } }); expect(EXPERIENCES.satisfaction).toBe("Satisfaction"); setLang("tr"); expect(t.a).toBe(TR.Satisfaction); expect(t.b.c).toBe("no such text"); expect(t.n).toBe(3); expect(T`no such ${1} text`).toBe("no such 1 text"); expect(traitName("merge")).toBe("Birleştirme");
    expect([cap("ışık"), cap("iki"), low("Işık"), lower("İKİ IŞIK")]).toEqual(["Işık", "İki", "ışık", "iki ışık"]);
  });
});
