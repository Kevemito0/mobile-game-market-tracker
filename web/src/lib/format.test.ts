import { describe, expect, it } from "vitest";
import { ago, bytes, chartTitle, flag, rankChange, rating } from "./format";

describe("format", () => {
  it("never turns a missing change into zero", () => {
    expect(rankChange(null).text).toBe("—");
    expect(rankChange(undefined).tone).toBe("none");
    expect(rankChange(0).text).toBe("=");
    expect(rankChange(5)).toEqual({ text: "▲ 5", tone: "up" });
    expect(rankChange(-3)).toEqual({ text: "▼ 3", tone: "down" });
  });

  it("shows ratings with their own scale", () => {
    expect(rating(4.62, 5)).toBe("4.6 / 5");
    expect(rating(8.9, 10)).toBe("8.9 / 10");
    expect(rating(null, 5)).toBe("—");
  });

  it("names China stores as single platforms", () => {
    expect(chartTitle({ store_id: "taptap_cn", country: "cn", chart_type: "hot" })).toBe("TapTap (China) · China · Hot");
  });

  it("formats sizes, flags and ages", () => {
    expect(bytes(15 * 1024 * 1024)).toBe("15.0 MB");
    expect(flag("us")).toBe("🇺🇸");
    expect(ago(new Date(Date.now() - 3 * 3_600_000).toISOString())).toBe("3 h ago");
  });
});
