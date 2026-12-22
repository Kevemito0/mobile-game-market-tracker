# Phase 4A: private dashboard

- **Code:** `web/`, built with React, Vite, TypeScript and Tailwind.
- **Hosting:** GitHub Pages, at no cost.
- **Data:** the existing Supabase project, read through the user's own signed-in session.

## Security model

| Who | What they get | Enforced by |
|---|---|---|
| Anonymous visitor (the page bundle or the publishable key alone) | nothing: no table, view or function | 0005 revokes every privilege from `anon`, including future objects. Checked by `tests/test_access_db.py` and, against the live project, by `tools/verify_access.py`. |
| Signed-in account not in `dashboard_users` | zero rows everywhere, no watchlist, no status | row-level security policy `is_dashboard_user()` |
| Authorized account | read-only market data and analytics; its own watchlist | `select` policies; `watchlist` is restricted to own rows |
| Collector (GitHub Actions, secret key) | writes | service role, never in the browser |

Further safeguards:
- Open sign-up is switched off in Supabase Auth. Even if it were on, a new account would see nothing.
- The browser bundle gets only the project URL and the publishable key. The build fails if a secret key is supplied (`pages.yml`). The app also refuses to start with one (`web/src/lib/supabase.ts`).
- `robots.txt` and `noindex` keep the login page out of search engines.

## Setup (once)

1. **Supabase → SQL Editor:** run `supabase/migrations/0004_analytics.sql`, then `0005_dashboard_access.sql`.
2. **Authentication → Users → Add user:** enter your email and a strong password, and tick *Auto Confirm User*.
3. **Authentication → Sign In / Providers:** turn **Allow new users to sign up** off.
4. **SQL Editor:** authorize your account. Your email is only in your database, not in the repository.
   ```sql
   insert into dashboard_users (user_id) select id from auth.users where email = 'YOUR EMAIL';
   ```
5. **GitHub → Settings → Secrets and variables → Actions:** add `SUPABASE_PUBLISHABLE_KEY`. Copy it from Supabase **Project Settings → API Keys → Publishable key**; it starts with `sb_publishable_`. `SUPABASE_URL` already exists.
6. **GitHub → Settings → Pages:** set *Source* to **GitHub Actions**.
7. **Supabase → Authentication → URL Configuration:** set the Site URL to `https://kevemito0.github.io/mobile-game-market-tracker/`.

A push to `main` that touches `web/` deploys the site. The deploy job then runs `tools/verify_access.py` against the live project.

## Local development

```bash
cd web
cp .env.example .env.local     # fill in the publishable key
npm install
npm run dev                    # http://localhost:5173/mobile-game-market-tracker/
npm test                       # unit tests
```

## Pages

| Page | Content |
|---|---|
| Overview | tracked games, active charts, stores and countries, freshness, last run, emerging and rising games (or why there are none yet) |
| Rankings | store, country, chart and date selectors; search in the chart or across all latest lists; sortable; 1- and 7-day change, best rank, days on chart |
| Game details | developer, genre (original and normalized), release date, store link, ratings per storefront with their scale and source, ranking-history graph, every chart with current, best and average rank and streak; add to watchlist |
| Trends | rising, declining, newly observed (with release status), emerging, persistent, short-lived, genres, cross-market. Each result shows its explanation, period, coverage and evidence. Empty states say how much history exists and what is needed. |
| Markets | one store and chart type across countries: top 10, genre mix with 7- and 30-day change, games on several countries' lists |
| Watchlist | saved games with their current chart positions |
| Market reports | imported external figures, each with source link, publication date, period, scope, unit and an Actual / Estimate / Derived label; methodology and limitations; the source evaluation list; "Add figures" (manual entry or Google Trends CSV) for accounts allowed to import |
| Opportunities (preview) | per-genre coverage, ranking momentum, external growth and interest, verified mechanics, each available or "not enough data" with the reason; no score (see docs/EXTERNAL_DATA.md) |
| Data status | latest attempt and latest complete list per chart, recent runs, sources, database size against the free-plan limit, storage per table |

## Limitations

- **Trends need history.** At least 7 observed days per chart are needed for the short-window rules and 30 for the long-window ones. Until then the pages say so, and no trend is shown.
- **Dates.** The date selector lists observed days, which come from the analytics views (0004). Without 0004 only the latest list is available.
- **Ratings.** Ratings and counts come from the stores' own pages and APIs, on different scales. The dashboard never combines them across stores.
- **China stores.** TapTap, Xiaomi and 9Game are separate single-store markets. None of them is shown as national China Android data.
- **Login.** Login is by email and password only. Password reset by email needs SMTP setup in Supabase. Until then, change the password in the Supabase dashboard.
- **Search.** "Search all charts" searches the latest complete lists only.
- **Hosting.** GitHub Pages serves the static app publicly, but it contains no data. Everything is loaded after sign-in, under row-level security.
