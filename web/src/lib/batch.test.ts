import { describe, expect, it, vi } from "vitest";
import { Batch } from "./batch";
const mk = (o = {}) => { const load = vi.fn(async (ids: number[]) => new Map(ids.filter((i) => i !== 404).map((i) => [i, `g${i}`]))); return { load, b: new Batch(load, { waitMs: 1, ...o }) }; };
describe("batched loading", () => {
  it("sends one request for everything wanted at the same moment, and none for what is known", async () => {
    const { load, b } = mk();
    const [x, y] = await Promise.all([b.get([1, 2, 2]), b.get([2, 3, 404])]);
    expect(load).toHaveBeenCalledTimes(1); expect(load.mock.calls[0][0]).toEqual([1, 2, 3, 404]);
    expect([...x.keys()]).toEqual([1, 2]); expect([...y.values()]).toEqual(["g2", "g3"]);
    await b.get([1, 404]); expect(load).toHaveBeenCalledTimes(1);
  });
  it("splits long lists and forgets on sign-out", async () => {
    const { load, b } = mk({ size: 2 });
    await b.get([1, 2, 3]); expect(load).toHaveBeenCalledTimes(2);
    b.clear(); await b.get([1]); expect(load).toHaveBeenCalledTimes(3);
  });
  it("tries again after an error", async () => {
    let n = 0; const b = new Batch<string>(async (ids) => { if (!n++) throw new Error("no"); return new Map(ids.map((i) => [i, "ok"])); }, { waitMs: 1 });
    await expect(b.get([1])).rejects.toThrow("no"); expect((await b.get([1])).get(1)).toBe("ok");
  });
  it("does not keep an answer that arrives after sign-out", async () => {
    let done = (_: Map<number, string>) => {}; const b = new Batch<string>(() => new Promise((r) => { done = r; }), { waitMs: 1 });
    const p = b.get([1]); await new Promise((r) => setTimeout(r, 10)); b.clear(); done(new Map([[1, "private"]])); expect((await p).size).toBe(0);
  });
});
