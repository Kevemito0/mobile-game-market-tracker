import { getLang, T } from "../../lib/lang";
import { useState } from "react";
import type { Ctx } from "../../lab/engine";
import { buildPrompt, doc, fileName, html, json, markdown, type Lang } from "../../lab/export";
import { researchPrompt } from "../../lab/llm";
import { plan, SCOPES, type Engine, type Scope } from "../../lab/plan";
import { ctxFor, download, speak, useProfiles } from "../../lab/store";
import type { Concept } from "../../lab/types";
import { Sheet } from "../Sheet";
import { Note, Select } from "../ui";

/** Files and prompts of one idea. Everything is made in the browser and goes only where the user takes it. */
export function ExportButton({ c, note, extra }: { c: Concept; ctx: Ctx; note?: string | null; extra?: object }) {
  const [open, setOpen] = useState(false), [lang, setLang] = useState<Lang>(getLang), [engine, setEngine] = useState<Engine>("Unity"), [scope, setScope] = useState<Scope>(c.report.effort.scope), [text, setText] = useState<{ title: string; body: string } | null>(null), [copied, setCopied] = useState(false);
  const { profile } = useProfiles(), shown = speak(c, profile, lang), L = (ctxFor(lang) ?? ctxFor("en"))!.label, make = () => doc(shown, L, lang, { engine, scope, note }), t = c.design.title;
  const print = () => { const f = document.createElement("iframe"); f.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0"; f.title = T`Print`; f.srcdoc = html(make(), lang); f.onload = () => { f.contentWindow?.focus(); f.contentWindow?.print(); setTimeout(() => f.remove(), 60_000); }; document.body.append(f); };
  return <>
    <button type="button" className="btn" onClick={() => setOpen(true)}>{T`Export`}</button>
    {open && <Sheet label={T`Export`} title={T`Export this idea`} onClose={() => { setOpen(false); setText(null); }}><div className="space-y-4 p-4">
      <div className="grid grid-cols-2 gap-2"><Select label={T`Language`} value={lang} onChange={(v) => setLang(v as Lang)}><option value="en">{T`English`}</option><option value="tr">Türkçe</option></Select><Select label={T`Engine`} value={engine} onChange={(v) => setEngine(v as Engine)}><option>{T`Unity`}</option><option>{T`Godot`}</option></Select><Select className="col-span-2" label={T`Plan`} value={String(scope)} onChange={(v) => setScope(Number(v) as Scope)}>{([1, 3, 7, 14] as Scope[]).map((s) => <option key={s} value={s}>{SCOPES[s].label}</option>)}</Select></div>
      <div className="grid gap-2"><button type="button" className="btn" onClick={() => download(fileName(t, "md"), markdown(make()), "text/markdown")}>{T`Text file (Markdown)`}</button><button type="button" className="btn" onClick={print}>{T`Print or save as PDF`}</button><button type="button" className="btn" onClick={() => download(fileName(t, "html"), html(make(), lang), "text/html")}>{T`Web page (HTML)`}</button><button type="button" className="btn" onClick={() => download(fileName(t, "json"), json(c, extra), "application/json")}>{T`Data (JSON)`}</button></div>
      <div className="grid gap-2 border-t border-line pt-4"><button type="button" className="btn" onClick={() => { setCopied(false); setText({ title: T`For a coding assistant`, body: buildPrompt(c, L, plan(c, engine, scope, L)) }); }}>{T`Prompt for a coding assistant`}</button><button type="button" className="btn" onClick={() => { setCopied(false); setText({ title: T`For a critical second opinion`, body: researchPrompt(c, L) }); }}>{T`Prompt for a second opinion`}</button></div>
      <Note>{T`We send nothing. Whoever you paste a prompt to will read your idea.`}</Note>
      {text && <div><label className="block text-sm font-semibold">{text.title}<textarea readOnly className="field mt-1 h-64 w-full font-mono text-xs font-normal" value={text.body} onFocus={(e) => e.target.select()} /></label><button type="button" className="btn-primary mt-2" onClick={async () => { try { await navigator.clipboard.writeText(text.body); setCopied(true); } catch { setCopied(false); } }}>{copied ? T`Copied` : T`Copy`}</button></div>}
    </div></Sheet>}
  </>;
}
