import { Link } from "react-router-dom";
import { Icon } from "../components/Icon";
import { Page } from "../components/ui";
import { signOut, useAuth } from "../lib/hooks";
import { NAV, withFilters } from "../lib/nav";

/** The phone menu: every page in the same six groups as the sidebar. */
export default function More() {
  const { session } = useAuth();
  return (
    <Page title="Menu">
      {NAV.map((g) => (
        <section key={g.key} aria-labelledby={`g-${g.key}`}>
          <h2 id={`g-${g.key}`} className="mb-2 text-sm font-semibold text-muted">{g.label}</h2>
          <ul className="grid overflow-hidden rounded-2xl border border-line bg-panel sm:grid-cols-2 lg:grid-cols-3">
            {g.items.map((i) => (
              <li key={i.to} className="border-b border-line last:border-b-0 sm:border-r">
                <Link to={withFilters(i.to)} className="flex min-h-14 items-center gap-3 px-3 py-2.5 hover:bg-sunken">
                  <Icon name={i.icon} className="h-5 w-5 shrink-0 text-accent" />
                  <span className="min-w-0"><span className="block font-semibold">{i.label}</span><span className="line-clamp-2 block text-xs text-muted">{i.text}</span></span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted"><span className="min-w-0 truncate">{session?.user.email}</span><button type="button" onClick={signOut} className="btn"><Icon name="signout" className="h-4 w-4" />Sign out</button></div>
    </Page>
  );
}
