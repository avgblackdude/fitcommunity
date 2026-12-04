// Creates the Supabase client. The library is loaded from a pinned CDN version
// only when the app is configured, so the landing page still works without keys.
import { SUPABASE_URL, SUPABASE_ANON_KEY, isConfigured } from "./config.js";

export const SUPABASE_JS = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm";

export let sb = null;

export async function initClient() {
  if (!isConfigured()) return null;
  const { createClient } = await import(SUPABASE_JS);
  sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { flowType: "pkce", persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });
  return sb;
}
