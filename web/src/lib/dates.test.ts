import { describe, expect, it } from "vitest";
import { resolveRange, validDay } from "./dates";

describe("dates", () => {
  it("rejects impossible days", () => {
    expect(validDay("2026-13-45")).toBeNull();
    expect(validDay("2026-02-30")).toBeNull();
    expect(validDay("abc")).toBeNull();
    expect(validDay("2026-02-28")).toBe("2026-02-28");
  });
  it("resolves presets and corrects custom ranges", () => {
    expect(resolveRange("7", null, null, "2026-12-22")).toEqual({ from: "2026-12-16", to: "2026-12-22", note: null });
    expect(resolveRange("next90", null, null, "2026-12-22").from).toBe("2026-12-23");
    expect(resolveRange("custom", "2026-13-45", "x", "2026-12-22")).toMatchObject({ from: "2026-11-23", to: "2026-12-22" });
    expect(resolveRange("custom", "2026-12-10", "2026-12-01", "2026-12-22")).toMatchObject({ from: "2026-12-01", to: "2026-12-10" });
    const long = resolveRange("custom", "2001-01-01", "2026-12-22", "2026-12-22");
    expect(long.from).toBe("2025-11-18");
    expect(long.note).toMatch(/limited/);
  });
});
