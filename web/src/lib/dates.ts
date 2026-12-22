/** A real calendar day as YYYY-MM-DD (rejects 2026-13-45, 2026-02-30, "abc"). */
export function validDay(s: string | null | undefined): string | null {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const t = Date.parse(`${s}T00:00:00Z`);
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== s) return null;
  const y = Number(s.slice(0, 4));
  return y >= 2000 && y <= 2100 ? s : null;
}

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

export function todayUtc(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString().slice(0, 10);
}

export const MAX_RANGE_DAYS = 400;

export interface Range { from: string; to: string; note: string | null }

/** Preset or custom range; invalid or too long custom ranges are corrected, with a note saying how. */
export function resolveRange(preset: string, from?: string | null, to?: string | null, today = todayUtc()): Range {
  if (preset === "next90") return { from: addDays(today, 1), to: addDays(today, 90), note: null };
  if (preset === "custom") {
    const f = validDay(from), t = validDay(to);
    if (!f || !t) return { from: addDays(today, -29), to: today, note: from || to ? "That date is not valid, so the last 30 days are shown." : "Pick both dates; the last 30 days are shown until then." };
    const [a, b] = f <= t ? [f, t] : [t, f];
    const span = Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) + 1;
    if (span > MAX_RANGE_DAYS) return { from: addDays(b, -(MAX_RANGE_DAYS - 1)), to: b, note: `Ranges are limited to ${MAX_RANGE_DAYS} days; showing the last ${MAX_RANGE_DAYS} days up to ${b}.` };
    return { from: a, to: b, note: f > t ? "The dates were swapped so the range runs forward." : null };
  }
  const n = { "7": 7, "30": 30, "90": 90 }[preset] ?? 30;
  return { from: addDays(today, -(n - 1)), to: today, note: null };
}
