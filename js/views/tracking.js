// Personal › Tracking: progression for bodyweight and every lift
// (heaviest set and total volume per day; max reps for bodyweight-only moves).
import { h, icon, spinner, toast, errMsg, confirmDialog, modal, fmtNum, todayISO, debounce } from "../ui.js";
import { onLeave } from "../router.js";
import * as api from "../api.js";
import { CATEGORIES } from "../exercises.js";
import { longDate, shortDate, plural, signed, toUnit, displayUnit, catTag, buildLifts } from "../personal.js";
import { lineChart, sparkline, rangeToggle, inRange, rangeKey, longDay as rowDate } from "../chart.js";

const METRICS = { top: "Heaviest set", volume: "Volume", reps: "Max reps" };

const TABS = [["weight", "Bodyweight"], ["lifts", "Lifts"]];
const tabKey = k => TABS.some(t => t[0] === k) ? k : null;

export function trackingView(params, query) {
  // Sub-tab: ?tab= in the link, else the last one used, else Bodyweight
  let tab = tabKey(query && query.get("tab")) || tabKey(localStorage.getItem("fc.trkTab")) || "weight";
  let unit = displayUnit();
  let workouts = [], weights = [], lifts = [];
  let bwRange = rangeKey(localStorage.getItem("fc.bwRange"), "1m");
  let liftRange = rangeKey(localStorage.getItem("fc.liftRange"), "all");
  let metric = "top";
  let selectedKey = null;
  let bwSel = null, liftSel = null;   // the date picked on each chart (kept across redraws)
  let filterText = "", filterCat = "All", showAllWeights = false;

  const bwBox = h("section", { class: "card trk" }, spinner());
  const liftBox = h("section", { class: "card trk" }, spinner());

  const widthOf = el => Math.max(260, (el.clientWidth || 632) - 32);
  const tile = (value, label) => h("div", { class: "trk-stat" }, h("b", null, value), h("span", null, label));

  // ---------------- Bodyweight ----------------
  function drawBodyweight() {
    const head = weights.length > 1 ? h("div", { class: "trk-head trk-head-end" },
      rangeToggle(bwRange, k => { bwRange = k; localStorage.setItem("fc.bwRange", k); drawBodyweight(); })) : null;
    if (!weights.length) {
      bwBox.replaceChildren(h("p", { class: "muted" }, "No weigh-ins yet. Log your bodyweight in the ",
        h("a", { href: "#/train" }, "Training"), " tab and your progress will show up here."));
      return;
    }
    const pts = weights.map(r => ({ d: r.measured_on, v: Math.round(toUnit(r.weight, r.unit, unit) * 10) / 10 }));
    const cur = pts[pts.length - 1];
    const shown = inRange(pts, bwRange);
    const stats = h("div", { class: "trk-stats" },
      tile(cur.d === todayISO() ? `${fmtNum(cur.v)} ${unit}` : "—", "Current"));   // today's weigh-in only
    // Average weight for the selected range: sum of its weigh-ins ÷ days weighed in (one weigh-in per day)
    // (with a single weigh-in there are no range buttons, so it's all time)
    const avgKey = pts.length > 1 ? bwRange : "all", avgPts = inRange(pts, avgKey);
    const average = tile(avgPts.length
      ? `${fmtNum(Math.round(avgPts.reduce((s, p) => s + p.v, 0) / avgPts.length * 10) / 10)} ${unit}` : "—", "Average");
    stats.append(average);
    const chart = shown.length > 1 ? lineChart(shown, { width: widthOf(bwBox), unit, label: "Bodyweight",
        selected: bwSel, onSelect: d => { bwSel = d; } })
      : h("p", { class: "muted center" }, pts.length < 2 ? "Log at least two weigh-ins to see your trend." : "No weigh-ins in this range. Try a longer one.");

    const desc = [...weights].reverse();
    const list = (showAllWeights ? desc : desc.slice(0, 5)).map((r, i) => {
      const prev = desc[desc.indexOf(r) + 1];
      const v = toUnit(r.weight, r.unit, unit), diff = prev ? v - toUnit(prev.weight, prev.unit, unit) : null;
      return h("div", { class: "trk-row" },
        h("span", null, rowDate(r.measured_on)),
        h("span", { class: "row" }, h("b", null, `${fmtNum(v)} ${unit}`),
          h("span", { class: "trk-diff", title: "Change from the previous weigh-in" }, diff == null ? "" : signed(diff)),
          h("button", { type: "button", class: "icon-btn small", "aria-label": `Delete weigh-in for ${longDate(r.measured_on)}`, onclick: async () => {
            if (!(await confirmDialog(`Delete your weigh-in for ${longDate(r.measured_on)}?`, { ok: "Delete", danger: true }))) return;
            try { await api.deleteBodyweight(r.id); weights = weights.filter(x => x.id !== r.id); drawBodyweight(); toast("Weigh-in deleted"); }
            catch (e) { toast(errMsg(e), "error"); }
          } }, icon("close", 16))));
    });
    bwBox.replaceChildren(...[head, stats, chart].filter(Boolean),
      h("h3", { class: "trk-sub" }, "Recent weigh-ins"),
      h("div", { class: "trk-list" }, list),
      desc.length > 5 ? h("button", { type: "button", class: "btn ghost small", onclick: () => { showAllWeights = !showAllWeights; drawBodyweight(); } },
        showAllWeights ? "Show fewer" : `Show all ${desc.length}`) : null);
  }

  // ---------------- Selected lift ----------------
  function drawLift() {
    if (!lifts.length) {
      liftBox.replaceChildren(h("p", { class: "muted" }, "No lifts logged yet. Add exercises with sets in the ",
        h("a", { href: "#/train" }, "Training"), " tab to track your progress."));
      return;
    }
    // Nothing picked (every visit starts this way): just the "Choose a lift" button
    const lift = lifts.find(l => l.key === selectedKey);
    const pickBtn = h("button", { type: "button", class: "btn ghost block trk-pick", onclick: openPicker },
      lift
        ? [h("span", { class: "trk-pick-main" }, h("b", null, lift.name), catTag(lift.category),
             h("span", { class: "muted small" }, plural(lift.days.length, "session"))),
           h("span", { class: "muted small" }, "Change")]
        : [icon("search", 18), "Choose a lift"]);
    if (!lift) { selectedKey = null; liftBox.replaceChildren(pickBtn); return; }
    const metrics = lift.bodyweightOnly ? ["reps"] : ["top", "volume"];
    if (!metrics.includes(metric)) metric = metrics[0];
    const u = metric === "reps" ? "reps" : unit;
    const all = lift.days.map(d => ({ d: d.d, v: d[metric] }));
    const shown = inRange(all, liftRange);
    const best = all.reduce((b, p) => p.v > b.v ? p : b, all[0]);
    const latest = all[all.length - 1];

    const metricSeg = metrics.length > 1 ? h("div", { class: "seg", role: "tablist", "aria-label": "Measure" }, metrics.map(m => h("button", {
      type: "button", class: "seg-btn" + (metric === m ? " on" : ""), role: "tab", "aria-selected": String(metric === m),
      onclick: () => { metric = m; drawLift(); }
    }, METRICS[m]))) : h("span", { class: "muted small" }, "Bodyweight exercise · tracking max reps");

    const stats = h("div", { class: "trk-stats" },
      tile(`${fmtNum(best.v)} ${u}`, `Best · ${shortDate(best.d)}`),
      tile(`${fmtNum(latest.v)} ${u}`, `Latest · ${shortDate(latest.d)}`),
      shown.length > 1 ? tile(`${signed(shown[shown.length - 1].v - shown[0].v)} ${u}`, "Change in range") : tile(plural(all.length, "session"), "Logged"));

    const chart = shown.length > 1 ? lineChart(shown, { width: widthOf(liftBox), unit: u, label: `${lift.name} ${METRICS[metric].toLowerCase()}`,
        name: METRICS[metric], selected: liftSel, onSelect: d => { liftSel = d; } })
      : h("p", { class: "muted center" }, all.length < 2 ? "Log this lift again to see your progress." : "Only one session in this range. Try a longer one.");

    liftBox.replaceChildren(pickBtn,
      h("div", { class: "trk-controls" }, metricSeg, rangeToggle(liftRange, k => { liftRange = k; localStorage.setItem("fc.liftRange", k); drawLift(); })),
      stats, chart);
  }

  // ---------------- Lift picker popup (search + body-part chips) ----------------
  function openPicker() {
    const cats = ["All", ...CATEGORIES.filter(c => lifts.some(l => l.category === c)), ...(lifts.some(l => l.category === "Other") ? ["Other"] : [])];
    const chips = h("div", { class: "picker-chips", role: "tablist" });
    const list = h("div", { class: "trk-list trk-pick-list" });
    const search = h("input", { class: "input", type: "search", placeholder: "Search your lifts", "aria-label": "Search your lifts", value: filterText,
      oninput: debounce(e => { filterText = e.target.value; drawItems(); }, 150) });
    function drawChips() {
      chips.replaceChildren(...cats.map(c => h("button", {
        type: "button", class: "picker-chip" + (filterCat === c ? " on" : ""), role: "tab", "aria-selected": String(filterCat === c),
        onclick: () => { filterCat = c; drawChips(); drawItems(); }
      }, c)));
    }
    function drawItems() {   // only the list re-renders, so the search box keeps focus
      const t = filterText.trim().toLowerCase();
      const items = lifts.filter(l => (filterCat === "All" || l.category === filterCat) && (!t || l.key.includes(t)));
      list.replaceChildren(...(items.length ? items.map(l => {
        const m = l.bodyweightOnly ? "reps" : "top", u = l.bodyweightOnly ? "reps" : unit;
        const pts = l.days.map(d => ({ d: d.d, v: d[m] }));
        const best = Math.max(...pts.map(p => p.v)), latest = pts[pts.length - 1].v;
        return h("button", { type: "button", class: "trk-lift" + (l.key === selectedKey ? " on" : ""), onclick: () => {
          if (l.key !== selectedKey) liftSel = null;   // new lift: no point picked on its chart yet
          selectedKey = l.key; close(); drawLift();
        } },
          h("span", { class: "trk-lift-main" }, h("b", null, l.name),
            h("span", { class: "muted small" }, `${plural(l.days.length, "session")} · last ${shortDate(l.last)}`)),
          sparkline(pts),
          h("span", { class: "trk-lift-nums" }, h("b", null, `${fmtNum(latest)} ${u}`), h("span", { class: "muted small" }, `best ${fmtNum(best)}`)));
      }) : [h("p", { class: "muted center" }, "No lifts match.")]));
    }
    drawChips(); drawItems();
    const close = modal("Choose a lift", [search, chips, list]);
    setTimeout(() => search.focus(), 0);
  }

  function drawAll() { lifts = buildLifts(workouts, unit); drawBodyweight(); drawLift(); }

  const unitSel = h("select", { class: "input unit-sel", "aria-label": "Weight unit", onchange: e => {
    unit = e.target.value; localStorage.setItem("fc.unit", unit); drawAll();
  } }, h("option", { value: "lb", selected: unit === "lb" }, "lb"), h("option", { value: "kg", selected: unit === "kg" }, "kg"));

  // ---------------- Sub-tabs: Bodyweight · Lifts ----------------
  let loaded = false;
  const tabBar = h("div", { class: "seg trk-tabs", role: "tablist", "aria-label": "Tracking" });
  function drawTab() {     // charts size to their box, so redraw the tab when it's shown
    if (tab === "weight") drawBodyweight(); else drawLift();
  }
  function showTab() {
    tabBar.replaceChildren(...TABS.map(([key, label]) => h("button", {
      type: "button", class: "seg-btn" + (tab === key ? " on" : ""), role: "tab", "aria-selected": String(tab === key),
      onclick: () => {
        if (tab === key) return;
        tab = key; localStorage.setItem("fc.trkTab", key);
        history.replaceState(null, "", "#/tracking?tab=" + key);   // no re-render, no reload
        showTab(); if (loaded) drawTab();
      }
    }, label)));
    bwBox.hidden = tab !== "weight";
    liftBox.hidden = tab !== "lifts";
  }
  showTab();

  const page = h("div", { class: "page" },
    h("div", { class: "page-head" }, h("h1", null, "Tracking"), unitSel),
    tabBar, bwBox, liftBox);

  const onResize = debounce(() => { if (loaded) drawTab(); }, 250);
  window.addEventListener("resize", onResize);
  onLeave(() => window.removeEventListener("resize", onResize));

  (async () => {
    const [w, b] = await Promise.allSettled([api.workoutsInRange("2000-01-01", todayISO()), api.bodyweights()]);
    if (w.status === "fulfilled") workouts = w.value;
    if (b.status === "fulfilled") weights = b.value;
    loaded = true;
    drawAll(); showTab();
    if (w.status === "rejected") liftBox.replaceChildren(h("p", { class: "error-text" }, errMsg(w.reason)));
    if (b.status === "rejected") bwBox.replaceChildren(h("p", { class: "error-text" }, errMsg(b.reason)));
  })();
  return page;
}
