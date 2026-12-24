import { describe, expect, it, vi } from "vitest";
import { clearQueryCache, fetchQuery, isTransient, refreshQuery } from "./query";

describe("fetchQuery", () => {
  it("deduplicates concurrent requests and caches the answer", async () => {
    clearQueryCache();
    const fn = vi.fn(async () => 42);
    const [a, b] = await Promise.all([fetchQuery("k1", fn), fetchQuery("k1", fn)]);
    expect([a, b]).toEqual([42, 42]);
    expect(await fetchQuery("k1", fn)).toBe(42);
    expect(fn).toHaveBeenCalledTimes(1);
  });
  it("retries transient failures a bounded number of times", async () => {
    clearQueryCache();
    let n = 0;
    const fn = async () => { n++; if (n < 3) throw new Error("Failed to fetch"); return "ok"; };
    expect(await fetchQuery("k2", fn)).toBe("ok");
    expect(n).toBe(3);
    let m = 0;
    await expect(fetchQuery("k3", async () => { m++; throw new Error("AbortError: The request timed out"); })).rejects.toThrow(/timed out/);
    expect(m).toBe(3);                 // first try + 2 retries, then a visible error
  }, 10_000);
  it("never retries a database statement timeout and holds it back for a while", async () => {
    clearQueryCache();
    let n = 0;
    const slow = async () => { n++; throw new Error("canceling statement due to statement timeout"); };
    await expect(fetchQuery("k5", slow)).rejects.toThrow(/statement timeout/);
    expect(n).toBe(1);                                      // no automatic retry
    await expect(fetchQuery("k5", slow)).rejects.toThrow(/statement timeout/);
    expect(n).toBe(1);                                      // navigating back does not re-send it
    await expect(fetchQuery("k5", slow, { force: true })).rejects.toThrow();
    expect(n).toBe(2);                                      // "Try again" does
    expect(isTransient("57014")).toBe(false);
  });
  it("does not retry data errors", async () => {
    clearQueryCache();
    let n = 0;
    await expect(fetchQuery("k4", async () => { n++; throw new Error('date/time field value out of range: "2026-13-45"'); })).rejects.toThrow();
    expect(n).toBe(1);
    expect(isTransient("permission denied for table x")).toBe(false);
  });
  it("after a change, never settles for an answer asked for before it", async () => {
    clearQueryCache();
    let saved = 0, reads = 0;
    const read = async () => { reads++; const now = saved; await new Promise((r) => setTimeout(r, 20)); return now; };
    const early = fetchQuery("k6", read);
    saved = 1;
    const [a, b] = await Promise.all([refreshQuery("k6", read), refreshQuery("k6", read)]);
    expect([await early, a, b]).toEqual([0, 1, 1]);
    expect(reads).toBe(2);                                  // two buttons share the one new read
    expect(await fetchQuery("k6", read)).toBe(1);
  });
});
