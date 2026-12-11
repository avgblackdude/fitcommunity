import { h, icon, empty, avatar, displayName, modal, todayISO, debounce, errMsg } from "../ui.js";
import { onLeave, currentQuery, resolve, navigate } from "../router.js";
import { sb } from "../supabase.js";
import { session } from "../auth.js";
import * as api from "../api.js";
import { postList } from "../components.js";
import { CATEGORIES, catColor, entryCategory } from "../exercises.js";

export function feedView() {
  const scope = currentQuery().get("tab") === "following" ? "following" : "all";
  const tabs = h("div", { class: "seg", role: "tablist" },
    h("a", { href: "#/feed", class: "seg-btn" + (scope === "all" ? " on" : ""), role: "tab", "aria-selected": String(scope === "all") }, "Everyone"),
    h("a", { href: "#/feed?tab=following", class: "seg-btn" + (scope === "following" ? " on" : ""), role: "tab", "aria-selected": String(scope === "following") }, "Bookmarked"));

  const list = postList(before => api.feed({ scope, before }), {
    emptyEl: scope === "following"
      ? empty("No bookmarked people yet", "Bookmark people from their profile to see their sessions here.", h("a", { class: "btn ghost", href: "#/feed" }, "Browse everyone"))
      : empty("No sessions shared yet", "Log a workout on your Personal tab and share it here.", h("a", { class: "btn primary", href: "#/train?add=1" }, "Log a workout"))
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
    peopleSearch(),
    trainedTodayStrip(),
    h("div", { class: "page-head" }, h("h1", null, "Feed"), tabs),
    pill, list);
}

// ---------- Search for people ----------
// Type a name or @username; matching accounts show below the bar and link to their profiles.
function peopleSearch() {
  const input = h("input", {
    class: "input", type: "search", placeholder: "Search people", autocomplete: "off",
    "aria-label": "Search people by name or username", maxlength: 40, enterkeyhint: "search"
  });
  const clearBtn = h("button", { type: "button", class: "icon-btn people-clear", "aria-label": "Clear search", title: "Clear", hidden: true }, icon("close", 18));
  const results = h("div", { class: "people-results", role: "region", "aria-live": "polite", hidden: true });
  let seq = 0;

  const reset = () => { seq++; input.value = ""; clearBtn.hidden = true; results.hidden = true; results.replaceChildren(); };
  const run = async () => {
    const term = input.value.trim().replace(/^@/, "");
    clearBtn.hidden = !input.value;
    if (term.length < 2) {
      seq++;
      results.hidden = !term;
      results.replaceChildren(term ? h("p", { class: "muted small people-note" }, "Keep typing…") : "");
      return;
    }
    const mine = ++seq;
    results.hidden = false;
    results.replaceChildren(h("div", { class: "spinner", role: "status", "aria-label": "Searching" }));
    try {
      const people = await api.searchPeople(term);
      if (mine !== seq) return;              // a newer search has started
      results.replaceChildren(...(people.length
        ? people.map(p => h("a", { href: "#/u/" + p.username, class: "people-row" },
            avatar(p, 40),
            h("span", { class: "people-name" }, h("b", null, displayName(p)), h("small", { class: "muted" }, "@" + p.username))))
        : [h("p", { class: "muted small people-note" }, `No one found for “${term}”.`)]));
    } catch (e) {
      if (mine === seq) results.replaceChildren(h("p", { class: "error-text" }, errMsg(e)));
    }
  };
  input.addEventListener("input", debounce(run, 250));
  input.addEventListener("keydown", e => { if (e.key === "Escape") reset(); });
  clearBtn.addEventListener("click", () => { reset(); input.focus(); });

  return h("section", { class: "people-search", "aria-label": "Search people" },
    h("div", { class: "search-row" }, icon("search", 20), input, clearBtn),
    results);
}

// ---------- "Who trained today" ----------
const ALL_CATS = [...CATEGORIES, "Other"];
const catsOf = exercises => ALL_CATS.filter(c => exercises.some(ex => entryCategory(ex) === c));

// Ring made of the body-part colors trained (grey when nothing yet)
function ringStyle(cats) {
  if (!cats.length) return { background: "var(--border)" };
  const step = 360 / cats.length;
  return { background: `conic-gradient(${cats.map((c, i) => `${catColor(c)} ${i * step}deg ${(i + 1) * step}deg`).join(", ")})` };
}

function trainedTodayStrip() {
  const box = h("section", { class: "today-strip", "aria-label": "Who trained today" },
    h("div", { class: "today-head" }, h("h2", null, "Trained today"), h("span", { class: "muted small" })),
    h("div", { class: "today-row" }, Array.from({ length: 5 }, () => h("span", { class: "today-person skeleton" }, h("span", { class: "today-ring" }), h("span", { class: "today-name" }, " ")))));
  const row = box.querySelector(".today-row"), count = box.querySelector(".today-head span");
  const meId = session.user && session.user.id;

  (async () => {
    let people;
    try { people = await api.crewToday(todayISO()); }
    catch { box.remove(); return; }       // e.g. the database update hasn't been run yet
    const others = people.filter(p => p.user_id !== meId);
    const trained = others.filter(p => p.trained).length;
    count.textContent = others.length ? `${trained} of ${others.length} you bookmarked` : "";
    row.replaceChildren(...people.map(p => person(p, p.user_id === meId)));
    if (!others.length) row.append(h("span", { class: "today-hint" }, "Search people above and bookmark them to see who trained today."));
  })();
  return box;
}

function person(p, isMe) {
  const cats = catsOf(p.exercises || []);
  const first = isMe ? "You" : (displayName(p).split(/\s+/)[0] || p.username).slice(0, 12);
  const label = isMe
    ? (p.trained ? `You trained ${cats.join(", ")} today` : "You haven't logged a workout today")
    : (p.trained ? `${displayName(p)} trained ${cats.join(", ")} today` : `${displayName(p)} hasn't trained yet today`);
  return h("button", {
    type: "button", class: "today-person" + (p.trained ? " done" : " rest") + (isMe ? " me" : ""), "aria-label": label, title: label,
    onclick: () => {
      if (isMe && !p.trained) return navigate("/train?add=1");
      if (isMe) return navigate("/train");
      if (p.post_id) return navigate("/post/" + p.post_id);
      showDay(p, cats);
    }
  },
    h("span", { class: "today-ring", style: ringStyle(cats) },
      avatar(p, 52),
      isMe && !p.trained ? h("span", { class: "today-plus" }, icon("plus", 14)) : null),
    h("span", { class: "today-name" }, first));
}

function showDay(p, cats) {
  const name = displayName(p);
  const close = modal(p.trained ? `${name}'s day` : name, h("div", { class: "today-modal" },
    h("div", { class: "row" }, avatar(p, 48), h("div", null, h("b", null, name), h("div", { class: "muted small" }, "@" + p.username))),
    p.trained
      ? [h("p", null, "Trained ", h("b", null, cats.join(" · ")), " today."),
         h("div", { class: "today-ex" }, ALL_CATS.filter(c => cats.includes(c)).map(c => h("div", { class: "ex-group", style: { "--cat": catColor(c) } },
           h("span", { class: "cat-tag" }, c),
           h("span", { class: "muted" }, p.exercises.filter(ex => entryCategory(ex) === c).map(ex => ex.name).join(", ")))))]
      : h("p", { class: "muted" }, `${name} hasn't trained yet today. Maybe they need a nudge 💪`),
    h("a", { class: "btn ghost block", href: "#/u/" + p.username, onclick: () => close() }, "View profile")));
}
