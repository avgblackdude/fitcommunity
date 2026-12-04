// Every database call the app makes lives here.
import { sb } from "./supabase.js";
import { session } from "./auth.js";

const me = () => session.user && session.user.id;
const ok = ({ data, error }) => { if (error) throw error; return data; };

export const REACTIONS = [
  { kind: "strong", emoji: "💪", label: "Strong" },
  { kind: "fire",   emoji: "🔥", label: "Fire" },
  { kind: "clap",   emoji: "👏", label: "Clap" },
  { kind: "love",   emoji: "❤️", label: "Love" }
];
export const reactionEmoji = k => (REACTIONS.find(r => r.kind === k) || {}).emoji || "👍";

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

export async function getPost(id) {
  return ok(await sb.from("feed_posts").select("*").eq("id", id).maybeSingle());
}

export async function createPost(post) {
  return ok(await sb.from("posts").insert({ ...post, author_id: me() }).select("id").single());
}
export async function updatePostBody(id, body) {
  ok(await sb.from("posts").update({ body, edited_at: new Date().toISOString() }).eq("id", id));
}
export async function deletePost(id) { ok(await sb.from("posts").delete().eq("id", id)); }

// ---------- Comments ----------
export async function comments(postId) {
  return ok(await sb.from("comment_list").select("*").eq("post_id", postId).order("created_at", { ascending: true }).limit(500));
}
export async function addComment(postId, body) {
  ok(await sb.from("comments").insert({ post_id: postId, body, author_id: me() }));
}
export async function deleteComment(id) { ok(await sb.from("comments").delete().eq("id", id)); }

// ---------- Reactions (target = { post_id } or { comment_id }) ----------
export async function setReaction(target, kind, on) {
  if (on) {
    const { error } = await sb.from("reactions").insert({ ...target, kind, user_id: me() });
    if (error && error.code !== "23505") throw error;   // 23505 = already reacted
  } else {
    const col = target.post_id ? "post_id" : "comment_id";
    ok(await sb.from("reactions").delete().eq("user_id", me()).eq(col, target[col]).eq("kind", kind));
  }
}

// ---------- Profiles & follows ----------
export async function profileByUsername(username) {
  return ok(await sb.from("profile_cards").select("*").eq("username", username.toLowerCase()).maybeSingle());
}
export async function updateProfile({ display_name, bio }) {
  ok(await sb.from("profiles").update({ display_name, bio }).eq("id", me()));
}
export async function follow(id) {
  const { error } = await sb.from("follows").insert({ follower_id: me(), followee_id: id });
  if (error && error.code !== "23505") throw error;
}
export async function unfollow(id) { ok(await sb.from("follows").delete().eq("follower_id", me()).eq("followee_id", id)); }
export async function searchPeople(term) {
  const t = term.replace(/[%_,()]/g, "");
  return ok(await sb.from("profiles").select("id, username, display_name")
    .or(`username.ilike.%${t}%,display_name.ilike.%${t}%`).limit(20));
}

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
  return ok(await sb.from("group_members").select("role, joined_at, profiles(id, username, display_name)")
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
export async function myActiveChallenges() {
  const rows = ok(await sb.from("challenge_participants").select("challenges(id, title, starts_on, ends_on)").eq("user_id", me()));
  const today = new Date().toISOString().slice(0, 10);
  return rows.map(r => r.challenges).filter(c => c && c.ends_on >= today);
}
export async function deleteChallenge(id) { ok(await sb.from("challenges").delete().eq("id", id)); }

// ---------- Notifications ----------
export async function notifications() {
  return ok(await sb.from("notifications")
    .select("*, actor:profiles!notifications_actor_fk(username, display_name), challenge:challenges(title)")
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
  return ok(await sb.from("reports")
    .select("*, reporter:profiles!reports_reporter_fk(username), target_user:profiles!reports_user_fk(id, username, display_name)," +
            " post:posts(id, kind, body, author_id, author:profiles(username)), comment:comments(id, body, post_id, author_id, author:profiles(username))")
    .eq("status", "open").order("created_at", { ascending: true }).limit(100));
}
export async function resolveReport(id) {
  ok(await sb.from("reports").update({ status: "resolved", resolved_by: me() }).eq("id", id));
}
export async function setBanned(userId, banned) { ok(await sb.rpc("admin_set_banned", { target: userId, banned })); }

export async function deleteMyAccount() { ok(await sb.rpc("delete_my_account")); }
