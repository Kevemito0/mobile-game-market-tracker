import { describe, expect, it } from "vitest";
import { ago, bytes, chartShort, chartTitle, flag, genreName, plural, rankChange, rating } from "./format";

describe("format", () => {
  it("never turns a missing change into zero", () => {
    expect(rankChange(null).text).toBe("—");
    expect(rankChange(undefined).tone).toBe("none");
    expect(rankChange(0).text).toBe("=");
    expect(rankChange(5)).toMatchObject({ text: "▲ 5", tone: "up", say: "up 5 places" });
    expect(rankChange(-1)).toMatchObject({ text: "▼ 1", tone: "down", say: "down 1 place" });
  });

  it("shows ratings with their own scale", () => {
    expect(rating(4.62, 5)).toBe("4.6 / 5");
    expect(rating(8.9, 10)).toBe("8.9 / 10");
    expect(rating(null, 5)).toBe("—");
  });

  it("names China stores as single platforms", () => {
    expect(chartTitle({ store_id: "taptap_cn", country: "cn", chart_type: "hot" })).toBe("TapTap · China · Hot");
    expect(chartShort({ store_id: "taptap_cn", country: "cn", chart_type: "hot" })).toBe("TapTap · Hot");
    expect(chartShort({ store_id: "apple_app_store", country: "us", chart_type: "top_free" })).toBe("US · Top Free");
  });

  it("formats sizes, flags, genres, counts and ages", () => {
    expect(bytes(15 * 1024 * 1024)).toBe("15.0 MB");
    expect(flag("us")).toBe("🇺🇸");
    expect(genreName("Role Playing")).toBe("Role-playing (RPG)");
    expect(genreName(null)).toBe("—");
    expect(plural(1, "game")).toBe("1 game");
    expect(plural(2, "game")).toBe("2 games");
    expect(ago(new Date(Date.now() - 3 * 3_600_000).toISOString())).toBe("3 h ago");
  });
});
