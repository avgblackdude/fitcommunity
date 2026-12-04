import { h, icon, spinner, empty, toast, errMsg, avatar } from "../ui.js";
import { onLeave, navigate } from "../router.js";
import { sb } from "../supabase.js";
import { session } from "../auth.js";
import * as api from "../api.js";
import { postCard, commentItem } from "../components.js";

export function postView({ id }) {
  const page = h("div", { class: "page" },
    h("div", { class: "page-head" },
      h("button", { class: "icon-btn", "aria-label": "Back", onclick: () => history.length > 1 ? history.back() : navigate("/feed") }, icon("back")),
      h("h1", null, "Post")));
  const body = h("div", null, spinner());
  page.append(body);

  (async () => {
    let post;
    try { post = await api.getPost(id); }
    catch (e) { body.replaceChildren(h("p", { class: "error-text" }, errMsg(e))); return; }
    if (!post) { body.replaceChildren(empty("Post not found", "It may have been deleted.")); return; }

    const list = h("div", { class: "comments", "aria-live": "polite" });
    const countEl = h("h2", { class: "section-title" }, "Comments");
    let shown = new Set();

    async function loadComments() {
      try {
        const rows = await api.comments(id);
        list.replaceChildren(...rows.map(c => commentItem(c, post.author_id, { onDeleted: updateCount })));
        shown = new Set(rows.map(r => r.id));
        if (!rows.length) list.append(h("p", { class: "muted small no-comments" }, "No comments yet. Say something encouraging!"));
        updateCount();
      } catch (e) { list.replaceChildren(h("p", { class: "error-text" }, errMsg(e))); }
    }
    function updateCount() {
      const n = list.querySelectorAll(".comment").length;
      countEl.textContent = n ? `Comments (${n})` : "Comments";
    }

    const ta = h("textarea", { class: "input", rows: 1, maxlength: 1000, placeholder: "Add a comment…", "aria-label": "Add a comment",
      oninput: () => { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight, 180) + "px"; },
      onkeydown: e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) form.requestSubmit(); } });
    const send = h("button", { class: "btn primary", type: "submit" }, "Send");
    const form = h("form", {
      class: "comment-form",
      onsubmit: async e => {
        e.preventDefault();
        const v = ta.value.trim();
        if (!v) return;
        send.disabled = true;
        try { await api.addComment(id, v); ta.value = ""; ta.style.height = "auto"; await loadComments(); }
        catch (err) { toast(errMsg(err), "error"); }
        send.disabled = false;
      }
    }, avatar(session.profile, 34), ta, send);

    body.replaceChildren(postCard(post, { detail: true, onDeleted: () => navigate("/feed") }), countEl, list, form);
    loadComments();

    // Live: reload when someone else comments
    const ch = sb.channel("comments-" + id + "-" + Date.now())
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "comments", filter: `post_id=eq.${id}` }, payload => {
        if (!shown.has(payload.new.id)) loadComments();
      })
      .subscribe();
    onLeave(() => sb.removeChannel(ch));
  })();

  return page;
}
