import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { timeoutFetch } from "./query";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

/** Refuse anything that looks like a secret key: only the publishable/anon key belongs in a browser. */
function isBrowserSafe(k: string): boolean {
  if (k.startsWith("sb_secret_")) return false;
  if (k.startsWith("eyJ")) {
    try {
      const payload = JSON.parse(atob(k.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      return payload.role === "anon";
    } catch {
      return false;
    }
  }
  return true;
}

export const configError: string | null = !url || !key
  ? "This build has no Supabase settings (VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY)."
  : !isBrowserSafe(key)
    ? "This build was given a secret key. It will not be used; rebuild with the publishable key."
    : null;

export const supabase: SupabaseClient | null = configError
  ? null
  : createClient(url!, key!, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    // every request ends: a hung connection (common after a phone wakes up) times out instead of loading forever
    global: { fetch: timeoutFetch },
  });

export function db(): SupabaseClient {
  if (!supabase) throw new Error(configError ?? "Supabase is not configured");
  return supabase;
}
