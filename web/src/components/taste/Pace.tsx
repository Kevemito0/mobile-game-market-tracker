import { T } from "../../lib/lang";
import { useMemo } from "react";
import { useLab } from "../../lab/store";
import { useExperiments } from "../../lab/store";
import { apply, calibrate, MIN_DONE, type DoneTest } from "../../taste/effort";
import { Card, Progress } from "../ui";

function useDone() { const q = useExperiments(); return useMemo(() => (q.data ?? []).flatMap((e): DoneTest[] => (e.results.build?.actual && e.plan.effort?.rule ? [{ est: e.plan.effort.rule, actual: e.results.build.actual, groups: e.plan.effort.groups }] : [])), [q.data]); }
/** The general rule stays visible; one's own pace is added beside it once there is enough of it. */
export function Pace({ mid }: { mid: number }) {
  const done = useDone(), c = useMemo(() => calibrate(done), [done]); if (!c) return null; const [lo, m, hi] = apply(c, mid);
  return <p className="mt-1 text-sm">{T`At your own pace: about ${m} days, likely between ${lo} and ${hi}. From ${c.n} finished prototypes of yours.`}</p>;
}
export function PaceCard() {
  const done = useDone(), c = useMemo(() => calibrate(done), [done]), { ctx } = useLab(), name = (k: string) => ({ multi: T`with multiplayer`, single: T`without multiplayer`, art: T`with own art`, plain: T`with very little art`, short: T`up to three days`, long: T`longer than three days` })[k] ?? (k.startsWith("engine:") ? k.slice(7) : k.startsWith("mech:") ? ctx?.label(k.slice(5)) ?? k.slice(5) : k), x = (f: number) => (f >= 1.1 ? T`${f.toFixed(1)} times as long as our general rule` : f <= 0.9 ? T`${f.toFixed(1)} times the general rule, so faster` : T`about as long as our general rule`);
  return <Card title={T`Your own pace`} footer={T`Compares the working days you needed with our general estimate at the time of planning.`}>{c ? <><p className="text-[15px]">{T`You need ${x(c.factor)}. For a single prototype anything from ${c.low.toFixed(1)} to ${c.high.toFixed(1)} times is normal.`}</p>{c.groups.length > 0 && <ul className="mt-2 list-disc pl-5 text-sm">{c.groups.map((g) => <li key={g.key}>{T`${name(g.key)}: ${x(g.factor)}, from ${g.n}`}</li>)}</ul>}</> : <><Progress label={T`Prototypes with a number of days`} value={done.length} max={MIN_DONE} /><p className="mt-2 text-sm text-muted">{T`Until then, all estimates come from our general effort rules.`}</p></>}</Card>;
}
