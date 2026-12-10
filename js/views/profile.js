import { h, icon, avatar, displayName, spinner, empty, toast, errMsg, popupMenu, confirmDialog } from "../ui.js";
import { navigate } from "../router.js";
import { session } from "../auth.js";
import * as api from "../api.js";
import { postList, reportFlow, blockFlow } from "../components.js";

// Big profile picture at the top of a profile (shrinks to 140px on phones, see .profile-photo)
const profilePhoto = user => { const a = avatar(user, 160); a.classList.add("profile-photo"); return a; };

export function profileView({ username }) {
  const page = h("div", { class: "page" }, spinner());
  (async () => {
    let p;
    try { p = await api.profileByUsername(username); }
    catch (e) { page.replaceChildren(h("p", { class: "error-text" }, errMsg(e))); return; }
    if (!p) { page.replaceChildren(empty("User not found", `There's no one called @${username}.`)); return; }
    const isMe = session.user && p.id === session.user.id;

    // Totals (All-time workouts · Followers · Following) are only for you and your followers;
    // the server sends nulls to everyone else.
    const stat = (n, label) => h("div", { class: "stat" }, h("b", null, n ?? 0), h("span", null, label));
    const stats = h("div", { class: "stats" });
    const drawStats = card => {
      if (!isMe && card.follower_count == null) {
        stats.replaceChildren();          // not following: no totals, no caption
        stats.hidden = true;
        return;
      }
      stats.hidden = false;
      stats.replaceChildren(
        isMe ? h("a", { class: "stat", href: "#/train" }, h("b", null, card.workout_total ?? 0), h("span", null, "All-time workouts"))
             : stat(card.workout_total, "All-time workouts"),
        stat(card.follower_count, "Followers"),
        stat(card.following_count, "Following"));
    };
    drawStats(p);
    let following = p.is_following;
    const followBtn = h("button", { class: "btn " + (following ? "ghost" : "primary"), onclick: async () => {
      followBtn.disabled = true;
      try {
        if (following) await api.unfollow(p.id); else await api.follow(p.id);
        following = !following;
        followBtn.textContent = following ? "Following" : "Follow";
        followBtn.className = "btn " + (following ? "ghost" : "primary");
        // Following unlocks their totals, unfollowing hides them again
        const fresh = await api.profileByUsername(p.username).catch(() => null);
        if (fresh) drawStats(fresh);
      } catch (e) { toast(errMsg(e), "error"); }
      followBtn.disabled = false;
    } }, following ? "Following" : "Follow");

    const moreBtn = h("button", { class: "icon-btn", "aria-label": "More options", onclick: e => {
      e.stopPropagation();
      popupMenu(moreBtn, [
        { label: `Report @${p.username}`, action: () => reportFlow({ user_id: p.id }, "user") },
        { label: `Block @${p.username}`, danger: true, action: () => blockFlow(p.id, p.username, () => navigate("/feed")) },
        session.profile && session.profile.is_admin && p.avatar_url ? { label: "Remove profile photo (admin)", danger: true, action: async () => {
          if (!(await confirmDialog(`Remove @${p.username}'s profile photo?`, { ok: "Remove", danger: true }))) return;
          try { await api.adminClearPhoto(p.id); toast("Photo removed"); photo.replaceWith(photo = profilePhoto({ ...p, avatar_url: null })); }
          catch (e) { toast(errMsg(e), "error"); }
        } } : null
      ].filter(Boolean));
    } }, icon("more"));

    // Weekly goal + streak (personal, not a ranking); hidden without a goal
    const goalLine = h("div", { class: "profile-goal", hidden: true });
    api.weekProgress(p.id).then(g => {
      if (!g || !g.goal) return;
      goalLine.replaceChildren(...[
        g.streak ? h("span", { class: "streak-chip" }, `🔥 ${g.streak}-week streak`) : null,
        h("span", { class: "muted small" }, `Goal: ${g.goal}× a week · ${g.this_week} this week`)].filter(Boolean));
      goalLine.hidden = false;
    }).catch(() => {});
    let photo = profilePhoto(p);
    // Private profile (migration 018): just who it is, nothing else
    if (p.is_private && !isMe) {
      page.replaceChildren(h("section", { class: "card profile-head" },
        photo,
        h("div", { class: "profile-info" },
          h("h1", null, displayName(p)),
          h("p", { class: "muted" }, "@" + p.username),
          h("p", { class: "muted small totals-locked" }, icon("lock", 14), " This account is private"),
          h("div", { class: "row" }, moreBtn))));
      return;
    }
    const header = h("section", { class: "card profile-head" },
      photo,
      h("div", { class: "profile-info" },
        h("h1", null, displayName(p), p.is_admin ? h("span", { class: "badge" }, "Admin") : null),
        h("p", { class: "muted" }, "@" + p.username),
        p.bio ? h("p", { class: "bio" }, p.bio) : null,
        stats,
        goalLine,
        h("div", { class: "row" },
          isMe ? h("a", { class: "btn ghost", href: "#/settings" }, "Edit profile") : [followBtn, moreBtn])));

    page.replaceChildren(header,
      h("h2", { class: "section-title" }, "Posts"),
      postList(before => api.feed({ authorId: p.id, before }), {
        emptyEl: empty(isMe ? "You haven't posted yet" : "No posts yet", null,
          isMe ? h("a", { class: "btn primary", href: "#/new" }, "Create your first post") : null)
      }));
  })();
  return page;
}
