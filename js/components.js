// Shared building blocks: post cards, reactions, workout/PR display, comments.
import { h, appendKids, icon, avatar, displayName, timeAgo, fmtNum, toast, errMsg, popupMenu, confirmDialog, promptDialog } from "./ui.js";
import { navigate } from "./router.js";
import { session } from "./auth.js";
import * as api from "./api.js";

export const e1rm = (w, r) => (r === 1 ? w : w * (1 + r / 30));   // Epley, same as Fitness Quest

// ---------- Reactions ----------
export function reactionBar(target, counts = {}, mine = [], { compact = false } = {}) {
  const state = { counts: { ...counts }, mine: new Set(mine) };
  const bar = h("div", { class: "reactions" + (compact ? " compact" : "") });
  const draw = () => {
    bar.replaceChildren(...api.REACTIONS.map(r => {
      const n = state.counts[r.kind] || 0;
      const on = state.mine.has(r.kind);
      if (compact && !n && !on) return h("button", {
        class: "react ghost-react", "aria-label": r.label, title: r.label, onclick: () => toggle(r.kind)
      }, r.emoji);
      return h("button", {
        class: "react" + (on ? " on" : ""), "aria-pressed": on ? "true" : "false",
        "aria-label": `${r.label}${n ? ", " + n : ""}`, title: r.label, onclick: () => toggle(r.kind)
      }, h("span", { class: "emoji" }, r.emoji), n ? h("span", { class: "count" }, n) : null);
    }));
  };
  async function toggle(kind) {
    if (session.profile && session.profile.is_banned) return toast("Your account can't react right now.", "error");
    const on = !state.mine.has(kind);
    // optimistic update
    on ? state.mine.add(kind) : state.mine.delete(kind);
    state.counts[kind] = Math.max(0, (state.counts[kind] || 0) + (on ? 1 : -1));
    draw();
    try { await api.setReaction(target, kind, on); }
    catch (e) {
      on ? state.mine.delete(kind) : state.mine.add(kind);
      state.counts[kind] = Math.max(0, (state.counts[kind] || 0) + (on ? -1 : 1));
      draw();
      toast(errMsg(e), "error");
    }
  }
  draw();
  return bar;
}

// ---------- Workout & PR display ----------
export function workoutView(w) {
  if (!w || !Array.isArray(w.exercises)) return null;
  const unit = w.unit || "lb";
  let sets = 0, volume = 0, minutes = 0;
  const rows = w.exercises.map(ex => {
    if (ex.cardio) {
      minutes += Number(ex.cardio.minutes) || 0;
      const parts = [];
      if (ex.cardio.minutes) parts.push(fmtNum(ex.cardio.minutes) + " min");
      if (ex.cardio.distance) parts.push(fmtNum(ex.cardio.distance) + " " + (ex.cardio.distUnit || w.distUnit || "mi"));
      return h("li", null, h("span", { class: "ex-name" }, ex.name || "Cardio"), h("span", { class: "ex-sets" }, parts.join(" · ") || "—"));
    }
    const ss = (ex.sets || []).filter(s => s && (s.reps || s.weight));
    ss.forEach(s => { sets++; volume += (Number(s.reps) || 0) * (Number(s.weight) || 0); });
    return h("li", null,
      h("span", { class: "ex-name" }, ex.name || "Exercise"),
      h("span", { class: "ex-sets" }, ss.map(s => s.weight ? `${s.reps || 0}×${fmtNum(s.weight)}` : `${s.reps || 0} reps`).join(", ") || "—"));
  });
  const chips = [
    h("span", { class: "chip" }, `${w.exercises.length} exercise${w.exercises.length === 1 ? "" : "s"}`),
    sets ? h("span", { class: "chip" }, `${sets} sets`) : null,
    volume ? h("span", { class: "chip" }, `${fmtNum(Math.round(volume))} ${unit} volume`) : null,
    minutes ? h("span", { class: "chip" }, `${fmtNum(minutes)} min cardio`) : null
  ];
  return h("div", { class: "workout" },
    h("div", { class: "workout-head" }, icon("dumbbell", 18), h("b", null, w.title || "Workout"), h("span", { class: "muted small" }, unit)),
    h("ul", { class: "ex-list" }, rows),
    h("div", { class: "chips" }, chips));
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
  const author = { username: p.username, display_name: p.display_name };
  const card = h("article", { class: "card post" });

  const open = () => navigate("/post/" + p.id);
  const bodyText = p.body ? h("p", { class: "post-body" + (detail ? "" : " clamp") }, p.body) : null;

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

  appendKids(card, [
    h("header", { class: "post-head" },
      h("a", { href: "#/u/" + p.username, class: "post-author" },
        avatar(author, 42),
        h("span", { class: "who" },
          h("b", null, displayName(author)),
          h("span", { class: "muted small" }, "@" + p.username, " · ", h("time", { datetime: p.created_at, title: new Date(p.created_at).toLocaleString() }, timeAgo(p.created_at)),
            p.edited_at ? " · edited" : ""))),
      menuBtn),
    where.length ? h("div", { class: "post-where" }, where) : null,
    p.kind === "pr" ? prView(p.pr) : null,
    bodyText,
    p.kind === "workout" ? workoutView(p.workout) : null,
    h("footer", { class: "post-foot" },
      reactionBar({ post_id: p.id }, p.reaction_counts, p.my_reactions),
      detail ? null : h("a", { href: "#/post/" + p.id, class: "comment-link", "aria-label": `${p.comment_count} comments` },
        icon("comment", 20), h("span", null, p.comment_count || "")))]);

  if (!detail && bodyText) bodyText.addEventListener("click", open);
  return card;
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
  const author = { username: c.username, display_name: c.display_name };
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
