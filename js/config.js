// ============================================================
//  App settings: fill these in (see SETUP.md)
// ============================================================

// The app's name everywhere in the UI. Change it whenever you pick a final name
// (also update "name"/"short_name" in manifest.webmanifest and <title> in index.html).
export const APP_NAME = "FitCommunity";
export const TAGLINE = "Share workouts, celebrate PRs, and train together.";

// From Supabase: Project Settings -> API (or "Connect")
// The anon / publishable key is safe to put in a website: the database's
// row-level security rules decide what each signed-in user may do.
// NEVER paste the "service_role" / secret key here.
export const SUPABASE_URL = "https://ozelevrbtnfmvfkbamoz.supabase.co";
export const SUPABASE_ANON_KEY = "sb_publishable_G6ex3Ix9Ho5q8diz2Clogg_OhfHT251";

export const isConfigured = () =>
  /^https:\/\/.+/.test(SUPABASE_URL) && !SUPABASE_ANON_KEY.startsWith("PASTE_");
