import { useMemo } from "react";
import { geoNaturalEarth1, geoPath } from "d3-geo";
import { feature } from "topojson-client";
import type { Topology, GeometryCollection } from "topojson-specification";
import world from "world-atlas/countries-110m.json";

/** ISO 3166 numeric ids used by world-atlas for the countries we cover. */
export const ISO_NUM: Record<string, string> = {
  us: "840", cn: "156", gb: "826", de: "276", fr: "250", es: "724", it: "380", tr: "792", jp: "392", kr: "410", in: "356", br: "076",
};

/** World map: covered countries filled on the sequential ramp by `value`, others plain. Tap to pick. */
export function WorldMap({ value, selected, onPick, label }: {
  value: (code: string) => number | null; selected: string; onPick: (code: string) => void; label: (code: string) => string;
}) {
  const shapes = useMemo(() => {
    const topo = world as unknown as Topology<{ countries: GeometryCollection }>;
    const fc = feature(topo, topo.objects.countries) as unknown as GeoJSON.FeatureCollection<GeoJSON.Geometry, { name: string }>;
    const proj = geoNaturalEarth1().fitExtent([[4, 4], [796, 396]], { type: "Sphere" });
    const path = geoPath(proj);
    const byNum = Object.fromEntries(Object.entries(ISO_NUM).map(([c, n]) => [n, c]));
    return fc.features.filter((f) => f.properties.name !== "Antarctica")
      .map((f) => ({ id: String(f.id), code: byNum[String(f.id)] as string | undefined, d: path(f) ?? "", name: f.properties.name }));
  }, []);
  const vals = Object.keys(ISO_NUM).map((c) => value(c) ?? 0);
  const max = Math.max(1, ...vals);
  return (
    <svg viewBox="0 0 800 400" className="h-auto w-full" role="group" aria-label="World map of covered countries">
      {shapes.map((s) => {
        if (!s.code) return <path key={s.id} d={s.d} fill="var(--sunken)" stroke="var(--panel)" strokeWidth={0.5}><title>{s.name}: not covered</title></path>;
        const v = value(s.code);
        const step = v ? Math.min(7, Math.max(2, Math.ceil((v / max) * 7))) : 1;
        const on = selected === s.code;
        return (
          <path key={s.id} d={s.d} fill={`var(--q${step})`} stroke={on ? "var(--fg)" : "var(--panel)"} strokeWidth={on ? 2 : 0.8}
            role="button" tabIndex={0} aria-pressed={on} aria-label={`${label(s.code)}: ${v ?? 0}`} style={{ cursor: "pointer" }}
            onClick={() => onPick(s.code!)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(s.code!); } }}>
            <title>{label(s.code)}: {v ?? 0}</title>
          </path>
        );
      })}
    </svg>
  );
}
