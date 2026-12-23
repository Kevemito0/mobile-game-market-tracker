import { describe, expect, it } from "vitest";
import { safeRows } from "./charts";

describe("chart rows", () => {
  it("drops field names React reserves, which would crash the drawn shape", () => {
    expect(safeRows([{ name: "a", ref: 3, key: "k", up: 1 }])).toEqual([{ name: "a", up: 1 }]);
  });
});
