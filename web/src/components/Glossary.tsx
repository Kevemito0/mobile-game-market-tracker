import { Link } from "react-router-dom";
import { term } from "../lib/glossary";
import { Help } from "./ui";

/** The (?) next to a technical word. */
export function Word({ k }: { k: string }) {
  const t = term(k);
  return <Help label={`What does ${t.name} mean?`}><b className="block">{t.name}</b><span className="block">{t.short}</span><span className="mt-1.5 block text-muted">{t.careful}</span><Link className="link mt-1.5 inline-block text-xs" to={`/guide?term=${k}`}>More</Link></Help>;
}
