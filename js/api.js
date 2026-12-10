// Every database call the app makes lives here.
import { sb } from "./supabase.js";
import { session } from "./auth.js";

const me = () => session.user && session.user.id;
const ok = ({ data, error }) => { if (error) throw error; return data; };

// The only reaction is a like (thumbs up). Older reactions (strong/fire/clap/love) are
// turned into likes by migration 012; until it runs they still count as likes here.
export const LIKE = "like";

// ---------- Feed & posts ----------
export const PAGE = 20;

export async function followingIds() {
  const rows = ok(await sb.from("follows").select("followee_id").eq("follower_id", me()));
  return rows.map(r => r.followee_id);
}

// scope: "all" | "following"; or filter by authorId / groupId / challengeId
export async function feed({ scope = "all", authorId, groupId, challengeId, before } = {}) {
  let q = sb.from("feed_posts").select("*").order("created_at", { ascending: false }).limit(PAGE);
  if (before) q = q.lt("created_at", before);
  if (authorId) q = q.eq("author_id", authorId);
  if (groupId) q = q.eq("group_id", groupId);
  if (challengeId) q = q.eq("challenge_id", challengeId);
  if (scope === "following") q = q.in("author_id", [me(), ...(await followingIds())]);
  return ok(await q);
}

// Explore: the most recent workouts other people shared publicly (not in groups/challenges).
// Up to EXPLORE_MAX; the page filters them by body part and sorts them.
export const EXPLORE_MAX = 300;
export async function exploreWorkouts() {
  const out = [];
  let before = null;
  while (out.length < EXPLORE_MAX) {
    let q = sb.from("feed_posts").select("*").eq("kind", "workout").is("group_id", null).is("challenge_id", null)
      .neq("author_id", me()).order("created_at", { ascending: false }).limit(100);
    if (before) q = q.lt("created_at", before);
    const rows = ok(await q) || [];
    out.push(...rows);
    if (rows.length < 100) break;
    before = rows[rows.length - 1].created_at;
  }
  return out;
}

export async function getPost(id) {
  return ok(await sb.from("feed_posts").select("*").eq("id", id).maybeSingle());
}

export async function createPost(post) {
  return ok(await sb.from("posts").insert({ ...post, author_id: me() }).select("id").single());
}
export async function updatePostBody(id, body) {
  ok(await sb.from("posts").update({ body, edited_at: new Date().toISOString() }).eq("id", id));
}
// Also removes a form-check video from storage (owner or admin may delete it)
export async function deletePost(id) {
  const rows = ok(await sb.from("posts").delete().eq("id", id).select("*")) || [];
  for (const r of rows) if (r.video_path) await removeVideo(r.video_path).catch(() => {});
}

// ---------- Form-check videos (migration 011, storage bucket "form-checks") ----------
export const VIDEO_MAX_BYTES = 50 * 1024 * 1024;
export const VIDEO_MAX_SECONDS = 60;
const VIDEO_EXT = { "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm" };
export const videoTypeOk = type => !!VIDEO_EXT[type];
// Uploads to <my id>/<random>.<ext>; returns the storage path
export async function uploadVideo(file) {
  const path = `${me()}/${crypto.randomUUID()}.${VIDEO_EXT[file.type]}`;
  ok(await sb.storage.from("form-checks").upload(path, file, { contentType: file.type, upsert: false }));
  return path;
}
export async function removeVideo(path) { ok(await sb.storage.from("form-checks").remove([path])); }
const urlCache = new Map();   // path -> { url, until }
export async function videoUrl(path) {
  const hit = urlCache.get(path);
  if (hit && hit.until > Date.now()) return hit.url;
  const { signedUrl } = ok(await sb.storage.from("form-checks").createSignedUrl(path, 3600));
  urlCache.set(path, { url: signedUrl, until: Date.now() + 50 * 60 * 1000 });
  return signedUrl;
}

// ---------- Comments ----------
export async function comments(postId) {
  return ok(await sb.from("comment_list").select("*").eq("post_id", postId).order("created_at", { ascending: true }).limit(500));
}
export async function addComment(postId, body) {
  ok(await sb.from("comments").insert({ post_id: postId, body, author_id: me() }));
}
export async function deleteComment(id) { ok(await sb.from("comments").delete().eq("id", id)); }

// ---------- Reactions (target = { post_id } or { comment_id }) ----------
export async function setLike(target, on) {
  if (on) {
    const { error } = await sb.from("reactions").insert({ ...target, kind: LIKE, user_id: me() });
    if (error && error.code !== "23505") throw error;   // 23505 = already liked
  } else {
    // removes the like (and any older-style reaction) this person left here
    const col = target.post_id ? "post_id" : "comment_id";
    ok(await sb.from("reactions").delete().eq("user_id", me()).eq(col, target[col]));
  }
}

// ---------- Profiles & follows ----------
export async function profileByUsername(username) {
  return ok(await sb.from("profile_cards").select("*").eq("username", username.toLowerCase()).maybeSingle());
}
export async function updateProfile({ display_name, bio }) {
  ok(await sb.from("profiles").update({ display_name, bio }).eq("id", me()));
}
// ---------- Profile photo (migration 016, public bucket "avatars") ----------
// The photo is cropped to a square and shrunk in the browser first (also drops
// phone camera location data), then saved as <my id>/avatar.jpg.
export const PHOTO_MAX_INPUT = 15 * 1024 * 1024;
export async function setProfilePhoto(blob) {
  const path = `${me()}/avatar.jpg`;
  ok(await sb.storage.from("avatars").upload(path, blob, { contentType: "image/jpeg", upsert: true, cacheControl: "3600" }));
  const { data } = sb.storage.from("avatars").getPublicUrl(path);
  const url = `${data.publicUrl}?v=${Date.now()}`;
  ok(await sb.from("profiles").update({ avatar_url: url }).eq("id", me()));
  return url;
}
export async function removeProfilePhoto() {
  ok(await sb.from("profiles").update({ avatar_url: null }).eq("id", me()));
  await sb.storage.from("avatars").remove([`${me()}/avatar.jpg`]).catch(() => {});
}
export async function adminClearPhoto(userId) {
  ok(await sb.rpc("admin_clear_avatar", { uid: userId }));
  await sb.storage.from("avatars").remove([`${userId}/avatar.jpg`]).catch(() => {});
}
// Engagement points (last 30 days) for these accounts: Map id -> score.
// Never shown to anyone; Explore uses it to put active accounts first.
export async function engagementScores(ids) {
  const uniq = [...new Set(ids)].slice(0, 500);
  if (!uniq.length) return new Map();
  const rows = ok(await sb.rpc("engagement_scores", { uids: uniq })) || [];
  return new Map(rows.map(r => [r.user_id, r.score]));
}

export async function follow(id) {
  const { error } = await sb.from("follows").insert({ follower_id: me(), followee_id: id });
  if (error && error.code !== "23505") throw error;
}
// Private profile on/off (migration 018). Going private also removes all your follows, both ways.
export async function setProfilePrivate(on) { ok(await sb.rpc("set_profile_private", { p_private: !!on })); }
export async function unfollow(id) { ok(await sb.from("follows").delete().eq("follower_id", me()).eq("followee_id", id)); }
// Find people by username or display name. Leaves out you, banned accounts and people you blocked.
export async function searchPeople(term) {
  const t = term.replace(/[%_,()"\\*]/g, "").trim().slice(0, 40);
  if (!t) return [];
  const [rows, blocked] = await Promise.all([
    sb.from("profiles").select("*")
      .or(`username.ilike.%${t}%,display_name.ilike.%${t}%`)
      .eq("is_banned", false).neq("id", me())      .order("username").limit(25).then(ok),
    sb.from("blocks").select("blocked_id").eq("blocker_id", me()).then(ok)
  ]);
  const hide = new Set((blocked || []).map(b => b.blocked_id));
  const low = t.toLowerCase();
  // Best matches first: exact username, then usernames starting with the term, then the rest
  const rank = p => p.username === low ? 0 : p.username.startsWith(low) ? 1 : 2;
  // private profiles aren't searchable (migration 018)
  return (rows || []).filter(p => !hide.has(p.id) && !p.is_private).sort((a, b) => rank(a) - rank(b)).slice(0, 20);
}

// ---------- My exercises (custom exercises in the picker) ----------
export async function myExercises() {
  return ok(await sb.from("custom_exercises").select("id, name, category").eq("user_id", me()).order("name"));
}
export async function addMyExercise({ name, category }) {
  const { data, error } = await sb.from("custom_exercises").insert({ name: name.trim().slice(0, 60), category })
    .select("id, name, category").single();
  if (error && error.code === "23505") throw new Error("You already have an exercise with that name.");
  if (error) throw error;
  return data;
}
// Saves several at once (used to fill the list from past workouts). Skips any that clash.
export async function addMyExercises(list) {
  if (!list.length) return [];
  const { data, error } = await sb.from("custom_exercises").insert(list).select("id, name, category");
  if (!error) return data || [];
  if (error.code !== "23505") throw error;
  const saved = [];
  for (const e of list) {
    const r = await sb.from("custom_exercises").insert(e).select("id, name, category").single();
    if (r.data) saved.push(r.data);
  }
  return saved;
}
// Every exercise entry in your training log (name + category), for filling in "your exercises"
export async function loggedExercises() {
  const rows = ok(await sb.from("workouts").select("exercises").eq("user_id", me()).order("performed_on", { ascending: false }).limit(2000));
  return rows.flatMap(r => Array.isArray(r.exercises) ? r.exercises : []);
}
// True when an error means the custom_exercises table isn't there yet (migration 015 not run)
export const isMissingTable = e => !!e && (e.code === "42P01" || e.code === "PGRST205" || /custom_exercises/.test(e.message || "") && /not find|does not exist|schema cache/i.test(e.message || ""));
export async function deleteMyExercise(id) { ok(await sb.from("custom_exercises").delete().eq("id", id)); }

// ---------- Groups ----------
export async function groups(search = "") {
  let q = sb.from("group_cards").select("*").order("member_count", { ascending: false }).limit(50);
  const t = search.replace(/[%_,()]/g, "").trim();
  if (t) q = q.ilike("name", `%${t}%`);
  return ok(await q);
}
export async function groupBySlug(slug) { return ok(await sb.from("group_cards").select("*").eq("slug", slug).maybeSingle()); }
export async function createGroup({ name, slug, description }) {
  return ok(await sb.from("groups").insert({ name, slug, description, created_by: me() }).select("slug").single());
}
export async function joinGroup(groupId) {
  const { error } = await sb.from("group_members").insert({ group_id: groupId, user_id: me() });
  if (error && error.code !== "23505") throw error;
}
export async function leaveGroup(groupId) { ok(await sb.from("group_members").delete().eq("group_id", groupId).eq("user_id", me())); }
export async function groupMembers(groupId) {
  return ok(await sb.from("group_members").select("role, joined_at, profiles(*)")
    .eq("group_id", groupId).order("joined_at").limit(200));
}
export async function myGroups() {
  const rows = ok(await sb.from("group_members").select("groups(id, name, slug)").eq("user_id", me()));
  return rows.map(r => r.groups).filter(Boolean);
}
export async function deleteGroup(id) { ok(await sb.from("groups").delete().eq("id", id)); }

// ---------- Challenges ----------
export async function challenges({ groupId } = {}) {
  let q = sb.from("challenge_cards").select("*").order("starts_on", { ascending: false }).limit(50);
  if (groupId) q = q.eq("group_id", groupId);
  return ok(await q);
}
export async function getChallenge(id) { return ok(await sb.from("challenge_cards").select("*").eq("id", id).maybeSingle()); }
export async function createChallenge(c) {
  return ok(await sb.from("challenges").insert({ ...c, created_by: me() }).select("id").single());
}
export async function joinChallenge(id) {
  const { error } = await sb.from("challenge_participants").insert({ challenge_id: id, user_id: me() });
  if (error && error.code !== "23505") throw error;
}
export async function leaveChallenge(id) {
  ok(await sb.from("challenge_participants").delete().eq("challenge_id", id).eq("user_id", me()));
}
export async function leaderboard(id) {
  return ok(await sb.from("challenge_leaderboard").select("*").eq("challenge_id", id).order("progress", { ascending: false }).limit(200));
}
// Team challenges (migration 010): each participant's amount from their training log
export async function teamProgress(id) {
  return ok(await sb.rpc("challenge_team_progress", { cid: id })) || [];
}
export async function myActiveChallenges() {
  const rows = ok(await sb.from("challenge_participants").select("challenges(id, title, starts_on, ends_on)").eq("user_id", me()));
  const today = new Date().toISOString().slice(0, 10);
  return rows.map(r => r.challenges).filter(c => c && c.ends_on >= today);
}
export async function deleteChallenge(id) { ok(await sb.from("challenges").delete().eq("id", id)); }

// ---------- Training log ----------
// One row per day: { id, performed_on, exercises: [...], notes, unit, dist_unit }
export async function workoutsInRange(from, to) {
  return ok(await sb.from("workouts").select("*").eq("user_id", me())
    .gte("performed_on", from).lte("performed_on", to).order("performed_on"));
}
export async function getDay(date) {
  return ok(await sb.from("workouts").select("*").eq("user_id", me()).eq("performed_on", date).maybeSingle());
}
// Saves a day's log. Inserts, updates, or deletes the row when it has no exercises.
// Returns the saved row (or null when deleted).
export async function saveDay({ id, performed_on, exercises, notes = "", unit = "lb", dist_unit = "mi" }) {
  if (!exercises.length) {
    if (id) ok(await sb.from("workouts").delete().eq("id", id));
    else ok(await sb.from("workouts").delete().eq("user_id", me()).eq("performed_on", performed_on));
    return null;
  }
  if (id) return ok(await sb.from("workouts").update({ exercises, notes, unit, dist_unit }).eq("id", id).select("*").single());
  const { data, error } = await sb.from("workouts")
    .insert({ user_id: me(), performed_on, exercises, notes, unit, dist_unit }).select("*").single();
  if (!error) return data;
  if (error.code !== "23505") throw error;
  // Already a row for that day (e.g. saved from another tab): update it instead
  const row = await getDay(performed_on);
  return ok(await sb.from("workouts").update({ exercises, notes, unit, dist_unit }).eq("id", row.id).select("*").single());
}
// Appends exercises to a day's log (used when a workout is shared from the composer)
export async function addToDay(date, exercises, notes = "", units = {}) {
  const row = await getDay(date);
  const all = [...(row ? row.exercises : []), ...exercises].slice(0, 60);
  const mergedNotes = [row && row.notes, notes].filter(Boolean).join("\n\n").slice(0, 1000);
  return saveDay({ id: row && row.id, performed_on: date, exercises: all, notes: mergedNotes,
    unit: (row && row.unit) || units.unit, dist_unit: (row && row.dist_unit) || units.distUnit });
}

// ---------- Bodyweight (private: one entry per day) ----------
// Rows: { id, measured_on, weight, unit }
export async function bodyweights() {
  return ok(await sb.from("bodyweights").select("id, measured_on, weight, unit").eq("user_id", me()).order("measured_on"));
}
export async function saveBodyweight({ measured_on, weight, unit }) {
  return ok(await sb.from("bodyweights").upsert({ user_id: me(), measured_on, weight, unit }, { onConflict: "user_id,measured_on" })
    .select("id, measured_on, weight, unit").single());
}
export async function deleteBodyweight(id) { ok(await sb.from("bodyweights").delete().eq("id", id)); }
// ---------- Weekly goal + streak (migration 008) ----------
const localToday = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
// { this_week, goal (null = none), streak } for any user
export async function weekProgress(uid = me()) {
  const rows = ok(await sb.rpc("week_progress", { uid, p_today: localToday() }));
  return (rows && rows[0]) || null;
}
export async function setWeeklyGoal(goal) {
  ok(await sb.from("profiles").update({ weekly_goal: goal || null }).eq("id", me()));
}

// Me + people I follow: who trained on `day` (body parts only)
export async function crewToday(day) { return ok(await sb.rpc("crew_today", { p_day: day })) || []; }

// ---------- Gym reviews (Gyms tab removed; kept so Moderation can clear old reports) ----------
export async function deleteReview(id) { ok(await sb.from("gym_reviews").delete().eq("id", id)); }

// ---------- Notifications ----------
export async function notifications() {
  return ok(await sb.from("notifications")
    .select("*, actor:profiles!notifications_actor_fk(*), challenge:challenges(title)")
    .eq("recipient_id", me()).order("created_at", { ascending: false }).limit(60));
}
export async function unreadCount() {
  const { count, error } = await sb.from("notifications").select("id", { count: "exact", head: true })
    .eq("recipient_id", me()).is("read_at", null);
  if (error) throw error;
  return count || 0;
}
export async function markAllRead() {
  ok(await sb.from("notifications").update({ read_at: new Date().toISOString() }).eq("recipient_id", me()).is("read_at", null));
}

// ---------- Moderation ----------
export async function report(target, reason) {
  ok(await sb.from("reports").insert({ ...target, reason, reporter_id: me() }));
}
export async function block(userId) {
  const { error } = await sb.from("blocks").insert({ blocker_id: me(), blocked_id: userId });
  if (error && error.code !== "23505") throw error;
  // Blocking also removes any follow between you
  await sb.from("follows").delete().eq("follower_id", me()).eq("followee_id", userId);
}
export async function unblock(userId) { ok(await sb.from("blocks").delete().eq("blocker_id", me()).eq("blocked_id", userId)); }
export async function myBlocks() {
  return ok(await sb.from("blocks").select("blocked_id, created_at, profiles!blocks_blocked_fk(username, display_name)")
    .eq("blocker_id", me()).order("created_at", { ascending: false }));
}

// Admin
export async function openReports() {
  const base = "*, reporter:profiles!reports_reporter_fk(username), target_user:profiles!reports_user_fk(id, username, display_name)," +
               " post:posts(id, kind, body, author_id, author:profiles(username)), comment:comments(id, body, post_id, author_id, author:profiles(username))";
  const q = sel => sb.from("reports").select(sel).eq("status", "open").order("created_at", { ascending: true }).limit(100);
  const res = await q(base + ", review:gym_reviews(id, body, gym_id, author_id)");
  return ok(res.error ? await q(base) : res);   // gym_reviews missing = migration 005 not run yet
}
export async function resolveReport(id) {
  ok(await sb.from("reports").update({ status: "resolved", resolved_by: me() }).eq("id", id));
}
export async function setBanned(userId, banned) { ok(await sb.rpc("admin_set_banned", { target: userId, banned })); }

export async function deleteMyAccount() { ok(await sb.rpc("delete_my_account")); }
