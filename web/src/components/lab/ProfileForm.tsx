import { useState } from "react";
import type { Ctx } from "../../lab/engine";
import { labApi, useProfiles } from "../../lab/store";
import { DEFAULT_PROFILE, type Profile } from "../../lab/types";
import { countryName } from "../../lib/format";
import { Note, Select } from "../ui";
import { COUNTRIES, genreOptions, mechanicOptions, Pick, Toggle } from "./parts";

const Num = ({ label, value, onChange, min = 1, max }: { label: string; value: number | null; onChange: (n: number | null) => void; min?: number; max: number }) => <label className="flex flex-col gap-1 text-xs font-semibold text-muted">{label}<input type="number" inputMode="numeric" className="field" min={min} max={max} value={value ?? ""} placeholder="Not set" onChange={(e) => onChange(e.target.value === "" ? null : Math.max(min, Math.min(max, Math.round(Number(e.target.value)))))} /></label>;
/** Who makes the game. Private, several can be kept, and nothing about money is assumed. */
export function ProfileForm({ ctx, done }: { ctx: Ctx; done: () => void }) {
  const q = useProfiles(), [id, setId] = useState<number | null>(q.row?.profile_id ?? null), [p, setP] = useState<Profile>(q.profile), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false), set = (x: Partial<Profile>) => setP({ ...p, ...x });
  const open = (v: string) => { const r = q.data?.find((x) => String(x.profile_id) === v); setId(r?.profile_id ?? null); setP(r ? { ...DEFAULT_PROFILE, ...r.data, name: r.name } : { ...DEFAULT_PROFILE, name: `Profile ${(q.data?.length ?? 0) + 1}` }); };
  const run = async (f: () => Promise<void>) => { setBusy(true); setErr(null); try { await f(); await q.refresh(); done(); } catch (e) { setErr(/duplicate|unique/i.test(String((e as Error).message)) ? "A profile with this name exists already." : "Not saved. Try again."); } finally { setBusy(false); } };
  const lvl = (k: "art" | "animation", label: string) => <Select label={label} value={String(p[k])} onChange={(v) => set({ [k]: Number(v) as 1 | 2 | 3 })}><option value="1">Little: simple shapes</option><option value="2">Some: a small set of my own</option><option value="3">Good: a full style</option></Select>;
  return (
    <form className="space-y-5 p-4" onSubmit={(e) => { e.preventDefault(); void run(async () => { const r = await labApi.saveProfile(id, p.name.trim() || "My profile", p); await labApi.activate(r.profile_id); }); }}>
      <div className="grid gap-2 sm:grid-cols-2"><Select label="Profile" value={String(id ?? "")} onChange={open}><option value="">{q.data?.length ? "New profile" : "Not saved yet"}</option>{q.data?.map((r) => <option key={r.profile_id} value={r.profile_id}>{r.name}{r.active ? " (in use)" : ""}</option>)}</Select>
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted">Name<input className="field" maxLength={80} value={p.name} onChange={(e) => set({ name: e.target.value })} /></label></div>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-3"><Num label="People in the team" value={p.team} max={50} onChange={(n) => set({ team: n ?? 1 })} />
        <Select label="Programming" value={p.experience} onChange={(v) => set({ experience: v as Profile["experience"] })}><option value="beginner">Beginner</option><option value="some">Some experience</option><option value="experienced">Experienced</option></Select>
        <Num label="Hours a week" value={p.hoursWeek} max={100} onChange={(n) => set({ hoursWeek: n })} /><Num label="Days for a first prototype" value={p.prototypeDays} max={30} onChange={(n) => set({ prototypeDays: n ?? 7 })} />{lvl("art", "Own art")}{lvl("animation", "Own animation")}
        <Select label="Server experience" value={p.backend} onChange={(v) => set({ backend: v as Profile["backend"] })}><option value="none">None: no servers</option><option value="some">Some</option><option value="good">Good</option></Select>
        <Select label="Multiplayer" value={p.multiplayer} onChange={(v) => set({ multiplayer: v as Profile["multiplayer"] })}><option value="no">No</option><option value="maybe">If it fits</option><option value="yes">Yes, please</option></Select>
        <Select label="Session length" value={p.session} onChange={(v) => set({ session: v as Profile["session"] })}><option value="any">Any</option><option value="short">Short</option><option value="medium">Medium</option><option value="long">Long</option></Select>
        <Select label="Risk" value={p.risk} onChange={(v) => set({ risk: v as Profile["risk"] })}><option value="conservative">Conservative</option><option value="balanced">Balanced</option><option value="experimental">Experimental</option></Select>
        <Select label="Difference from known games" value={String(p.originality)} onChange={(v) => set({ originality: Number(v) as 0 | 1 | 2 })}><option value="0">Any</option><option value="1">No exact twins</option><option value="2">Clearly different</option></Select>
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted">Budget, in your words<input className="field" maxLength={200} value={p.budget} placeholder="Not set" onChange={(e) => set({ budget: e.target.value })} /></label></div>
      <Toggle label="I can use licensed or free assets" checked={p.licensedAssets} onChange={(v) => set({ licensedAssets: v })} />
      <Pick label="Engines" value={p.engines} onChange={(v) => set({ engines: v })} options={["Unity", "Godot", "Roblox", "Unreal", "Web"].map((x) => ({ value: x, label: x }))} /><Pick label="Platforms" value={p.platforms} onChange={(v) => set({ platforms: v })} options={["Android", "iOS", "PC", "Web"].map((x) => ({ value: x, label: x }))} />
      <Pick label="Genres I like" value={p.likedGenres} onChange={(v) => set({ likedGenres: v })} options={genreOptions(ctx)} /><Pick label="Genres to avoid" hint="Ideas in these genres are never offered." value={p.avoidedGenres} onChange={(v) => set({ avoidedGenres: v })} options={genreOptions(ctx)} /><Pick label="Mechanics I like" value={p.likedMechanics} onChange={(v) => set({ likedMechanics: v })} options={mechanicOptions(ctx)} />
      <Pick label="Ways to earn money" value={p.money} onChange={(v) => set({ money: v })} options={[["ads", "Voluntary ads"], ["iap", "Small purchases"], ["premium", "Paid once"], ["subscription", "Subscription"]].map(([value, label]) => ({ value, label }))} /><Pick label="Target countries" value={p.countries} onChange={(v) => set({ countries: v })} options={COUNTRIES.map((x) => ({ value: x, label: countryName(x) }))} />
      <label className="block text-sm font-semibold">For whom?<input className="field mt-1 w-full font-normal" maxLength={200} value={p.audience} placeholder="For example: adults on a short commute" onChange={(e) => set({ audience: e.target.value })} /></label>
      <Note>Your profile limits and sorts ideas. It never changes a number about the market, and only you can read it.</Note>
      {err && <p role="alert" className="text-sm text-down">{err}</p>}
      <div className="flex flex-wrap gap-2"><button className="btn-primary" disabled={busy}>{busy ? "Saving…" : "Save and use"}</button>{id !== null && <button type="button" className="btn" disabled={busy} onClick={() => { if (confirm("Delete this profile? Your ideas stay.")) void run(() => labApi.removeProfile(id)); }}>Delete</button>}{q.row && <button type="button" className="btn" disabled={busy} onClick={() => void run(() => labApi.activate(null))}>Use the standard profile</button>}</div>
    </form>
  );
}
