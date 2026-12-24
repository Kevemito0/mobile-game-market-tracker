/** Shows an idea in another language. Sentences that our rules wrote are written again; whatever the user changed stays exactly as it is.
 *  Evidence is only written again while it rests on the same day of data: a saved report must keep saying what it said then. */
import { getLang, say, withLang, type Lang } from "../lib/lang";
import { write, type Ctx } from "./engine";
import { constraintsOf, makeReport, reasonOf, specOf } from "./generate";
import type { Concept, Design, Profile } from "./types";

const KEEP = new Set<keyof Design>(["title", "genre", "genre2", "main", "second", "supports", "theme", "setting", "coreLoop", "targets"]);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const seen = new WeakMap<Concept, Map<string, Concept>>();
export const langOf = (c: Concept): Lang => c.origin.lang ?? "en";
/** `ctx` must speak the target language; `old` the language the idea was written in. */
export function relang(ctx: Ctx, old: Ctx, c: Concept, p: Profile, to: Lang = getLang()): Concept {
  const from = langOf(c); if (from === to) return c;
  const k = `${to}|${ctx.day}|${p.name}`, hit = seen.get(c)?.get(k); if (hit) return hit;
  const spec = { ...specOf(c.design), theme: c.design.theme }, o = { profile: p, constraints: c.origin.limits ?? constraintsOf(p), feeling: c.origin.feeling, seed: c.origin.seed, mode: c.origin.mode };
  const was = withLang(from, () => write(old, spec, o)), now = withLang(to, () => write(ctx, spec, o)), design = { ...c.design } as Record<string, unknown>;
  for (const f of Object.keys(now) as (keyof Design)[]) if (!KEEP.has(f) && same(design[f], was[f])) design[f] = now[f];
  // one changed step of the loop does not hold back the others
  const L = c.design.loops; if (!same(L, was.loops)) design.loops = { moment: L.moment.map((n, i) => (n.text === was.loops.moment[i]?.text ? now.loops.moment[i] : n)), session: L.session.map((x, i) => (x === was.loops.session[i] ? now.loops.session[i] : x)), long: L.long.map((x, i) => (x === was.loops.long[i] ? now.loops.long[i] : x)) };
  let report = c.report, lang = from;
  if (report.dataDay === ctx.day) {
    const texts = new Map(report.originality.close.filter((x) => x.text !== null).map((x) => [x.id, x.text!])), r = withLang(to, () => makeReport(ctx, specOf(c.design), p, report.market, texts.size ? texts : undefined));
    report = { ...r, objectives: report.objectives, answered: report.answered, computed: report.computed, effort: { ...r.effort, days: report.effort.days } }; lang = to;
  }
  const first = c.origin.reason, reason = lang === to && withLang(from, () => reasonOf(old, c, p)) === first ? withLang(to, () => reasonOf(ctx, c, p)) ?? first : withLang(to, () => say(first));
  const out: Concept = { ...c, design: design as unknown as Design, report, origin: { ...c.origin, reason, lang: to, ...(lang === to ? {} : { evidenceLang: from }) } };
  (seen.get(c) ?? seen.set(c, new Map()).get(c)!).set(k, out);
  return out;
}
