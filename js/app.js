// App entry point: builds the shell (nav bars), wires up routes, starts live notification badge.
import { h, appendKids, icon, avatar, clear, toast } from "./ui.js";
import { route, startRouter, navigate, resolve, currentPath } from "./router.js";
import { APP_NAME, isConfigured } from "./config.js";
import { initClient, sb } from "./supabase.js";
import { initAuth, session, onAuthChange } from "./auth.js";
import { applyTheme } from "./theme.js";
import * as api from "./api.js";

import { landingView } from "./views/landing.js";
import { loginView, signupView, forgotView, resetView } from "./views/auth.js";
import { feedView } from "./views/feed.js";
import { postView } from "./views/post.js";
import { composerView } from "./views/composer.js";
import { profileView } from "./views/profile.js";
import { groupsView, groupView, challengeView } from "./views/groups.js";
import { notificationsView } from "./views/notifications.js";
import { settingsView } from "./views/settings.js";
import { adminView } from "./views/admin.js";

applyTheme();
document.title = APP_NAME;

const view = document.getElementById("view");
const sidenav = document.getElementById("sidenav");
const tabbar = document.getElementById("tabbar");
const topbar = document.getElementById("topbar");

// ---------- Unread notifications badge ----------
let unread = 0, notifChannel = null;
function setUnread(n) {
  unread = n;
  document.querySelectorAll(".notif-badge").forEach(b => { b.textContent = n > 99 ? "99+" : n; b.hidden = !n; });
  document.title = (n ? `(${n}) ` : "") + APP_NAME;
}
async function startNotifications() {
  if (notifChannel) { sb.removeChannel(notifChannel); notifChannel = null; }
  if (!session.user) { setUnread(0); return; }
  try { setUnread(await api.unreadCount()); } catch { /* ignore */ }
  notifChannel = sb.channel("notif-" + session.user.id)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `recipient_id=eq.${session.user.id}` },
      () => setUnread(unread + 1))
    .subscribe();
}

// ---------- Navigation bars ----------
function navLinks() {
  const p = session.profile;
  return [
    { href: "#/feed", ico: "home", label: "Feed", match: /^\/(feed)?$/ },
    { href: "#/groups", ico: "groups", label: "Groups", match: /^\/(groups|g\/|c\/)/ },
    { href: "#/new", ico: "plus", label: "Post", match: /^\/new/, primary: true },
    { href: "#/notifications", ico: "bell", label: "Alerts", match: /^\/notifications/, badge: true },
    { href: p ? "#/u/" + p.username : "#/settings", ico: "user", label: "Profile", match: { test: path => !!p && path === "/u/" + p.username } }
  ];
}

function drawNav(path) {
  const loggedIn = !!session.user;
  document.body.classList.toggle("logged-in", loggedIn);
  clear(sidenav); clear(tabbar); clear(topbar);
  if (!loggedIn) return;
  const links = navLinks();
  const badge = () => h("span", { class: "notif-badge", hidden: !unread }, unread);

  // Desktop sidebar
  appendKids(sidenav, [
    h("a", { href: "#/feed", class: "brand" }, h("span", { class: "brand-mark" }, icon("dumbbell", 22)), h("span", null, APP_NAME)),
    ...links.filter(l => !l.primary).map(l => h("a", { href: l.href, class: "side-link" + (l.match.test(path) ? " on" : ""), "aria-current": l.match.test(path) ? "page" : null },
      icon(l.ico), h("span", null, l.label === "Alerts" ? "Notifications" : l.label), l.badge ? badge() : null)),
    h("a", { href: "#/settings", class: "side-link" + (/^\/settings/.test(path) ? " on" : "") }, icon("settings"), h("span", null, "Settings")),
    session.profile && session.profile.is_admin
      ? h("a", { href: "#/admin", class: "side-link" + (/^\/admin/.test(path) ? " on" : "") }, icon("shield"), h("span", null, "Moderation")) : null,
    h("a", { href: "#/new", class: "btn primary block side-post" }, icon("plus", 18), "New post"),
    session.profile ? h("a", { href: "#/u/" + session.profile.username, class: "side-me" }, avatar(session.profile, 36),
      h("span", null, h("b", null, session.profile.display_name || session.profile.username), h("small", { class: "muted" }, "@" + session.profile.username))) : null]);

  // Phone top bar
  topbar.append(
    h("a", { href: "#/feed", class: "brand" }, h("span", { class: "brand-mark" }, icon("dumbbell", 20)), h("span", null, APP_NAME)),
    h("div", { class: "row" },
      session.profile && session.profile.is_admin ? h("a", { href: "#/admin", class: "icon-btn", "aria-label": "Moderation" }, icon("shield")) : null,
      h("a", { href: "#/settings", class: "icon-btn", "aria-label": "Settings" }, icon("settings"))));

  // Phone bottom tab bar
  tabbar.append(...links.map(l => h("a", {
    href: l.href, class: "tab" + (l.primary ? " tab-post" : "") + (l.match.test(path) ? " on" : ""),
    "aria-label": l.label, "aria-current": l.match.test(path) ? "page" : null
  }, h("span", { class: "tab-ico" }, icon(l.ico, l.primary ? 26 : 24), l.badge ? badge() : null), l.primary ? null : h("span", { class: "tab-label" }, l.label))));
}

// ---------- Routes ----------
const pub = { public: true };
route("/", () => session.user ? (navigate("/feed", { replace: true }), null) : landingView(), pub);
route("/login", () => session.user ? (navigate("/feed", { replace: true }), null) : loginView(), pub);
route("/signup", () => session.user ? (navigate("/feed", { replace: true }), null) : signupView(), pub);
route("/forgot", forgotView, pub);
route("/reset", resetView, pub);
route("/feed", feedView);
route("/new", composerView);
route("/post/:id", postView);
route("/u/:username", profileView);
route("/groups", groupsView);
route("/g/:slug", groupView);
route("/c/:id", challengeView);
route("/notifications", () => notificationsView({ onRead: () => setUnread(0) }));
route("/settings", settingsView);
route("/admin", adminView);

function render(r, params, query, path) {
  if (session.recovering && path !== "/reset") { navigate("/reset", { replace: true }); return; }
  if (!r) { navigate(session.user ? "/feed" : "/", { replace: true }); return; }
  if (!r.opts.public && !session.user) { navigate("/login", { replace: true }); return; }
  drawNav(path);
  const el = r.handler(params, query);
  if (!el) return;
  view.replaceChildren(el);
  window.scrollTo(0, 0);
  const h1 = view.querySelector("h1");
  if (h1) { h1.setAttribute("tabindex", "-1"); h1.focus({ preventScroll: true }); }
}

// ---------- Offline banner ----------
const offline = document.getElementById("offline");
const updateOnline = () => { offline.hidden = navigator.onLine; };
window.addEventListener("online", updateOnline);
window.addEventListener("offline", updateOnline);
updateOnline();

// ---------- Boot ----------
async function boot() {
  if (!isConfigured()) {
    // No database yet: only the landing page works
    view.replaceChildren(landingView());
    return;
  }
  try {
    await initClient();
    await initAuth();
  } catch (e) {
    console.error(e);
    view.replaceChildren(h("div", { class: "page" }, h("div", { class: "card notice" },
      h("h3", null, "Can't load " + APP_NAME), h("p", null, "Check your internet connection and reload the page."))));
    return;
  }
  let lastUser = session.user && session.user.id;
  onAuthChange(() => {
    const id = session.user && session.user.id;
    if (id !== lastUser) {
      lastUser = id;
      startNotifications();
      if (!id) toast("You're logged out");
      resolve();                       // logged in/out: re-route
    } else if (session.recovering) {
      resolve();                       // password-reset link opened
    } else {
      drawNav(currentPath());          // e.g. profile name changed; keep the page (and any typing) as is
    }
  });
  startNotifications();
  startRouter(render);
}
boot();

// ---------- PWA: offline app shell ----------
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
}
