/** Language of the Game Idea Lab and of everything that learns from the user. The rest of the dashboard stays English.
 *  T`Up to ${n} days` looks up "Up to {0} days" in the Turkish texts (lab/tr.ts). Without a Turkish text the English one is shown. */
import { useSyncExternalStore } from "react";
export type Lang = "en" | "tr";
const KEY = "lab-lang";
let lang: Lang = (() => { try { return localStorage.getItem(KEY) === "tr" ? "tr" : "en"; } catch { return "en"; } })();
let words: Record<string, string> = {};
const subs = new Set<() => void>();
export const getLang = () => lang;
export function setLang(l: Lang) { lang = l; try { localStorage.setItem(KEY, l); } catch { /* only for this visit */ } subs.forEach((f) => f()); }
/** For code that needs a text in a given language, whatever is on the screen. */
export function withLang<R>(l: Lang, f: () => R): R { const old = lang; lang = l; try { return f(); } finally { lang = old; } }
export const useLang = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, getLang);
export const addWords = (w: Record<string, string>) => { words = { ...words, ...w }; };
export const missing = new Set<string>();
const show = (x: unknown) => (x === null || x === undefined || x === false ? "" : String(x));
const put = (s: string, v: unknown[]) => s.replace(/\{(\d+)\}/g, (_, i) => show(v[Number(i)]));
/** A finished English text (a label from a table, a title). */
export const say = (s: string): string => { if (lang === "en" || !s) return s; const t = words[s]; if (t === undefined) { missing.add(s); return s; } return t; };
export function T(s: TemplateStringsArray, ...v: (string | number | null | undefined | false)[]): string {
  if (lang === "en") return s.reduce((a, x, i) => a + x + (i < v.length ? show(v[i]) : ""), "");
  const key = s.reduce((a, x, i) => a + x + (i < v.length ? `{${i}}` : ""), "");
  return put(say(key), v);
}
/** A table of texts written once: every text in it is read in the current language. */
export function lazy<X extends object>(x: X): X {
  const out = (Array.isArray(x) ? [] : {}) as Record<string, unknown>;
  for (const [k, v] of Object.entries(x)) Object.defineProperty(out, k, typeof v === "string" ? { get: () => say(v), enumerable: true } : { value: v && typeof v === "object" ? lazy(v) : v, enumerable: true });
  return out as X;
}
export const upper = (s: string) => s.toLocaleUpperCase(lang), lower = (s: string) => s.toLocaleLowerCase(lang);
export const cap = (s: string) => upper(s.charAt(0)) + s.slice(1), low = (s: string) => lower(s.charAt(0)) + s.slice(1);
/** Shared parts (Page, Loading, ErrorBox) speak the chosen language only inside the Lab, so that no page mixes two languages. */
export const inLab = () => typeof location !== "undefined" && location.hash.startsWith("#/lab");
export const sayLab = (s: string) => (inLab() ? say(s) : s);
