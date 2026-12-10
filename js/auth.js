// Session state + sign up / log in / log out / password reset
import { sb } from "./supabase.js";

export const session = { user: null, profile: null, recovering: false };
const listeners = new Set();
export const onAuthChange = fn => listeners.add(fn);
const emit = () => listeners.forEach(fn => fn(session));

const redirectURL = () => location.origin + location.pathname;

async function loadProfile() {
  if (!session.user) { session.profile = null; return; }
  // "*" so it keeps working whether or not newer columns (avatar_url, migration 016) exist yet
  const { data } = await sb.from("profiles").select("*")
    .eq("id", session.user.id).maybeSingle();
  session.profile = data;
}

export async function initAuth() {
  const { data } = await sb.auth.getSession();
  session.user = data.session ? data.session.user : null;
  await loadProfile();
  sb.auth.onAuthStateChange((event, s) => {
    const prevId = session.user && session.user.id;
    session.user = s ? s.user : null;
    if (event === "PASSWORD_RECOVERY") session.recovering = true;
    // Don't await inside the callback (Supabase recommends deferring other calls)
    setTimeout(async () => {
      if ((session.user && session.user.id) !== prevId || event === "USER_UPDATED" || !session.profile) await loadProfile();
      emit();
    }, 0);
  });
}

export const refreshProfile = async () => { await loadProfile(); emit(); };

export async function usernameAvailable(name) {
  const { data, error } = await sb.rpc("username_available", { name });
  if (error) throw error;
  return data;
}

// "ok" | "format" | "numbers" | "not_allowed" | "taken" (banned-word rules: migration 014)
export async function usernameCheck(name) {
  const v = name.trim().toLowerCase();
  if (!/^[a-z0-9_]{3,20}$/.test(v) || !v.replace(/_/g, "")) return "format";
  if (/^[0-9]+$/.test(v.replace(/_/g, ""))) return "numbers";
  const { data, error } = await sb.rpc("username_check", { name: v });
  if (!error && data) return data;
  // Database update 014 not run yet: fall back to the plain "is it taken?" check
  return (await usernameAvailable(v)) ? "ok" : "taken";
}

export async function signUp({ email, password, username }) {
  const { data, error } = await sb.auth.signUp({
    email, password,
    options: { emailRedirectTo: redirectURL(), data: { username: username.toLowerCase(), display_name: username } }
  });
  if (error) throw error;
  return data; // data.session is null when email confirmation is required
}

// Log in with username + password. Supabase signs in by email, so first ask the
// database for this account's email; it only answers when the password is right
// (migration 013), so other people's emails stay private.
export async function logIn({ username, password }) {
  const uname = username.trim().replace(/^@/, "").toLowerCase();
  const { data: email, error: lookupErr } = await sb.rpc("login_email", { uname, pw: password });
  if (lookupErr) {
    if (/login_email|function|schema cache/i.test(lookupErr.message || "") && !/RATE_LIMIT/.test(lookupErr.message || ""))
      throw new Error("Username log-in needs database update 013 (see SETUP.md).");
    throw lookupErr;
  }
  if (!email) throw new Error("Wrong username or password.");
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

export async function logOut() { await sb.auth.signOut(); }

export async function sendReset(email) {
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: redirectURL() });
  if (error) throw error;
}

export async function setNewPassword(password) {
  const { error } = await sb.auth.updateUser({ password });
  if (error) throw error;
  session.recovering = false;
}
