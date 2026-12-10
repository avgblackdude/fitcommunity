// Explore: workouts other people have shared.
// Optionally pick body parts; a workout shows up when it trained ALL of them.
// Sort: Top (default: active accounts first, see below), Newest, or Most liked.
// Choices live in the URL (#/explore?parts=Chest,Back&sort=likes) so Back returns to the same results.
import { h, empty, errMsg } from "../ui.js";
import { currentQuery, navigate } from "../router.js";
import * as api from "../api.js";
import { postCard } from "../components.js";
import { CATEGORIES, entryCategory } from "../exercises.js";

const SHOW = 20;                      // cards per "Show more"
const likesOf = p => Object.values(p.reaction_counts || {}).reduce((a, b) => a + (+b || 0), 0);
const partsOf = p => new Set(((p.workout && p.workout.exercises) || []).filter(ex => ex && ex.name).map(entryCategory));

// Top: the poster's engagement points (last 30 days: photo +2, workout +2,
// like received +10, comment received +4; never shown) boost the workout, and
// the boost halves every week of the workout's age so old posts don't stay on top.
const HALF_LIFE_DAYS = 7;
const topRank = (p, scores) => {
  const ageDays = Math.max(0, (Date.now() - new Date(p.created_at).getTime()) / 86_400_000);
  return ((scores.get(p.author_id) || 0) + 5) * Math.pow(0.5, ageDays / HALF_LIFE_DAYS);
};

// Recent shared workouts by other people (+ their posters' scores), loaded once a minute
// and filtered here (body parts come from each exercise's name, worked out in the browser)
let pool = null, scores = new Map(), poolAt = 0;
async function loadPool() {
  if (pool && Date.now() - poolAt < 60_000) return pool;
  pool = await api.exploreWorkouts(); poolAt = Date.now();
  // Without migration 016 there are no scores yet: Top then behaves like Newest
  scores = await api.engagementScores(pool.map(p => p.author_id)).catch(() => new Map());
  return pool;
}

export function exploreView() {
  const q = currentQuery();
  const parts = (q.get("parts") || "").split(",").filter(c => CATEGORIES.includes(c));
  const sort = ["new", "likes"].includes(q.get("sort")) ? q.get("sort") : "top";
  const go = (nextParts, nextSort) => {
    const qs = new URLSearchParams();
    if (nextParts.length) qs.set("parts", nextParts.join(","));
    if (nextSort !== "top") qs.set("sort", nextSort);
    navigate("/explore" + (qs.toString() ? "?" + qs : ""), { replace: true });
  };

  const chips = h("div", { class: "picker-chips explore-parts", role: "group", "aria-label": "Body parts" },
    CATEGORIES.map(c => {
      const on = parts.includes(c);
      return h("button", { type: "button", class: "picker-chip" + (on ? " on" : ""), "aria-pressed": String(on),
        onclick: () => go(on ? parts.filter(x => x !== c) : [...parts, c], sort) }, c);
    }),
    parts.length ? h("button", { type: "button", class: "btn ghost small explore-clear", onclick: () => go([], sort) }, "Clear") : null);

  const sortSeg = h("div", { class: "seg", role: "tablist", "aria-label": "Sort" },
    [["top", "Top"], ["new", "Newest"], ["likes", "Most liked"]].map(([k, label]) => h("button", {
      type: "button", class: "seg-btn" + (sort === k ? " on" : ""), role: "tab", "aria-selected": String(sort === k),
      onclick: () => sort !== k && go(parts, k)
    }, label)));

  const results = h("div", { class: "explore-results" });
  const page = h("div", { class: "page" },
    h("div", { class: "page-head" }, h("h1", null, "Explore"), sortSeg),
    h("p", { class: "muted" }, "Workouts others have shared. Pick body parts to see only workouts that trained all of them."),
    chips, results);

  results.append(h("div", { class: "spinner", role: "status", "aria-label": "Loading" }));
  loadPool().then(rows => {
    let matches = rows.filter(p => { const got = partsOf(p); return parts.every(c => got.has(c)); });
    const newer = (a, b) => (b.created_at > a.created_at ? 1 : -1);
    if (sort === "likes") matches.sort((a, b) => likesOf(b) - likesOf(a) || newer(a, b));
    else if (sort === "top") {
      const rank = new Map(matches.map(p => [p, topRank(p, scores)]));
      matches.sort((a, b) => rank.get(b) - rank.get(a) || newer(a, b));
    } else matches.sort(newer);
    if (!matches.length) {
      results.replaceChildren(empty(parts.length ? "No matching workouts yet" : "No workouts shared yet",
        !parts.length ? "When people share workouts, they show up here."
          : parts.length > 1 ? "Nobody has shared a workout that trained all of these. Try fewer body parts." : "Nobody has shared a workout for this body part yet."));
      return;
    }
    const list = h("div", { class: "post-list" });
    const count = h("p", { class: "muted small explore-count" },
      `${matches.length} workout${matches.length === 1 ? "" : "s"}` + (parts.length ? ` trained ${parts.join(" + ")}` : ""));
    const more = h("button", { class: "btn ghost block load-more" }, "Show more");
    let shown = 0;
    const showMore = () => {
      matches.slice(shown, shown + SHOW).forEach(p => list.append(postCard(p)));
      shown = Math.min(matches.length, shown + SHOW);
      more.hidden = shown >= matches.length;
    };
    more.addEventListener("click", showMore);
    results.replaceChildren(count, list, more);
    showMore();
  }).catch(e => results.replaceChildren(h("p", { class: "error-text" }, errMsg(e))));
  return page;
}
