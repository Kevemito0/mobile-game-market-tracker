import { useMemo } from "react";
import { geoMercator, geoNaturalEarth1, geoPath } from "d3-geo";
import { feature } from "topojson-client";
import type { Topology, GeometryCollection } from "topojson-specification";
import world from "world-atlas/countries-110m.json";

/** ISO 3166 numeric ids used by world-atlas for the countries we cover. */
export const ISO_NUM: Record<string, string> = {
  us: "840", cn: "156", gb: "826", de: "276", fr: "250", es: "724", it: "380", tr: "792", jp: "392", kr: "410", in: "356", br: "076",
};

/** Shaded countries. A value of null means that we have no data (hatched); 0 is a real zero. Tap to pick. */
export function WorldMap({ value, selected, onPick, label, show = String, missing = "no data", strength, focus = "world" }: {
  value: (code: string) => number | null; selected: string; onPick: (code: string) => void; label: (code: string) => string;
  show?: (v: number) => string; missing?: string;
  /** how dark a value is, 0 to 1; by default its share of the largest value */
  strength?: (v: number) => number; focus?: "world" | "europe";
}) {
  const shapes = useMemo(() => {
    const topo = world as unknown as Topology<{ countries: GeometryCollection }>;
    const fc = feature(topo, topo.objects.countries) as unknown as GeoJSON.FeatureCollection<GeoJSON.Geometry, { name: string }>;
    const europe: GeoJSON.MultiPoint = { type: "MultiPoint", coordinates: [[-10, 36], [45, 36], [-10, 58], [40, 58]] };
    const proj = focus === "europe" ? geoMercator().fitExtent([[4, 4], [796, 496]], europe).clipExtent([[0, 0], [800, 500]]) : geoNaturalEarth1().fitExtent([[4, 4], [796, 396]], { type: "Sphere" });
    const path = geoPath(proj);
    const byNum = Object.fromEntries(Object.entries(ISO_NUM).map(([c, n]) => [n, c]));
    return fc.features.filter((f) => f.properties.name !== "Antarctica")
      .map((f) => ({ id: String(f.id), code: byNum[String(f.id)] as string | undefined, d: path(f) ?? "", name: f.properties.name })).filter((f) => f.d);
  }, [focus]);
  const max = Math.max(1e-9, ...Object.keys(ISO_NUM).map((c) => value(c) ?? 0)), dark = strength ?? ((v: number) => v / max);
  // the picked country last, so that its outline is not covered
  const order = [...shapes].sort((a, b) => Number(a.code === selected) - Number(b.code === selected));
  return (
    <svg viewBox={focus === "europe" ? "0 0 800 500" : "0 0 800 400"} className="h-auto w-full" role="group" aria-label="Map of the countries we read">
      <defs><pattern id="map-none" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="var(--panel)" /><rect width="2" height="6" fill="var(--muted)" opacity="0.55" /></pattern></defs>
      {order.map((s) => {
        if (!s.code) return <path key={s.id} d={s.d} fill="var(--sunken)" stroke="var(--panel)" strokeWidth={0.5}><title>{s.name}: we do not read this country</title></path>;
        const v = value(s.code), text = v === null ? missing : show(v), on = selected === s.code;
        return (
          <path key={s.id} d={s.d} fill={v === null ? "url(#map-none)" : `var(--q${v ? Math.min(7, Math.max(2, Math.ceil(dark(v) * 7))) : 1})`} stroke={on ? "var(--fg)" : v === null ? "var(--muted)" : "var(--panel)"} strokeWidth={on ? 2 : 0.8}
            role="button" tabIndex={0} aria-pressed={on} aria-label={`${label(s.code)}: ${text}`} style={{ cursor: "pointer" }}
            onClick={() => onPick(s.code!)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(s.code!); } }}>
            <title>{label(s.code)}: {text}</title>
          </path>
        );
      })}
    </svg>
  );
}
