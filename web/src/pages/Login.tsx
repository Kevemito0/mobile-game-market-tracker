import { useState, type FormEvent } from "react";
import { supabase } from "../lib/supabase";
import { signOut } from "../lib/hooks";

export function Login({ expired }: { expired?: boolean }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) setError(error.message === "Invalid login credentials" ? "Email or password is not correct." : error.message);
  }

  return (
    <main className="grid min-h-dvh place-items-center px-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-2xl border border-line bg-panel p-6 shadow-sm">
        <div className="flex items-center gap-2.5">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="h-8 w-8" />
          <div>
            <h1 className="font-semibold">Market Tracker</h1>
            <p className="text-xs text-muted">Private dashboard · sign in with your account</p>
          </div>
        </div>
        {expired && <p role="status" className="rounded-lg bg-sunken px-3 py-2 text-sm">Your session ended. Sign in again to go on where you were.</p>}
        <label className="block text-sm font-medium">
          Email
          <input type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} className="field mt-1 w-full" />
        </label>
        <label className="block text-sm font-medium">
          Password
          <input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="field mt-1 w-full" />
        </label>
        {error && <p role="alert" className="text-sm text-down">{error}</p>}
        <button type="submit" disabled={busy} className="btn-primary w-full">{busy ? "Signing in…" : "Sign in"}</button>
        <p className="text-xs text-muted">There is no sign-up: only accounts the owner has authorized can sign in.</p>
      </form>
    </main>
  );
}

export function NotAuthorized({ email }: { email?: string }) {
  return (
    <main className="grid min-h-dvh place-items-center px-4 text-center">
      <div className="max-w-sm space-y-3">
        <h1 className="text-lg font-semibold">No access</h1>
        <p className="text-sm text-muted">
          {email ? <>You are signed in as <b>{email}</b>, but this account is not authorized for this dashboard.</> : "This account is not authorized."}
          {" "}No data is shared with it.
        </p>
        <button onClick={signOut} className="btn">Sign out</button>
      </div>
    </main>
  );
}
