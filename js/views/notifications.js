import { h, avatar, displayName, timeAgo, spinner, empty, errMsg } from "../ui.js";
import * as api from "../api.js";

export function notificationsView({ onRead } = {}) {
  const list = h("div", { class: "card list" }, spinner());
  (async () => {
    try {
      const rows = await api.notifications();
      if (!rows.length) { list.replaceWith(empty("No notifications yet", "When people comment, like your posts or follow you, it shows up here.")); return; }
      list.replaceChildren(...rows.map(n => {
        const who = n.actor || { username: "someone" };
        let text, href;
        if (n.type === "comment") { text = ["commented: “", n.detail || "", "”"]; href = "#/post/" + n.post_id; }
        else if (n.type === "reaction") { text = [n.detail === "comment" ? "liked your comment" : "liked your post"]; href = "#/post/" + n.post_id; }
        else if (n.type === "follow") { text = ["started following you"]; href = "#/u/" + who.username; }
        else { text = ["joined your challenge ", h("b", null, (n.challenge && n.challenge.title) || "")]; href = "#/c/" + n.challenge_id; }
        return h("a", { href, class: "list-row notif" + (n.read_at ? "" : " unread") },
          avatar(who, 40),
          h("div", { class: "grow" }, h("span", null, h("b", null, displayName(who)), " ", ...text),
            h("div", { class: "muted small" }, timeAgo(n.created_at))),
          n.read_at ? null : h("span", { class: "dot", "aria-label": "unread" }));
      }));
      if (rows.some(n => !n.read_at)) { await api.markAllRead(); onRead && onRead(); }
    } catch (e) { list.replaceChildren(h("p", { class: "error-text" }, errMsg(e))); }
  })();
  return h("div", { class: "page" }, h("div", { class: "page-head" }, h("h1", null, "Notifications")), list);
}
