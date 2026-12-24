import { expect, it } from "vitest";
import { must, one } from "./data";
it("an answer without a row is null, a list without rows is empty", () => {
  expect(one({ data: null, error: null })).toBeNull();
  expect(must({ data: null, error: null })).toEqual([]);
  expect(() => one({ data: null, error: { message: "boom" } })).toThrow("boom");
});
it("no query for one row goes through must(), which would turn 'nothing' into an empty list", async () => {
  const files = import.meta.glob("./*.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
  for (const [f, s] of Object.entries(files)) if (!f.includes(".test.")) for (const l of s.split("\n")) if (l.includes("maybeSingle()")) expect(l.includes("must(await"), `${f}: ${l.trim().slice(0, 90)}`).toBe(false);
});
