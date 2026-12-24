import { useState } from "react";
import { Icon } from "../components/Icon";
import { Card, ErrorBox, Load, Page, Section } from "../components/ui";
import { signOut, useAuth, useTheme } from "../lib/hooks";
import { clearQueryCache, useQuery } from "../lib/query";
import { homeOrder, prefsApi, WIDGETS, type Prefs } from "../lib/workspace";

export default function Settings() {
  const { session } = useAuth();
  const [dark, toggle] = useTheme();
  const q = useQuery("prefs", prefsApi.get, { ttlMs: 0 });
  const [mine, setMine] = useState<Prefs | null>(null);
  const [state, setState] = useState<"" | "saving" | "saved">("");
  const [err, setErr] = useState<string | null>(null);
  const prefs = mine ?? q.data ?? {};
  const order = homeOrder(prefs);
  const save = async (p: Prefs) => {
    setMine(p); setErr(null); setState("saving");
    try { await prefsApi.set(p); clearQueryCache("prefs"); setState("saved"); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); setState(""); }
  };
  const move = (i: number, d: number) => { const k = order.map((o) => o.key); [k[i], k[i + d]] = [k[i + d], k[i]]; void save({ ...prefs, home: k }); };
  const show = (key: string, on: boolean) => void save({ ...prefs, home: order.map((o) => o.key), hidden: on ? (prefs.hidden ?? []).filter((x) => x !== key) : [...(prefs.hidden ?? []), key] });
  return (
    <Page title="Settings">
      <Section title="Your dashboard" hint="Choose what the home page shows and in which order. Saved to your account, so it is the same on your phone and computer. Nobody else can see it." action={<span role="status" className="text-xs text-muted">{state === "saving" ? "Saving…" : state === "saved" ? "Saved" : ""}</span>}>
        {err && <ErrorBox error={err} retry={() => void save(prefs)} />}
        <Load q={q} rows={6}>{() => (
          <Card pad={false}><ol className="divide-y divide-line">{order.map((o, i) => { const w = WIDGETS.find((x) => x.key === o.key)!; return (
            <li key={o.key} className="flex items-center gap-2 px-3 py-2">
              <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3"><input type="checkbox" checked={o.on} onChange={(e) => show(o.key, e.target.checked)} className="h-5 w-5 shrink-0 accent-[var(--accent)]" />
                <span className="min-w-0"><span className="block font-semibold">{w.label}</span><span className="block text-xs text-muted">{w.text}</span></span></label>
              <button type="button" className="icon-btn disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${w.label} up`}><Icon name="up" className="h-4 w-4" /></button>
              <button type="button" className="icon-btn disabled:opacity-30" disabled={i === order.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${w.label} down`}><Icon name="down" className="h-4 w-4" /></button>
            </li>); })}</ol></Card>)}</Load>
        <button type="button" className="btn mt-3" onClick={() => void save({ ...prefs, home: undefined, hidden: undefined })}>Back to the original order</button>
      </Section>
      <Section title="Look"><button type="button" className="btn" onClick={toggle}><Icon name={dark ? "sun" : "moon"} className="h-4 w-4" />Use the {dark ? "light" : "dark"} theme</button><p className="mt-1.5 text-xs text-muted">Kept on this device only.</p></Section>
      <Section title="Account"><Card><p className="break-words text-sm">Signed in as <b>{session?.user.email}</b></p><button type="button" className="btn mt-3" onClick={signOut}><Icon name="signout" className="h-4 w-4" />Sign out</button></Card></Section>
    </Page>
  );
}
