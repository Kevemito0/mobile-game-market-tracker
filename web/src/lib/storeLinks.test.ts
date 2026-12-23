import { describe, expect, it } from "vitest";
import { storePageUrl } from "./storeLinks";

describe("store links", () => {
  it("uses the store's own URL when it is a store page", () => {
    expect(storePageUrl("google_play", "a.b", "https://play.google.com/store/apps/details?id=a.b")).toBe("https://play.google.com/store/apps/details?id=a.b");
  });
  it("builds the address from the store app id when no URL was stored", () => {
    expect(storePageUrl("google_play", "be.joon.nuts")).toBe("https://play.google.com/store/apps/details?id=be.joon.nuts");
    expect(storePageUrl("apple_app_store", "1406710800", null, "TR")).toBe("https://apps.apple.com/tr/app/id1406710800");
    expect(storePageUrl("taptap_cn", "1077735")).toBe("https://www.taptap.cn/app/1077735");
    expect(storePageUrl("xiaomi_cn", "cn.jj")).toBe("https://app.xiaomi.com/details?id=cn.jj");
    expect(storePageUrl("9game_cn", "blcthszz1")).toBe("https://a.9game.cn/blcthszz1/");
  });
  it("never passes on a non-store or non-https URL", () => {
    expect(storePageUrl("google_play", "x.y", "javascript:alert(1)")).toBe("https://play.google.com/store/apps/details?id=x.y");
    expect(storePageUrl("google_play", "x.y", "https://evil.example/p")).toBe("https://play.google.com/store/apps/details?id=x.y");
    expect(storePageUrl("unknown_store", "1")).toBeNull();
  });
});
