/** Links to a game's page in its store. A URL the store gave us is used as is; otherwise the
 *  store's public page address is built from the store's own app id (never from a name). */

const BUILD: Partial<Record<string, (id: string, country: string) => string>> = {
  apple_app_store: (id, c) => `https://apps.apple.com/${c}/app/id${encodeURIComponent(id)}`,
  google_play: (id) => `https://play.google.com/store/apps/details?id=${encodeURIComponent(id)}`,
  taptap_cn: (id) => `https://www.taptap.cn/app/${encodeURIComponent(id)}`,
  xiaomi_cn: (id) => `https://app.xiaomi.com/details?id=${encodeURIComponent(id)}`,
  "9game_cn": (id) => `https://a.9game.cn/${encodeURIComponent(id)}/`,
};

const OK_HOSTS = /^(apps\.apple\.com|itunes\.apple\.com|play\.google\.com|www\.taptap\.cn|app\.xiaomi\.com|app\.mi\.com|a\.9game\.cn|www\.9game\.cn)$/;

/** The stored URL if it is an https link to the store itself, else one built from the app id. */
export function storePageUrl(storeId: string, storeAppId: string | null | undefined, storedUrl?: string | null, country = "us"): string | null {
  if (storedUrl) {
    try {
      const u = new URL(storedUrl);
      if (u.protocol === "https:" && OK_HOSTS.test(u.hostname)) return u.toString();
    } catch { /* fall through to the built address */ }
  }
  const build = BUILD[storeId];
  return build && storeAppId ? build(storeAppId, (country || "us").toLowerCase()) : null;
}

export const STORE_PLATFORM: Record<string, string> = {
  apple_app_store: "iPhone & iPad", google_play: "Android", taptap_cn: "Android · China", xiaomi_cn: "Android · China", "9game_cn": "Android · China",
};
