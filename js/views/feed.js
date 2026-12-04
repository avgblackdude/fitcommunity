import { h, icon, empty } from "../ui.js";
import { onLeave, currentQuery, resolve } from "../router.js";
import { sb } from "../supabase.js";
import { session } from "../auth.js";
import * as api from "../api.js";
import { postList } from "../components.js";

export function feedView() {
  const scope = currentQuery().get("tab") === "following" ? "following" : "all";
  const tabs = h("div", { class: "seg", role: "tablist" },
    h("a", { href: "#/feed", class: "seg-btn" + (scope === "all" ? " on" : ""), role: "tab", "aria-selected": String(scope === "all") }, "Everyone"),
    h("a", { href: "#/feed?tab=following", class: "seg-btn" + (scope === "following" ? " on" : ""), role: "tab", "aria-selected": String(scope === "following") }, "Following"));

  const composeCta = h("a", { href: "#/new", class: "card compose-cta" },
    h("span", { class: "fake-input" }, "Share a workout, PR or thought…"),
    h("span", { class: "btn primary small" }, icon("plus", 18), "Post"));

  const list = postList(before => api.feed({ scope, before }), {
    emptyEl: scope === "following"
      ? empty("Your following feed is empty", "Follow people from their profile to see their posts here.", h("a", { class: "btn ghost", href: "#/feed" }, "Browse everyone"))
      : empty("No posts yet", "Be the first to share a workout!", h("a", { class: "btn primary", href: "#/new" }, "Create a post"))
  });

  // Live: show a "new posts" pill when others post
  let fresh = 0;
  const pill = h("button", { class: "new-pill", hidden: true, onclick: () => { window.scrollTo(0, 0); resolve(); } });
  const ch = sb.channel("feed-" + Date.now())
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "posts" }, payload => {
      if (payload.new.author_id === session.user.id) return;
      fresh++;
      pill.textContent = `↑ ${fresh} new post${fresh === 1 ? "" : "s"}`;
      pill.hidden = false;
    })
    .subscribe();
  onLeave(() => { sb.removeChannel(ch); list.stop(); });

  return h("div", { class: "page" },
    h("div", { class: "page-head" }, h("h1", null, "Feed"), tabs),
    pill, composeCta, list);
}
