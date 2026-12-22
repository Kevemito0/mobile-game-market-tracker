# Database migrations

Migrations in `supabase/migrations` are applied by the **Database migrations** GitHub workflow
whenever a new file reaches `main` (and on demand from the Actions tab). `tools/migrate.sh` records
each applied file in `public.schema_migrations`, so a file never runs twice. Each file is one
transaction: a failing file changes nothing and stops the run.

## One-time setup

1. Supabase dashboard → your project → **Connect** → **Session pooler** → copy the connection
   string (`postgresql://postgres.<project>:[YOUR-PASSWORD]@...pooler.supabase.com:5432/postgres`)
   and put your database password in it. If you do not know the password, reset it under
   Project Settings → Database.
2. GitHub → repository → Settings → Secrets and variables → Actions → **New repository secret**:
   name `SUPABASE_DB_URL`, value: that connection string.
3. Actions → **Database migrations** → Run workflow.

The connection string never appears in the repository, the chat or logs (GitHub masks secrets).
Forks and pull requests do not receive it.

## Databases set up by hand

On the first run, if `schema_migrations` is empty and the objects of 0008 exist, files up to 0008
are recorded as already applied (they were run in the SQL editor) and only later files run. If
the schema exists without 0008 objects the workflow stops instead of guessing.
