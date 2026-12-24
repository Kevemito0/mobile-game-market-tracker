import { lazy, say, T } from "../../lib/lang";
import { useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { FindGame } from "../../components/Games";
import { COUNTRIES, genreOptions, GameIcons, mechanicOptions, Pick, WithLab } from "../../components/lab/parts";
import { Card, ErrorBox, Loading, Note, Page, Select } from "../../components/ui";
import { EXPERIENCES, type Experience } from "../../lab/design";
import type { Ctx } from "../../lab/engine";
import { labApi, useProfiles } from "../../lab/store";
import type { Profile } from "../../lab/types";
import { countryName } from "../../lib/format";
import { CAMERAS, SKILLS, STYLES, suggestions } from "../../taste/teach";

const STEPS = lazy({ liked: "Games you enjoy", disliked: "Games that are not for you", genres: "Genres", mechanics: "Mechanics", feelings: "What a player should feel", looks: "Looks and camera", skills: "Your strengths", project: "Size and risk", audience: "Players and money" } as const);
type Step = keyof typeof STEPS;
const KEYS = Object.keys(STEPS) as Step[], opts = (x: Record<string, string>) => Object.entries(x).map(([value, label]) => ({ value, label }));
/** Which fields a step owns: "no preference" and "not sure" empty exactly these. */
const OWNS: Record<Step, Partial<Profile>> = { liked: { likedGames: [] }, disliked: { dislikedGames: [] }, genres: { likedGenres: [], avoidedGenres: [] }, mechanics: { likedMechanics: [], avoidedMechanics: [] }, feelings: { experiences: [] }, looks: { styles: [], cameras: [] }, skills: { strengths: [], weaknesses: [] }, project: { complexity: null }, audience: { audience: "", countries: [], money: [] } };

export default function Teach() {
  const p = useProfiles();
  return <Page title="Teach the Lab" subtitle={T`Nine short questions about your taste. Every one can be skipped, and you can change all of it later.`}>
    {p.error && !p.data ? <ErrorBox error={p.error} retry={p.reload} /> : !p.data ? <Loading rows={5} retry={p.reload} /> : <WithLab>{(ctx) => <Steps key={p.row?.profile_id ?? 0} ctx={ctx} start={p.profile} id={p.row?.profile_id ?? null} refresh={p.refresh} />}</WithLab>}
  </Page>;
}
function Games({ ctx, value, onChange, other }: { ctx: Ctx; value: number[]; onChange: (v: number[]) => void; other: number[] }) {
  const list = useMemo(() => suggestions(ctx.atlas), [ctx]), chosen = value.flatMap((id) => { const g = ctx.atlas.byId.get(id); return g ? [g] : []; }), flip = (id: number) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id].slice(0, 20));
  const show = [...chosen, ...list.filter((g) => !value.includes(g.id) && !other.includes(g.id))];
  return <div className="space-y-3"><FindGame games={ctx.atlas.games} label={T`Find a game we track`} none={T`No game found.`} hint={T`Name`} onPick={(id) => { if (!value.includes(id) && !other.includes(id)) flip(ctx.atlas.byId.get(id)?.id ?? id); }} />
    <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{show.map((g) => { const on = value.includes(g.id); return <li key={g.id}><button type="button" aria-pressed={on} onClick={() => flip(g.id)} className={`flex min-h-14 w-full items-center gap-3 rounded-xl border p-2 text-left ${on ? "border-accent bg-accent/8" : "border-line hover:border-accent/60"}`}><GameIcons games={[g]} size={40} /><span aria-hidden="true" className="min-w-0"><span className="block truncate font-semibold">{g.name}</span><span className="block truncate text-sm text-muted">{g.genre ? ctx.label(g.genre) : g.dev}</span></span></button></li>; })}</ul>
    <p className="text-sm text-muted">{T`${value.length} chosen. The games below the search are well placed on store lists and only there to start with.`}</p></div>;
}
function Steps({ ctx, start, id, refresh }: { ctx: Ctx; start: Profile; id: number | null; refresh: () => Promise<unknown> }) {
  const [i, setI] = useState(0), [p, setP] = useState<Profile>(start), [msg, setMsg] = useState<string | null>(null), [busy, setBusy] = useState(false), nav = useNavigate(), k = KEYS[i], set = (x: Partial<Profile>) => setP((o) => ({ ...o, ...x, notSure: o.notSure.filter((n) => !n.startsWith(`${k}:`)) })), last = i === KEYS.length - 1;
  const mark = (w: "unsure" | "none") => { setP((o) => ({ ...o, ...OWNS[k], notSure: [...o.notSure.filter((n) => !n.startsWith(`${k}:`)), `${k}:${w}`] })); if (!last) setI(i + 1); };
  const save = async (end: boolean) => {
    setBusy(true); setMsg(null);
    try { const all = await labApi.profiles(), now = id ?? all.find((x) => x.active)?.profile_id ?? null, r = await labApi.saveProfile(now, now ? all.find((x) => x.profile_id === now)?.name ?? p.name : T`My profile`, { ...p, taught: end ? new Date().toISOString().slice(0, 10) : p.taught }); if (!all.find((x) => x.profile_id === r.profile_id)?.active) await labApi.activate(r.profile_id); await refresh(); if (end) nav("/lab/for-you"); else setMsg(T`Saved.`); }
    catch { setMsg(T`Not saved. Your answers are still here; try again.`); } finally { setBusy(false); }
  };
  const said = p.notSure.find((n) => n.startsWith(`${k}:`))?.split(":")[1];
  const body: Record<Step, ReactNode> = {
    liked: <Games ctx={ctx} value={p.likedGames} other={p.dislikedGames} onChange={(likedGames) => set({ likedGames })} />,
    disliked: <Games ctx={ctx} value={p.dislikedGames} other={p.likedGames} onChange={(dislikedGames) => set({ dislikedGames })} />,
    genres: <><Pick label={T`Genres I like`} value={p.likedGenres} onChange={(v) => set({ likedGenres: v, avoidedGenres: p.avoidedGenres.filter((x) => !v.includes(x)) })} options={genreOptions(ctx)} /><Pick label={T`Genres to avoid`} hint={T`Ideas in these genres are never offered.`} value={p.avoidedGenres} onChange={(v) => set({ avoidedGenres: v, likedGenres: p.likedGenres.filter((x) => !v.includes(x)) })} options={genreOptions(ctx)} /></>,
    mechanics: <><Pick label={T`Mechanics I like`} value={p.likedMechanics} onChange={(v) => set({ likedMechanics: v, avoidedMechanics: p.avoidedMechanics.filter((x) => !v.includes(x)) })} options={mechanicOptions(ctx)} /><Pick label={T`Mechanics to avoid`} hint={T`Left out of your suggestions and comparisons.`} value={p.avoidedMechanics} onChange={(v) => set({ avoidedMechanics: v, likedMechanics: p.likedMechanics.filter((x) => !v.includes(x)) })} options={mechanicOptions(ctx)} /></>,
    feelings: <Pick label={T`Choose up to three`} max={3} value={p.experiences} onChange={(v) => set({ experiences: v as Experience[] })} options={opts(EXPERIENCES)} />,
    looks: <><Pick label={T`Looks you like`} value={p.styles} onChange={(styles) => set({ styles })} options={opts(STYLES)} /><Pick label={T`Cameras you like`} value={p.cameras} onChange={(cameras) => set({ cameras })} options={opts(CAMERAS)} /><p className="text-sm text-muted">{T`Kept in your profile for your own planning. It does not sort ideas yet.`}</p></>,
    skills: <><Pick label={T`What you are good at`} value={p.strengths} onChange={(v) => set({ strengths: v, weaknesses: p.weaknesses.filter((x) => !v.includes(x)) })} options={opts(SKILLS)} /><Pick label={T`What you would rather avoid`} value={p.weaknesses} onChange={(v) => set({ weaknesses: v, strengths: p.strengths.filter((x) => !v.includes(x)) })} options={opts(SKILLS)} /><p className="text-sm text-muted">{T`Kept in your profile. Work estimates use the fields for art, animation and servers in the full profile on the Generate Ideas page.`}</p></>,
    project: <div className="grid gap-3 sm:grid-cols-2"><Select label={T`Days for a first prototype`} value={String(p.prototypeDays)} onChange={(v) => set({ prototypeDays: Number(v) })}>{[...new Set([1, 3, 5, 7, 10, 14, 21, 30, p.prototypeDays])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{T`Up to ${n}`}</option>)}</Select><Select label={T`How much may there be to think about?`} value={String(p.complexity ?? "")} onChange={(v) => set({ complexity: v ? (Number(v) as 1 | 2 | 3) : null })}><option value="">{T`No preference`}</option><option value="1">{T`Little: understood at once`}</option><option value="2">{T`Some`}</option><option value="3">{T`A lot: deep systems`}</option></Select>
      <Select label={T`Multiplayer`} value={p.multiplayer} onChange={(v) => set({ multiplayer: v as Profile["multiplayer"] })}><option value="no">{T`No`}</option><option value="maybe">{T`If it fits`}</option><option value="yes">{T`Yes, please`}</option></Select><Select label={T`Risk`} value={p.risk} onChange={(v) => set({ risk: v as Profile["risk"] })}><option value="conservative">{T`Conservative`}</option><option value="balanced">{T`Balanced`}</option><option value="experimental">{T`Experimental`}</option></Select>
      <Select label={T`Interest in unusual ideas`} value={p.learn.explore} onChange={(v) => set({ learn: { ...p.learn, explore: v as Profile["learn"]["explore"] } })}><option value="familiar">{T`Stay close to what I like`}</option><option value="balanced">{T`Balanced`}</option><option value="experimental">{T`Show me strange things`}</option></Select><Select label={T`Session length`} value={p.session} onChange={(v) => set({ session: v as Profile["session"] })}><option value="any">{T`Any`}</option><option value="short">{T`Short`}</option><option value="medium">{T`Medium`}</option><option value="long">{T`Long`}</option></Select></div>,
    audience: <><label className="block text-sm font-semibold">{T`For whom?`}<input className="field mt-1 w-full font-normal" maxLength={200} value={p.audience} placeholder={T`For example: adults on a short commute`} onChange={(e) => set({ audience: e.target.value })} /></label><Pick label={T`Target countries`} value={p.countries} onChange={(v) => set({ countries: v })} options={COUNTRIES.map((x) => ({ value: x, label: say(countryName(x)) }))} /><Pick label={T`Ways to earn money`} value={p.money} onChange={(v) => set({ money: v })} options={[["ads", T`Voluntary ads`], ["iap", T`Small purchases`], ["premium", T`Paid once`], ["subscription", T`Subscription`]].map(([value, label]) => ({ value, label }))} /></>,
  };
  return <>
    <nav aria-label={T`Questions`} className="flex flex-wrap gap-1.5">{KEYS.map((x, n) => <button key={x} type="button" aria-current={n === i ? "step" : undefined} onClick={() => setI(n)} className={`min-h-9 rounded-full border px-3 text-sm ${n === i ? "border-accent bg-accent/12 font-semibold text-accent" : "border-line"}`}>{n + 1}<span className="sr-only sm:not-sr-only">{" "}{STEPS[x]}</span></button>)}</nav>
    <Card title={T`${i + 1} of ${KEYS.length}: ${STEPS[k]}`}><div className="space-y-5">
      {said && <Note>{said === "unsure" ? T`You said: not sure. Nothing is assumed.` : T`You said: no preference. Nothing is assumed.`}</Note>}
      {body[k]}
      <div className="flex flex-wrap gap-2 border-t border-line pt-3">{last ? <button type="button" className="btn-primary" disabled={busy} onClick={() => void save(true)}>{busy ? T`Saving…` : T`Save and see my suggestions`}</button> : <button type="button" className="btn-primary" onClick={() => setI(i + 1)}>{T`Next`}</button>}
        {i > 0 && <button type="button" className="btn" onClick={() => setI(i - 1)}>{T`Back`}</button>}{!last && <button type="button" className="btn" onClick={() => setI(i + 1)}>{T`Skip`}</button>}<button type="button" className="btn" onClick={() => mark("unsure")}>{T`Not sure`}</button><button type="button" className="btn" onClick={() => mark("none")}>{T`No preference`}</button>{!last && <button type="button" className="btn" disabled={busy} onClick={() => void save(false)}>{T`Save so far`}</button>}</div>
      <p role="status" className="min-h-5 text-sm text-muted">{msg}</p></div></Card>
    <Note>{T`We only use what you say here. Team, engines and hours start from the standard profile: one experienced developer with Unity, Godot and Roblox.`}{" "}<Link className="link" to="/lab">{T`Full profile`}</Link></Note>
  </>;
}
