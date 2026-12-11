// App entry point: builds the shell (nav bars), wires up routes, starts live notification badge.
import { h, appendKids, icon, avatar, clear, toast } from "./ui.js";
import { route, startRouter, navigate, resolve, currentPath } from "./router.js";
import { APP_NAME, isConfigured } from "./config.js";
import { initClient, sb } from "./supabase.js";
import { initAuth, session, onAuthChange } from "./auth.js";
import { applyTheme } from "./theme.js";
import { wordmark } from "./wordmark.js";
import * as api from "./api.js";
import { loadMyExercises } from "./exercises.js";

import { landingView } from "./views/landing.js";
import { loginView, signupView, forgotView, resetView } from "./views/auth.js";
import { feedView } from "./views/feed.js";
import { postView } from "./views/post.js";
import { composerView } from "./views/composer.js";
import { profileView } from "./views/profile.js";
import { groupsView, groupView, challengeView } from "./views/groups.js";
import { exploreView } from "./views/explore.js";
import { notificationsView } from "./views/notifications.js";
import { settingsView } from "./views/settings.js";
import { adminView } from "./views/admin.js";
import { trainView } from "./views/train.js";
import { calendarView } from "./views/calendar.js";
import { trackingView } from "./views/tracking.js";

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
// The signed-in person's own exercises, for the exercise pickers
// (the first time, exercises typed into past workouts are added to that list too)
const loadMine = () => loadMyExercises(session.user && session.user.id, api.myExercises,
  { logged: api.loggedExercises, addMany: api.addMyExercises });

// Private profiles only have the Personal tab (migration 018)
const isPrivate = () => !!(session.profile && session.profile.is_private);

async function startNotifications() {
  if (notifChannel) { sb.removeChannel(notifChannel); notifChannel = null; }
  if (!session.user || isPrivate()) { setUnread(0); return; }
  try { setUnread(await api.unreadCount()); } catch { /* ignore */ }
  notifChannel = sb.channel("notif-" + session.user.id)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `recipient_id=eq.${session.user.id}` },
      () => setUnread(unread + 1))
    .subscribe();
}

// ---------- Navigation: two main tabs (Personal / Social) ----------
// Which main tab a page belongs to; null = neither (settings, moderation)
function section(path) {
  if (/^\/(train|calendar|tracking|weight)/.test(path)) return "personal";
  if (/^\/(settings|admin)/.test(path)) return null;
  return "social";
}

const badge = () => h("span", { class: "notif-badge", hidden: !unread }, unread > 99 ? "99+" : unread);

// Sub-tabs of each main tab. They live in the sidebar (computer) and the bottom bar (phone).
function subLinks(path) {
  const cur = section(path);
  if (cur === "personal") return [
    { href: "#/train", ico: "dumbbell", label: "Training", on: /^\/train/.test(path) },
    { href: "#/calendar", ico: "calendar", label: "Calendar", on: /^\/calendar/.test(path) },
    { href: "#/tracking", ico: "trend", label: "Tracking", on: /^\/(tracking|weight)/.test(path) }
  ];
  // (no Profile tab: your profile is reached from Settings or by tapping your name)
  if (cur === "social") return [
    { href: "#/feed", ico: "home", label: "Feed", on: /^\/(feed|post\/|new$)/.test(path) },
    { href: "#/explore", ico: "compass", label: "Explore", on: /^\/explore/.test(path) },
    { href: "#/groups", ico: "groups", label: "Groups", on: /^\/(groups|g\/|c\/)/.test(path) },
    { href: "#/notifications", ico: "bell", label: "Alerts", on: /^\/notifications/.test(path), badge: true }
  ];
  return [];
}

// Main tabs (Personal · Social) shown along the top of every page
function mainSwitch(path) {
  const cur = section(path);
  const items = [
    { href: "#/train", label: "Personal", on: cur === "personal" },
    isPrivate() ? null : { href: "#/feed", label: "Social", on: cur === "social", badge: true }
  ].filter(Boolean);
  return h("nav", { class: "subnav mainnav", "aria-label": "Main" }, items.map(it => h("a", {
    href: it.href, class: "subnav-link" + (it.on ? " on" : ""), "aria-current": it.on ? "page" : null
  }, it.label, it.badge ? badge() : null)));
}

function drawNav(path) {
  const loggedIn = !!session.user;
  document.body.classList.toggle("logged-in", loggedIn);
  clear(sidenav); clear(tabbar); clear(topbar);
  if (!loggedIn) return;
  const cur = section(path);
  const subs = subLinks(path);
  const isAdmin = session.profile && session.profile.is_admin;
  const cornerIcons = () => [
    isAdmin ? h("a", { href: "#/admin", class: "icon-btn" + (/^\/admin/.test(path) ? " on" : ""), "aria-label": "Moderation", title: "Moderation" }, icon("shield")) : null,
    h("a", { href: "#/settings", class: "icon-btn" + (/^\/settings/.test(path) ? " on" : ""), "aria-label": "Settings", title: "Settings" }, icon("settings"))];
  const brand = size => h("a", { href: "#/train", class: "brand", "aria-label": APP_NAME + " home" }, wordmark({ height: size }));

  // Desktop sidebar: the current tab's sections
  sidenav.setAttribute("aria-label", cur === "social" ? "Social" : "Personal");
  appendKids(sidenav, [
    h("div", { class: "side-head" }, brand(46), h("div", { class: "row side-icons" }, cornerIcons())),
    ...subs.map(l => h("a", { href: l.href, class: "side-link" + (l.on ? " on" : ""), "aria-current": l.on ? "page" : null },
      icon(l.ico), h("span", null, l.label), l.badge ? badge() : null)),
    cur === "social" ? h("a", { href: "#/new", class: "btn primary block side-post" }, icon("plus", 18), "New post") : null,
    session.profile && !isPrivate() ? h("a", { href: "#/u/" + session.profile.username, class: "side-me" }, avatar(session.profile, 36),
      h("span", null, h("b", null, session.profile.display_name || session.profile.username), h("small", { class: "muted" }, "@" + session.profile.username))) : null]);

  // Phone top bar
  topbar.append(brand(38),h("div", { class: "row" }, cornerIcons()));

  // Phone bottom bar: the current tab's sections (+ floating New post on Social)
  tabbar.hidden = !subs.length;
  tabbar.setAttribute("aria-label", cur === "social" ? "Social" : "Personal");
  tabbar.append(...subs.map(l => h("a", { href: l.href, class: "tab" + (l.on ? " on" : ""), "aria-current": l.on ? "page" : null },
    h("span", { class: "tab-ico" }, icon(l.ico, 24), l.badge ? badge() : null), h("span", { class: "tab-label" }, l.label))));
  if (cur === "social" && path !== "/new") tabbar.append(h("a", { href: "#/new", class: "fab", "aria-label": "New post", title: "New post" }, icon("plus", 28)));
}
// ---------- Routes ----------
const pub = { public: true };
route("/", () => session.user ? (navigate("/train", { replace: true }), null) : landingView(), pub);
route("/login", () => session.user ? (navigate("/train", { replace: true }), null) : loginView(), pub);
route("/signup", () => session.user ? (navigate("/train", { replace: true }), null) : signupView(), pub);
route("/forgot", forgotView, pub);
route("/reset", resetView, pub);
route("/feed", feedView);
route("/new", composerView);
route("/train", trainView);
route("/train/new", () => (navigate("/train", { replace: true }), null));   // old links
route("/calendar", calendarView);
route("/tracking", trackingView);
route("/weight", () => (navigate("/tracking?tab=weight", { replace: true }), null));   // old link
route("/post/:id", postView);
route("/u/:username", profileView);
route("/explore", exploreView);
route("/groups", groupsView);
route("/g/:slug", groupView);
route("/c/:id", challengeView);
route("/notifications", () => notificationsView({ onRead: () => setUnread(0) }));
route("/settings", settingsView);
route("/admin", adminView);

function render(r, params, query, path) {
  if (session.recovering && path !== "/reset") { navigate("/reset", { replace: true }); return; }
  if (!r) { navigate(session.user ? "/train" : "/", { replace: true }); return; }
  if (!r.opts.public && !session.user) { navigate("/login", { replace: true }); return; }
  if (session.user && isPrivate() && section(path) === "social") { navigate("/train", { replace: true }); return; }
  drawNav(path);
  const el = r.handler(params, query);
  if (!el) return;
  if (session.user) view.replaceChildren(mainSwitch(path), el);
  else view.replaceChildren(el);              // landing / login: no Personal · Social row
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
  let lastUser = session.user && session.user.id, lastPrivate = isPrivate();
  onAuthChange(() => {
    const id = session.user && session.user.id;
    if (id !== lastUser) {
      lastUser = id; lastPrivate = isPrivate();
      startNotifications();
      loadMine();
      if (!id) toast("You're logged out");
      resolve();                       // logged in/out: re-route
    } else if (session.recovering) {
      resolve();                       // password-reset link opened
    } else if (isPrivate() !== lastPrivate) {
      lastPrivate = isPrivate();       // went private / public: Social tab and alerts change
      startNotifications();
      resolve();
    } else {
      drawNav(currentPath());          // e.g. profile name changed; keep the page (and any typing) as is
    }
  });
  startNotifications();
  loadMine();
  startRouter(render);
}
boot();

// ---------- PWA: offline app shell ----------
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  const hadWorker = !!navigator.serviceWorker.controller;
  let shownAt = Date.now(), reloadWhenHidden = false;
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").then(reg => {
    // Phones keep the installed app open in the background: check for a new version on return
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) { if (reloadWhenHidden) location.reload(); return; }
      shownAt = Date.now();
      reg.update().catch(() => {});
    });
  }).catch(() => {}));
  // A new version took over: reload to show it. Right away if the app was just opened,
  // otherwise next time it goes to the background, so nothing being typed is lost.
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadWorker) return;                       // first install, page is already current
    if (Date.now() - shownAt < 10000) location.reload();
    else reloadWhenHidden = true;
  });
}
