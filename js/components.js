// Shared building blocks: post cards, reactions, workout/PR display, comments.
import { h, appendKids, icon, avatar, displayName, timeAgo, fmtNum, toast, errMsg, popupMenu, confirmDialog, promptDialog } from "./ui.js";
import { navigate } from "./router.js";
import { session } from "./auth.js";
import * as api from "./api.js";
import { CATEGORIES, catColor, entryCategory } from "./exercises.js";
import { setsText } from "./personal.js";
import { recapView } from "./recap.js";

export const e1rm = (w, r) => (r === 1 ? w : w * (1 + r / 30));   // Epley, same as Fitness Quest

// ---------- Like (the only reaction) ----------
// counts = { kind: n } and mine = [kinds] from the database views; every kind counts as a
// like (older emoji reactions are turned into likes by migration 012).
export function reactionBar(target, counts = {}, mine = [], { compact = false } = {}) {
  const state = { n: Object.values(counts || {}).reduce((a, b) => a + (+b || 0), 0), on: (mine || []).length > 0 };
  const bar = h("div", { class: "reactions" + (compact ? " compact" : "") });
  const draw = () => {
    const { n, on } = state;
    bar.replaceChildren(h("button", {
      class: "react like" + (on ? " on" : "") + (compact && !n && !on ? " ghost-react" : ""), "aria-pressed": on ? "true" : "false",
      "aria-label": (on ? "Unlike" : "Like") + (n ? `, ${n} like${n === 1 ? "" : "s"}` : ""), title: on ? "Unlike" : "Like", onclick: toggle
    }, icon("thumb", compact ? 16 : 18), compact ? null : h("span", { class: "like-label" }, "Like"), n ? h("span", { class: "count" }, n) : null));
  };
  async function toggle() {
    if (session.profile && session.profile.is_banned) return toast("Your account can't like posts right now.", "error");
    const on = !state.on;
    state.on = on; state.n = Math.max(0, state.n + (on ? 1 : -1)); draw();   // optimistic
    try { await api.setLike(target, on); }
    catch (e) {
      state.on = !on; state.n = Math.max(0, state.n + (on ? -1 : 1)); draw();
      toast(errMsg(e), "error");
    }
  }
  draw();
  return bar;
}

// ---------- Workout & PR display ----------
const CAT_ORDER = [...CATEGORIES, "Other"];

export function workoutStats(w) {
  let sets = 0, volume = 0, minutes = 0, prs = 0;
  (w.exercises || []).forEach(ex => {
    if (ex.cardio) { minutes += Number(ex.cardio.minutes) || 0; return; }
    (ex.sets || []).forEach(s => { if (s && (s.reps || s.weight)) { sets++; volume += (Number(s.reps) || 0) * (Number(s.weight) || 0); if (s.pr) prs++; } });
  });
  const cats = CAT_ORDER.filter(c => (w.exercises || []).some(ex => entryCategory(ex) === c));
  return { count: (w.exercises || []).length, sets, volume, minutes, prs, cats };
}

// Thin bar split into the colors of the body parts trained
export const bpStripe = cats => h("div", { class: "bp-stripe", "aria-hidden": "true" },
  (cats.length ? cats : ["Other"]).map(c => h("i", { style: { background: catColor(c) } })));

export function statTiles(w) {
  const s = workoutStats(w), unit = w.unit || "lb";
  const tile = (n, label, cls = "") => h("div", { class: "stat-tile" + cls }, h("b", null, n), h("span", null, label));
  return h("div", { class: "stat-tiles" },
    s.prs ? tile([icon("trophy", 16), " ", s.prs], s.prs === 1 ? "new PR" : "new PRs", " pr-tile") : null,
    s.volume ? tile(fmtNum(Math.round(s.volume)), `${unit} volume`) : null,
    s.sets ? tile(s.sets, s.sets === 1 ? "set" : "sets") : null,
    s.minutes ? tile(fmtNum(s.minutes), "cardio min") : null,
    tile(s.count, s.count === 1 ? "exercise" : "exercises"));
}

// Exercises grouped by body part. `limit` shows only the first N exercises.
export function workoutView(w, { limit = Infinity } = {}) {
  if (!w || !Array.isArray(w.exercises)) return null;
  let shown = 0;
  const groups = CAT_ORDER.map(cat => {
    const items = w.exercises.filter(ex => entryCategory(ex) === cat);
    const rows = [];
    for (const ex of items) {
      if (shown >= limit) break;
      shown++;
      let detail;
      if (ex.cardio) {
        detail = [ex.cardio.minutes ? fmtNum(ex.cardio.minutes) + " min" : "",
          ex.cardio.distance ? fmtNum(ex.cardio.distance) + " " + (ex.cardio.distUnit || w.distUnit || "mi") : ""].filter(Boolean).join(" · ");
      } else {
        detail = setsText(ex.sets);
      }
      rows.push(h("li", null, h("span", { class: "ex-name" }, ex.name || "Exercise"), h("span", { class: "ex-sets" }, detail || "—")));
    }
    return rows.length ? h("div", { class: "ex-group", style: { "--cat": catColor(cat) } },
      h("span", { class: "cat-tag" }, cat), h("ul", { class: "ex-list" }, rows)) : null;
  }).filter(Boolean);
  return h("div", { class: "ex-groups" }, groups);
}

export function prView(pr) {
  if (!pr) return null;
  const unit = pr.unit || "lb";
  const est = pr.e1rm || (pr.weight ? e1rm(Number(pr.weight), Number(pr.reps) || 1) : null);
  return h("div", { class: "pr-card" },
    h("div", { class: "pr-badge" }, icon("trophy", 18), "New PR"),
    h("div", { class: "pr-ex" }, pr.exercise || "Lift"),
    h("div", { class: "pr-main" }, pr.weight ? `${fmtNum(pr.weight)} ${unit} × ${pr.reps || 1}` : `${pr.reps || 0} reps`),
    est && Number(pr.reps) > 1 ? h("div", { class: "pr-sub" }, `Estimated 1-rep max: ${fmtNum(Math.round(est))} ${unit}`) : null);
}

// ---------- Form-check video (private bucket: played through a 1-hour signed link) ----------
export function formCheckVideo(path) {
  const box = h("div", { class: "formcheck" }, h("span", { class: "formcheck-tag" }, "🎥 Form check"));
  const v = h("video", { controls: true, playsinline: true, preload: "metadata", "aria-label": "Form-check video" });
  box.append(v);
  api.videoUrl(path).then(url => { v.src = url; })
    .catch(() => box.replaceChildren(h("p", { class: "muted small" }, "This video is unavailable.")));
  return box;
}

// ---------- Report / block helpers ----------
export async function reportFlow(target, what) {
  const reason = await promptDialog(`Report ${what}`, "What's wrong? (spam, harassment, unsafe advice...)", { ok: "Send report" });
  if (!reason) return;
  try { await api.report(target, reason); toast("Thanks. A moderator will review it."); }
  catch (e) { toast(errMsg(e), "error"); }
}

export async function blockFlow(userId, username, after) {
  if (!(await confirmDialog(`Block @${username}? You won't see each other's posts or comments, and they can't comment on yours. You can unblock in Settings.`, { ok: "Block", danger: true }))) return;
  try { await api.block(userId); toast(`@${username} blocked`); after && after(); }
  catch (e) { toast(errMsg(e), "error"); }
}

// ---------- Post card ----------
export function postCard(p, { detail = false, onDeleted } = {}) {
  const isMine = session.user && p.author_id === session.user.id;
  const isAdmin = session.profile && session.profile.is_admin;
  const author = { username: p.username, display_name: p.display_name, avatar_url: p.avatar_url };
  const isWorkout = p.kind === "workout" && p.workout && Array.isArray(p.workout.exercises);
  const stats = isWorkout ? workoutStats(p.workout) : null;
  const isRecap = p.kind === "recap" && p.recap;
  const isFormCheck = p.kind === "formcheck" && p.video_path;
  const card = h("article", { class: "card post " + (isWorkout ? "session-card" : p.kind === "pr" ? "pr-post" : isRecap ? "recap-post" : isFormCheck ? "formcheck-post" : "note-card") });

  const open = () => navigate("/post/" + p.id);
  const bodyText = p.body ? h("p", { class: "post-body" + (isWorkout || isRecap || p.kind === "pr" ? " caption" : "") + (detail ? "" : " clamp") }, p.body) : null;

  const menuBtn = h("button", {
    class: "icon-btn", "aria-label": "Post options",
    onclick: e => {
      e.stopPropagation();
      popupMenu(menuBtn, [
        !detail && { label: "Open post", action: open },
        isMine && p.kind !== "pr" && { label: "Edit text", action: () => editPost(p, card) },
        (isMine || isAdmin) && { label: "Delete post", danger: true, action: async () => {
          if (!(await confirmDialog("Delete this post and its comments?", { ok: "Delete", danger: true }))) return;
          try { await api.deletePost(p.id); card.remove(); toast("Post deleted"); onDeleted && onDeleted(); }
          catch (err) { toast(errMsg(err), "error"); }
        } },
        !isMine && { label: "Report post", action: () => reportFlow({ post_id: p.id }, "post") },
        !isMine && { label: `Block @${p.username}`, danger: true, action: () => blockFlow(p.author_id, p.username, () => card.remove()) }
      ]);
    }
  }, icon("more", 20));

  const where = [];
  if (p.group_slug) where.push(h("a", { href: "#/g/" + p.group_slug, class: "where" }, "in ", h("b", null, p.group_name)));
  if (p.challenge_id && p.challenge_title) where.push(h("a", { href: "#/c/" + p.challenge_id, class: "where" }, icon("flag", 14), " ", p.challenge_title));

  const time = h("time", { datetime: p.created_at, title: new Date(p.created_at).toLocaleString() }, timeAgo(p.created_at));
  const what = isWorkout ? ["trained ", h("b", null, stats.cats.filter(c => c !== "Other").join(" · ") || "a workout"), " · "]
    : p.kind === "pr" ? ["hit a new PR · "] : isRecap ? ["shared their week · "] : isFormCheck ? ["asked for a form check · "] : [];

  // Workout: show the first few exercises in the feed, all of them on the post page
  const LIMIT = 4;
  const moreCount = isWorkout && !detail ? Math.max(0, stats.count - LIMIT) : 0;

  appendKids(card, [
    isWorkout ? bpStripe(stats.cats) : null,
    h("header", { class: "post-head" },
      h("a", { href: "#/u/" + p.username, class: "post-author" },
        avatar(author, p.kind === "text" ? 32 : 38),
        h("span", { class: "who" },
          h("span", { class: "who-name" }, h("b", null, displayName(author))),
          h("span", { class: "muted small" }, what, time, p.edited_at ? " · edited" : ""))),
      menuBtn),
    p.kind === "pr" ? prView(p.pr) : null,
    isRecap ? recapView(p.recap) : null,
    isFormCheck ? formCheckVideo(p.video_path) : null,
    isWorkout ? [
      p.workout.title ? h("h3", { class: "session-title" }, p.workout.title) : null,
      statTiles(p.workout),
      workoutView(p.workout, { limit: detail ? Infinity : LIMIT }),
      moreCount ? h("a", { href: "#/post/" + p.id, class: "more-ex" }, `+${moreCount} more exercise${moreCount === 1 ? "" : "s"}`) : null
    ] : null,
    bodyText,
    where.length ? h("div", { class: "post-where" }, where) : null,
    h("footer", { class: "post-foot" },
      reactionBar({ post_id: p.id }, p.reaction_counts, p.my_reactions),
      isWorkout ? h("button", { type: "button", class: "btn ghost small do-workout", title: "Copy these exercises into today's Training",
        onclick: () => doThisWorkout(p) }, icon("dumbbell", 16), "Do this workout") : null,
      detail ? null : h("a", { href: "#/post/" + p.id, class: "comment-link", "aria-label": `${p.comment_count} comments` },
        icon("comment", 20), h("span", null, p.comment_count || "")))]);

  if (!detail && bodyText) bodyText.addEventListener("click", open);
  return card;
}

// Copies a workout's exercises (names only, no sets) into today's Training.
// Training picks them up from sessionStorage; nothing is saved until sets are added.
async function doThisWorkout(p) {
  const list = (p.workout.exercises || []).filter(ex => ex && ex.name)
    .map(ex => ({ name: String(ex.name).slice(0, 60), category: entryCategory(ex), cardio: !!ex.cardio }));
  if (!list.length) return;
  const who = session.user && p.author_id === session.user.id ? "this workout" : `@${p.username}'s workout`;
  if (!(await confirmDialog(`Add the ${list.length} exercise${list.length === 1 ? "" : "s"} from ${who} to today's training? Your sets start empty, pre-filled from your last time.`, { ok: "Add to today" }))) return;
  sessionStorage.setItem("fc.copyWorkout", JSON.stringify({ from: p.username, exercises: list }));
  navigate("/train?copy=1");
}

function editPost(p, card) {
  const body = card.querySelector(".post-body");
  const ta = h("textarea", { class: "input", rows: 4, maxlength: 2000, value: p.body || "" });
  const form = h("div", { class: "edit-box" }, ta,
    h("div", { class: "row end" },
      h("button", { class: "btn ghost", onclick: () => form.replaceWith(body || h("span")) }, "Cancel"),
      h("button", { class: "btn primary", onclick: async () => {
        const v = ta.value.trim();
        if (p.kind === "text" && !v) return toast("Text posts can't be empty", "error");
        try {
          await api.updatePostBody(p.id, v);
          p.body = v;
          const nb = h("p", { class: "post-body" }, v);
          form.replaceWith(nb);
          toast("Post updated");
        } catch (e) { toast(errMsg(e), "error"); }
      } }, "Save")));
  if (body) body.replaceWith(form);
  else card.querySelector(".post-foot").before(form);
  ta.focus();
}

// ---------- Comment ----------
export function commentItem(c, postAuthorId, { onDeleted } = {}) {
  const isMine = session.user && c.author_id === session.user.id;
  const canDelete = isMine || (session.user && postAuthorId === session.user.id) || (session.profile && session.profile.is_admin);
  const author = { username: c.username, display_name: c.display_name, avatar_url: c.avatar_url };
  const el = h("div", { class: "comment" });
  const menuBtn = h("button", {
    class: "icon-btn small", "aria-label": "Comment options",
    onclick: e => {
      e.stopPropagation();
      popupMenu(menuBtn, [
        canDelete && { label: "Delete comment", danger: true, action: async () => {
          if (!(await confirmDialog("Delete this comment?", { ok: "Delete", danger: true }))) return;
          try { await api.deleteComment(c.id); el.remove(); onDeleted && onDeleted(); }
          catch (err) { toast(errMsg(err), "error"); }
        } },
        !isMine && { label: "Report comment", action: () => reportFlow({ comment_id: c.id }, "comment") },
        !isMine && { label: `Block @${c.username}`, danger: true, action: () => blockFlow(c.author_id, c.username, () => el.remove()) }
      ]);
    }
  }, icon("more", 18));
  appendKids(el, [
    h("a", { href: "#/u/" + c.username, "aria-label": displayName(author) }, avatar(author, 34)),
    h("div", { class: "comment-main" },
      h("div", { class: "comment-bubble" },
        h("div", { class: "comment-head" },
          h("a", { href: "#/u/" + c.username }, h("b", null, displayName(author))),
          h("span", { class: "muted small" }, timeAgo(c.created_at))),
        h("p", null, c.body)),
      reactionBar({ comment_id: c.id }, c.reaction_counts, c.my_reactions, { compact: true })),
    (canDelete || !isMine) ? menuBtn : null]);
  return el;
}

// ---------- Infinite list of posts ----------
export function postList(loadPage, { emptyEl } = {}) {
  const wrap = h("div", { class: "post-list" });
  const more = h("button", { class: "btn ghost block load-more", hidden: true }, "Load more");
  const status = h("div", { class: "list-status" });
  let last = null, loading = false, done = false, count = 0;

  async function load() {
    if (loading || done) return;
    loading = true;
    status.replaceChildren(h("div", { class: "spinner", role: "status", "aria-label": "Loading" }));
    try {
      const rows = await loadPage(last);
      rows.forEach(p => wrap.append(postCard(p)));
      count += rows.length;
      if (rows.length) last = rows[rows.length - 1].created_at;
      done = rows.length < api.PAGE;
      status.replaceChildren();
      if (!count && emptyEl) status.append(emptyEl);
      more.hidden = done;
    } catch (e) {
      status.replaceChildren(h("p", { class: "error-text" }, errMsg(e)));
    }
    loading = false;
  }
  more.addEventListener("click", load);
  // auto-load when the button scrolls into view
  const io = "IntersectionObserver" in window ? new IntersectionObserver(es => { if (es.some(x => x.isIntersecting)) load(); }, { rootMargin: "400px" }) : null;
  if (io) io.observe(more);
  load();
  const el = h("div", null, wrap, status, more);
  el.prependPost = p => { wrap.prepend(postCard(p)); status.replaceChildren(); count++; };
  el.stop = () => io && io.disconnect();
  return el;
}
