import { h, icon, avatar, displayName, spinner, empty, toast, errMsg, modal, debounce, slugify, confirmDialog, fmtDate, fmtNum, todayISO } from "../ui.js";
import { navigate, currentQuery } from "../router.js";
import { session } from "../auth.js";
import * as api from "../api.js";
import { postList } from "../components.js";
import { allExercises } from "../exercises.js";

// ---- Challenge kinds ----
// posts = the original per-person challenge; the rest are team goals from the training log
const isTeam = c => c.metric && c.metric !== "posts";
function goalText(c) {
  const n = fmtNum(c.goal);
  if (c.metric === "sessions") return `${n} sessions as a team`;
  if (c.metric === "volume") return `${n} ${c.unit} lifted as a team`;
  if (c.metric === "lift") return c.lift_measure === "reps" ? `${n} ${c.exercise} reps as a team` : `${n} ${c.unit} of ${c.exercise} as a team`;
  return `${n} workouts`;
}
const amountUnit = c => c.metric === "sessions" ? "sessions" : c.metric === "lift" && c.lift_measure === "reps" ? "reps" : c.unit;

// ---------------- Groups list ----------------
export function groupsView() {
  const list = h("div", { class: "group-grid" }, spinner());
  const search = h("input", { class: "input", type: "search", placeholder: "Search groups", "aria-label": "Search groups" });
  async function load() {
    try {
      const rows = await api.groups(search.value);
      list.replaceChildren(...(rows.length ? rows.map(groupCard) :
        [empty(search.value ? "No groups match" : "No groups yet", "Start one for your gym, sport or goal.")]));
    } catch (e) { list.replaceChildren(h("p", { class: "error-text" }, errMsg(e))); }
  }
  search.addEventListener("input", debounce(load, 300));
  load();
  return h("div", { class: "page" },
    h("div", { class: "page-head" }, h("h1", null, "Groups"),
      h("button", { class: "btn primary small", onclick: createGroupDialog }, icon("plus", 18), "New group")),
    h("div", { class: "search-row" }, icon("search", 20), search),
    list);
}

function groupCard(g) {
  const btn = joinButton(g);
  return h("div", { class: "card group-card" },
    h("a", { href: "#/g/" + g.slug, class: "group-link" },
      h("div", { class: "group-ico" }, icon("groups", 24)),
      h("div", null, h("h3", null, g.name), h("p", { class: "muted small" }, `${g.member_count} member${g.member_count === 1 ? "" : "s"}`))),
    g.description ? h("p", { class: "muted clamp2" }, g.description) : null,
    btn);
}

function joinButton(g, after) {
  const btn = h("button", { class: "btn small " + (g.is_member ? "ghost" : "primary") }, g.is_member ? "Joined ✓" : "Join");
  btn.addEventListener("click", async e => {
    e.preventDefault();
    btn.disabled = true;
    try {
      if (g.is_member) {
        if (g.created_by === session.user.id && !(await confirmDialog("You created this group. Leave it anyway? It stays open for members.", { ok: "Leave" }))) { btn.disabled = false; return; }
        await api.leaveGroup(g.id); g.is_member = false; g.member_count--;
      } else { await api.joinGroup(g.id); g.is_member = true; g.member_count++; toast(`Welcome to ${g.name}!`); }
      btn.textContent = g.is_member ? "Joined ✓" : "Join";
      btn.className = "btn small " + (g.is_member ? "ghost" : "primary");
      after && after();
    } catch (err) { toast(errMsg(err), "error"); }
    btn.disabled = false;
  });
  return btn;
}

function createGroupDialog() {
  const name = h("input", { class: "input", required: true, minlength: 3, maxlength: 60, placeholder: "e.g. Early Morning Lifters" });
  const slug = h("input", { class: "input", required: true, pattern: "[a-z0-9-]{3,40}", maxlength: 40 });
  const desc = h("textarea", { class: "input", rows: 3, maxlength: 500, placeholder: "What's this group about?" });
  let slugTouched = false;
  name.addEventListener("input", () => { if (!slugTouched) slug.value = slugify(name.value); });
  slug.addEventListener("input", () => { slugTouched = true; });
  const btn = h("button", { class: "btn primary block", type: "submit" }, "Create group");
  const close = modal("New group", h("form", {
    onsubmit: async e => {
      e.preventDefault();
      btn.disabled = true;
      try {
        const g = await api.createGroup({ name: name.value.trim(), slug: slugify(slug.value), description: desc.value.trim() });
        close(); toast("Group created!"); navigate("/g/" + g.slug);
      } catch (err) { toast(/duplicate/i.test(err.message) ? "That web address is taken, try another." : errMsg(err), "error"); btn.disabled = false; }
    }
  },
    h("label", { class: "field" }, h("span", null, "Name"), name),
    h("label", { class: "field" }, h("span", null, "Web address"), h("div", { class: "prefix-input" }, h("span", null, "#/g/"), slug)),
    h("label", { class: "field" }, h("span", null, "Description"), desc),
    btn));
}

// ---------------- Single group ----------------
export function groupView({ slug }) {
  const page = h("div", { class: "page" }, spinner());
  const tab = currentQuery().get("tab") || "posts";
  (async () => {
    let g;
    try { g = await api.groupBySlug(slug); } catch (e) { page.replaceChildren(h("p", { class: "error-text" }, errMsg(e))); return; }
    if (!g) { page.replaceChildren(empty("Group not found")); return; }
    const isOwner = g.created_by === session.user.id;
    const isAdmin = session.profile && session.profile.is_admin;
    const memberCount = h("span", null, `${g.member_count} member${g.member_count === 1 ? "" : "s"}`);
    const tabLink = (t, label) => h("a", { href: `#/g/${g.slug}?tab=${t}`, class: "seg-btn" + (tab === t ? " on" : "") }, label);

    const head = h("section", { class: "card group-head" },
      h("div", { class: "group-ico big" }, icon("groups", 34)),
      h("div", { class: "grow" },
        h("h1", null, g.name),
        h("p", { class: "muted small" }, memberCount),
        g.description ? h("p", null, g.description) : null,
        h("div", { class: "row wrap" },
          joinButton(g, () => { memberCount.textContent = `${g.member_count} member${g.member_count === 1 ? "" : "s"}`; resolveTab(); }),
          (isOwner || isAdmin) ? h("button", { class: "btn small danger ghost", onclick: async () => {
            if (!(await confirmDialog(`Delete "${g.name}" with all its posts and challenges?`, { ok: "Delete group", danger: true }))) return;
            try { await api.deleteGroup(g.id); toast("Group deleted"); navigate("/groups"); } catch (e) { toast(errMsg(e), "error"); }
          } }, "Delete group") : null)));

    const content = h("div");
    function resolveTab() {
      if (tab === "members") {
        content.replaceChildren(spinner());
        api.groupMembers(g.id).then(rows => content.replaceChildren(h("div", { class: "card list" }, rows.map(m => m.profiles && h("a", { href: "#/u/" + m.profiles.username, class: "list-row" },
          avatar(m.profiles, 38), h("div", { class: "grow" }, h("b", null, displayName(m.profiles)), h("div", { class: "muted small" }, "@" + m.profiles.username)),
          m.role === "owner" ? h("span", { class: "badge" }, "Owner") : null)))))
          .catch(e => content.replaceChildren(h("p", { class: "error-text" }, errMsg(e))));
      } else if (tab === "challenges") {
        content.replaceChildren(spinner());
        api.challenges({ groupId: g.id }).then(rows => content.replaceChildren(
          g.is_member ? h("button", { class: "btn primary", onclick: () => createChallengeDialog(g) }, icon("flag", 18), "New challenge")
                      : h("p", { class: "muted" }, "Join the group to create challenges."),
          rows.length ? h("div", { class: "challenge-list" }, rows.map(challengeCard)) : empty("No challenges yet", "Start one, like “12 workouts in 30 days”.")))
          .catch(e => content.replaceChildren(h("p", { class: "error-text" }, errMsg(e))));
      } else {
        content.replaceChildren(
          g.is_member ? h("a", { href: `#/new?group=${g.id}`, class: "card compose-cta" },
            h("span", { class: "fake-input" }, `Post in ${g.name}…`), h("span", { class: "btn primary small" }, icon("plus", 18), "Post"))
            : h("p", { class: "muted" }, "Join the group to post here."),
          g.is_member ? h("a", { href: `#/new?group=${g.id}&kind=formcheck`, class: "btn ghost small form-check-cta" }, "🎥 Ask for a form check") : null,
          postList(before => api.feed({ groupId: g.id, before }), { emptyEl: empty("No posts in this group yet") }));
      }
    }
    page.replaceChildren(head,
      h("div", { class: "seg", role: "tablist" }, tabLink("posts", "Posts"), tabLink("challenges", "Challenges"), tabLink("members", "Members")),
      content);
    resolveTab();
  })();
  return page;
}

// ---------------- Challenges ----------------
function challengeStatus(c) {
  const today = todayISO();
  if (today < c.starts_on) return ["upcoming", "Starts " + fmtDate(c.starts_on)];
  if (today > c.ends_on) return ["ended", "Ended " + fmtDate(c.ends_on)];
  const left = Math.round((new Date(c.ends_on) - new Date(today)) / 86400000);
  return ["active", left === 0 ? "Last day!" : `${left} day${left === 1 ? "" : "s"} left`];
}

function challengeCard(c) {
  const [cls, label] = challengeStatus(c);
  return h("a", { href: "#/c/" + c.id, class: "card challenge-card" },
    h("div", { class: "row between" }, h("h3", null, c.title), h("span", { class: "status " + cls }, label)),
    h("p", { class: "muted small" }, `${isTeam(c) ? "Team · " : ""}${goalText(c)} · ${fmtDate(c.starts_on)} – ${fmtDate(c.ends_on)} · ${c.participant_count} joined`),
    c.is_participant ? h("span", { class: "badge" }, "You're in") : null);
}

function createChallengeDialog(g) {
  const today = todayISO();
  const plus = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
  const title = h("input", { class: "input", required: true, minlength: 3, maxlength: 80, placeholder: "e.g. December Grind" });
  const desc = h("textarea", { class: "input", rows: 3, maxlength: 1000, placeholder: "Rules, motivation, anything people should know" });
  const goal = h("input", { class: "input", type: "number", min: 1, max: 365, value: 12, required: true });
  const unitPref = localStorage.getItem("fc.unit") || "lb";
  const metric = h("select", { class: "input", onchange: () => drawKind() },
    h("option", { value: "sessions" }, "Team: training sessions"),
    h("option", { value: "volume" }, "Team: total volume lifted"),
    h("option", { value: "lift" }, "Team: one lift"),
    h("option", { value: "posts" }, "Each person: workout posts"));
  const exercise = h("input", { class: "input", list: "challenge-ex", maxlength: 60, placeholder: "e.g. Push-Up" });
  const exList = h("datalist", { id: "challenge-ex" }, allExercises().filter(e => e.category !== "Cardio").map(e => h("option", { value: e.name })));
  const measure = h("select", { class: "input", onchange: () => drawKind() },
    h("option", { value: "reps" }, "Total reps"), h("option", { value: "volume" }, "Total volume (reps × weight)"));
  const unit = h("select", { class: "input" }, ["lb", "kg"].map(u => h("option", { value: u, selected: u === unitPref }, u)));
  const goalLabel = h("span");
  const exField = h("label", { class: "field" }, h("span", null, "Exercise"), exercise, exList);
  const measureField = h("label", { class: "field grow" }, h("span", null, "Count"), measure);
  const unitField = h("label", { class: "field" }, h("span", null, "Unit"), unit);
  const kindHint = h("p", { class: "hint" });
  const DEFAULTS = { sessions: 100, volume: 500000, lift: 10000, posts: 12 };
  let lastMetric = null;
  function drawKind() {
    const m = metric.value;
    exField.hidden = m !== "lift";
    measureField.hidden = m !== "lift";
    unitField.hidden = !(m === "volume" || (m === "lift" && measure.value === "volume"));
    goal.max = m === "posts" ? 365 : m === "sessions" ? 100000 : 1000000000;
    if (m !== lastMetric) { goal.value = DEFAULTS[m]; lastMetric = m; }
    goalLabel.textContent = m === "posts" ? "Goal (workouts per person)" : m === "sessions" ? "Team goal (sessions)"
      : m === "lift" && measure.value === "reps" ? "Team goal (reps)" : "Team goal (weight)";
    kindHint.textContent = m === "posts" ? "Each person tags workout posts with the challenge. Progress is shown per person."
      : "Everyone who joins adds to one shared total, counted automatically from their Training log.";
  }
  const start = h("input", { class: "input", type: "date", value: today, required: true });
  const end = h("input", { class: "input", type: "date", value: plus(29), required: true });
  const btn = h("button", { class: "btn primary block", type: "submit" }, "Create challenge");
  const close = modal("New challenge", h("form", {
    onsubmit: async e => {
      e.preventDefault();
      if (end.value < start.value) return toast("End date must be after the start date", "error");
      btn.disabled = true;
      try {
        const m = metric.value;
        const extra = m === "posts" ? {} : { metric: m };
        if (m === "lift") {
          if (!exercise.value.trim()) { btn.disabled = false; return toast("Which exercise?", "error"); }
          extra.exercise = exercise.value.trim().slice(0, 60); extra.lift_measure = measure.value;
        }
        if (m === "volume" || (m === "lift" && measure.value === "volume")) extra.unit = unit.value;
        const c = await api.createChallenge({ group_id: g.id, title: title.value.trim(), description: desc.value.trim(),
          goal: Number(goal.value), starts_on: start.value, ends_on: end.value, ...extra });
        await api.joinChallenge(c.id);
        close(); toast("Challenge created! You're in."); navigate("/c/" + c.id);
      } catch (err) { toast(/metric|column/.test(err.message || "") ? "Run migration 010_team_challenges.sql in Supabase first." : errMsg(err), "error"); btn.disabled = false; }
    }
  },
    h("label", { class: "field" }, h("span", null, "Title"), title),
    h("label", { class: "field" }, h("span", null, "Type"), metric), kindHint,
    exField, h("div", { class: "row" }, measureField, unitField),
    h("label", { class: "field" }, h("span", null, "Description"), desc),
    h("label", { class: "field" }, goalLabel, goal),
    h("div", { class: "row" },
      h("label", { class: "field grow" }, h("span", null, "Starts"), start),
      h("label", { class: "field grow" }, h("span", null, "Ends"), end)),
    btn));
  drawKind();
}

export function challengeView({ id }) {
  const page = h("div", { class: "page" }, spinner());
  (async () => {
    let c;
    try { c = await api.getChallenge(id); } catch (e) { page.replaceChildren(h("p", { class: "error-text" }, errMsg(e))); return; }
    if (!c) { page.replaceChildren(empty("Challenge not found")); return; }
    const [cls, label] = challengeStatus(c);
    const isOwner = c.created_by === session.user.id || (session.profile && session.profile.is_admin);

    const board = h("div", { class: "card list" }, spinner());
    const mine = h("div");
    const team = isTeam(c);
    async function loadBoard() {
      if (team) return loadTeam();
      try {
        const rows = await api.leaderboard(c.id);
        const me = rows.find(r => r.user_id === session.user.id);
        mine.replaceChildren(me ? progressBox(me.progress, c.goal) : h("span"));
        board.replaceChildren(...(rows.length ? rows.map((r, i) => h("a", { href: "#/u/" + r.username, class: "list-row" },
          h("span", { class: "rank" + (i < 3 ? " top" : "") }, i + 1),
          avatar(r, 36),
          h("div", { class: "grow" }, h("b", null, displayName(r)),
            h("div", { class: "bar" }, h("i", { style: { width: Math.min(100, (r.progress / c.goal) * 100) + "%" } }))),
          h("span", { class: "score" }, `${r.progress}/${c.goal}`), r.progress >= c.goal ? h("span", { "aria-label": "Completed" }, "🏅") : null))
          : [h("p", { class: "muted pad" }, "No one has joined yet.")]));
      } catch (e) { board.replaceChildren(h("p", { class: "error-text" }, errMsg(e))); }
    }
    // Team challenge: one shared bar + what each person added (listed by name, not ranked)
    async function loadTeam() {
      try {
        const rows = await api.teamProgress(c.id);
        const total = rows.reduce((t, r) => t + Number(r.amount || 0), 0);
        const u = amountUnit(c);
        mine.replaceChildren(teamBox(total, c.goal, u, rows.find(r => r.user_id === session.user.id)));
        board.replaceChildren(...(rows.length ? rows.map(r => h("a", { href: "#/u/" + r.username, class: "list-row" },
          avatar(r, 36),
          h("div", { class: "grow" }, h("b", null, displayName(r))),
          h("span", { class: "score" }, `+${fmtNum(Number(r.amount || 0))} ${u}`)))
          : [h("p", { class: "muted pad" }, "No one has joined yet.")]));
      } catch (e) { board.replaceChildren(h("p", { class: "error-text" }, errMsg(e))); }
    }

    let joined = c.is_participant;
    const joinBtn = h("button", { class: "btn " + (joined ? "ghost" : "primary"), onclick: async () => {
      joinBtn.disabled = true;
      try {
        if (joined) await api.leaveChallenge(c.id); else await api.joinChallenge(c.id);
        joined = !joined;
        joinBtn.textContent = joined ? "Leave challenge" : "Join challenge";
        joinBtn.className = "btn " + (joined ? "ghost" : "primary");
        logBtn.hidden = !joined || cls === "ended";
        loadBoard();
      } catch (e) { toast(errMsg(e), "error"); }
      joinBtn.disabled = false;
    } }, joined ? "Leave challenge" : "Join challenge");
    const logBtn = h("a", { class: "btn primary", href: team ? "#/train" : `#/new?challenge=${c.id}&kind=workout`, hidden: !joined || cls === "ended" }, icon("dumbbell", 18), team ? "Go train" : "Log a workout");

    page.replaceChildren(
      h("section", { class: "card challenge-head" },
        h("div", { class: "row between" }, h("span", { class: "status " + cls }, label),
          c.group_slug ? h("a", { href: "#/g/" + c.group_slug, class: "muted small" }, "in ", h("b", null, c.group_name)) : null),
        h("h1", null, c.title),
        h("p", { class: "muted" }, `${team ? "Team goal" : "Goal"}: ${goalText(c)} between ${fmtDate(c.starts_on)} and ${fmtDate(c.ends_on)}`),
        c.description ? h("p", { class: "pre" }, c.description) : null,
        mine,
        h("div", { class: "row wrap" }, logBtn, joinBtn,
          isOwner ? h("button", { class: "btn ghost danger", onclick: async () => {
            if (!(await confirmDialog("Delete this challenge?", { ok: "Delete", danger: true }))) return;
            try { await api.deleteChallenge(c.id); toast("Challenge deleted"); navigate(c.group_slug ? "/g/" + c.group_slug + "?tab=challenges" : "/groups"); }
            catch (e) { toast(errMsg(e), "error"); }
          } }, "Delete") : null),
        h("p", { class: "muted small" }, team ? "Everything everyone who joined logs in Training between these dates counts automatically."
          : "Workout posts tagged with this challenge count toward your progress.")),
      h("h2", { class: "section-title" }, team ? "Contributions" : "Leaderboard"), board,
      h("h2", { class: "section-title" }, "Challenge posts"),
      postList(before => api.feed({ challengeId: c.id, before }), { emptyEl: empty("No challenge workouts yet") }));
    loadBoard();
  })();
  return page;
}

function teamBox(total, goal, unit, me) {
  const pct = Math.min(100, Math.round((total / goal) * 100));
  return h("div", { class: "progress-box team-box" },
    h("div", { class: "row between" }, h("b", null, "Team progress"), h("span", null, `${fmtNum(Math.round(total))} / ${fmtNum(goal)} ${unit}`)),
    h("div", { class: "bar big" }, h("i", { style: { width: pct + "%" } })),
    h("p", { class: total >= goal ? "good" : "muted small" }, total >= goal ? "🏅 Goal reached together! Great teamwork."
      : `${pct}% there` + (me ? ` · you've added ${fmtNum(Number(me.amount || 0))} ${unit}` : "")));
}

function progressBox(progress, goal) {
  const pct = Math.min(100, Math.round((progress / goal) * 100));
  return h("div", { class: "progress-box" },
    h("div", { class: "row between" }, h("b", null, "Your progress"), h("span", null, `${progress} / ${goal}`)),
    h("div", { class: "bar big" }, h("i", { style: { width: pct + "%" } })),
    progress >= goal ? h("p", { class: "good" }, "🏅 Challenge complete! Nice work.") : null);
}
