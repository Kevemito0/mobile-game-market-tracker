/** Loads single items by id, but asks for them together: everything wanted within a moment goes out as one request,
 *  and what was loaded is kept for a while. Two cards that show the same game never ask twice. */
export class Batch<V> {
  private have = new Map<number, { v: V | undefined; at: number }>();
  private flying = new Map<number, Promise<void>>();
  private waiting = new Set<number>();
  private next: Promise<void> | null = null;
  private epoch = 0;
  constructor(private load: (ids: number[]) => Promise<Map<number, V>>, private o: { ttlMs?: number; size?: number; waitMs?: number } = {}) {}

  clear() { this.have.clear(); this.flying.clear(); this.epoch++; }

  async get(ids: number[]): Promise<Map<number, V>> {
    const want = [...new Set(ids)], old = Date.now() - (this.o.ttlMs ?? 10 * 60_000);
    const need = want.filter((i) => !((this.have.get(i)?.at ?? 0) > old));
    const wait = new Set<Promise<void>>();
    for (const i of need) {
      const f = this.flying.get(i);
      if (f) { wait.add(f); continue; }
      this.waiting.add(i);
      this.next ??= this.send();
      this.flying.set(i, this.next); wait.add(this.next);
    }
    await Promise.all(wait);
    const out = new Map<number, V>();
    for (const i of want) { const v = this.have.get(i)?.v; if (v !== undefined) out.set(i, v); }
    return out;
  }

  private async send(): Promise<void> {
    await new Promise((r) => setTimeout(r, this.o.waitMs ?? 10));
    const ids = [...this.waiting], size = this.o.size ?? 200, epoch = this.epoch;
    this.waiting.clear(); this.next = null;
    try {
      const parts: number[][] = [];
      for (let i = 0; i < ids.length; i += size) parts.push(ids.slice(i, i + size));
      await Promise.all(parts.map(async (p) => {
        const got = await this.load(p);
        if (epoch !== this.epoch) return;            // signed out meanwhile
        for (const i of p) this.have.set(i, { v: got.get(i), at: Date.now() });
      }));
    } finally { for (const i of ids) this.flying.delete(i); }
  }
}
