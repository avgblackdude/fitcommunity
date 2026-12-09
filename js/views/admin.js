import { h, appendKids, timeAgo, spinner, empty, toast, errMsg, confirmDialog } from "../ui.js";
import { session } from "../auth.js";
import * as api from "../api.js";

export function adminView() {
  if (!session.profile || !session.profile.is_admin) {
    return h("div", { class: "page" }, empty("Admins only", "You don't have access to this page."));
  }
  const list = h("div", null, spinner());
  async function load() {
    try {
      const rows = await api.openReports();
      if (!rows.length) { list.replaceChildren(empty("All clear ✅", "No open reports.")); return; }
      list.replaceChildren(...rows.map(reportCard));
    } catch (e) { list.replaceChildren(h("p", { class: "error-text" }, errMsg(e))); }
  }

  function reportCard(r) {
    let what, preview, offender, removeFn, link;
    if (r.comment) {
      what = "Comment"; preview = r.comment.body; offender = r.comment.author;
      removeFn = () => api.deleteComment(r.comment.id); link = "#/post/" + r.comment.post_id;
      offender = { id: r.comment.author_id, username: r.comment.author && r.comment.author.username };
    } else if (r.post) {
      what = "Post (" + r.post.kind + ")"; preview = r.post.body || "(workout / PR with no caption)";
      removeFn = () => api.deletePost(r.post.id); link = "#/post/" + r.post.id;
      offender = { id: r.post.author_id, username: r.post.author && r.post.author.username };
    } else if (r.review) {
      what = "Gym review"; preview = r.review.body;
      removeFn = () => api.deleteReview(r.review.id);   // gyms tab removed: no page to link to
      offender = r.target_user ? { id: r.target_user.id, username: r.target_user.username } : { id: r.review.author_id };
    } else if (r.target_user) {
      what = "User"; preview = "@" + r.target_user.username; link = "#/u/" + r.target_user.username;
      offender = { id: r.target_user.id, username: r.target_user.username };
    } else {
      what = "Deleted content"; preview = "The reported content no longer exists.";
    }
    const card = h("div", { class: "card report" });
    const act = async (fn, msg) => {
      try { await fn(); await api.resolveReport(r.id); toast(msg); card.remove(); if (!list.querySelector(".report")) load(); }
      catch (e) { toast(errMsg(e), "error"); }
    };
    appendKids(card, [
      h("div", { class: "row between" }, h("b", null, what), h("span", { class: "muted small" }, timeAgo(r.created_at))),
      h("p", { class: "muted small" }, "Reported by @", (r.reporter && r.reporter.username) || "?", offender && offender.username ? [" · author @", offender.username] : null),
      h("blockquote", null, preview),
      h("p", null, h("b", null, "Reason: "), r.reason),
      h("div", { class: "row wrap" },
        link ? h("a", { class: "btn ghost small", href: link }, "View") : null,
        removeFn ? h("button", { class: "btn danger small", onclick: async () => {
          if (await confirmDialog("Remove this content?", { ok: "Remove", danger: true })) act(removeFn, "Content removed");
        } }, "Remove content") : null,
        offender && offender.id ? h("button", { class: "btn ghost danger small", onclick: async () => {
          if (await confirmDialog(`Ban @${offender.username}? They'll be able to read but not post, comment or react.`, { ok: "Ban user", danger: true }))
            act(() => api.setBanned(offender.id, true), "User banned");
        } }, "Ban user") : null,
        h("button", { class: "btn ghost small", onclick: () => act(async () => {}, "Report dismissed") }, "Dismiss"))]);
    return card;
  }
  load();
  return h("div", { class: "page" },
    h("div", { class: "page-head" }, h("h1", null, "Moderation")),
    h("p", { class: "muted" }, "Open reports, oldest first. Removing content or banning also closes the report."),
    list);
}
