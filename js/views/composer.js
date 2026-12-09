import { h, icon, toast, errMsg, fmtNum, todayISO } from "../ui.js";
import { navigate, currentQuery, onLeave } from "../router.js";
import { session } from "../auth.js";
import * as api from "../api.js";
import { e1rm } from "../components.js";
import { workoutForm, newWorkoutState, exerciseDatalist } from "../workoutForm.js";
import { entryCategory } from "../exercises.js";

const prefUnit = () => localStorage.getItem("fc.unit") || "lb";

// Length of a local video file in seconds (0 if the browser can't read it)
function videoSeconds(file) {
  return new Promise(resolve => {
    const v = document.createElement("video");
    const url = URL.createObjectURL(file);
    let settled = false;
    const done = s => { if (settled) return; settled = true; URL.revokeObjectURL(url); resolve(s); };
    v.preload = "metadata";
    v.onloadedmetadata = () => done(isFinite(v.duration) ? v.duration : 0);
    v.onerror = () => done(0);
    setTimeout(() => done(0), 8000);
    v.src = url;
  });
}

export function composerView() {
  const q = currentQuery();
  const st = {
    kind: q.get("kind") || (q.get("group") && !q.get("challenge") ? "text" : "workout"),
    unit: prefUnit(),
    w: newWorkoutState(),
    pr: { exercise: "", weight: "", reps: "" },
    groupId: q.get("group") || "", challengeId: q.get("challenge") || ""
  };
  if (session.profile && session.profile.is_banned) {
    return h("div", { class: "page" }, h("div", { class: "card notice" }, h("h3", null, "Posting is disabled"),
      h("p", null, "A moderator has restricted your account from posting.")));
  }

  const datalist = exerciseDatalist();
  const body = h("textarea", { class: "input", rows: 4, maxlength: 2000 });
  const kindArea = h("div");
  const counter = h("small", { class: "hint right" }, "0 / 2000");
  body.addEventListener("input", () => { counter.textContent = `${body.value.length} / 2000`; });

  // ---- kind switcher ----
  const seg = h("div", { class: "seg", role: "tablist" });
  // Text posts only go in groups; with everyone, share workouts and PRs
  const kinds = [["workout", "Workout"], ["pr", "PR"], ["text", "Text"], ["formcheck", "Form check"]];
  const groupOnly = k => k === "text" || k === "formcheck";
  const textHint = h("p", { class: "hint", hidden: true }, "Text posts and form checks go in groups. Share a workout or PR with everyone.");
  function drawSeg() {
    if (groupOnly(st.kind) && !st.groupId) st.kind = "workout";
    textHint.hidden = !!st.groupId;
    seg.replaceChildren(...kinds.filter(([k]) => !groupOnly(k) || st.groupId).map(([k, label]) => h("button", {
      type: "button", class: "seg-btn" + (st.kind === k ? " on" : ""), role: "tab", "aria-selected": String(st.kind === k),
      onclick: () => { st.kind = k; drawSeg(); drawKind(); drawDest(); }
    }, label)));
    body.placeholder = st.kind === "text" ? "What's on your mind? Ask a question, share a tip…"
      : st.kind === "formcheck" ? "What should people look at? e.g. \"Is my back rounding at the bottom?\"" : "Add a caption (optional)";
  }

  // ---- workout builder (shared with the Train log) ----
  let wf = null;
  function drawKind() {
    if (st.kind === "workout") { wf = workoutForm(st.w); kindArea.replaceChildren(wf.el); }
    else if (st.kind === "pr") kindArea.replaceChildren(prBuilder());
    else if (st.kind === "formcheck") kindArea.replaceChildren(videoPicker());
    else kindArea.replaceChildren();
  }

  // ---- PR builder ----
  function prBuilder() {
    const est = h("div", { class: "pr-est muted" });
    const upd = () => {
      const w = Number(st.pr.weight), r = Number(st.pr.reps);
      est.textContent = w > 0 && r > 1 ? `Estimated 1-rep max: ${fmtNum(Math.round(e1rm(w, r)))} ${st.unit}` : "";
    };
    upd();
    return h("div", { class: "builder" },
      h("label", { class: "field" }, h("span", null, "Exercise"),
        h("input", { class: "input", list: "ex-names", maxlength: 60, value: st.pr.exercise, placeholder: "e.g. Deadlift", oninput: e => { st.pr.exercise = e.target.value; } })),
      h("div", { class: "row" },
        h("label", { class: "mini grow" }, h("span", null, "Weight (blank = bodyweight)"),
          h("input", { class: "input", type: "number", min: 0, step: 0.5, inputmode: "decimal", value: st.pr.weight, oninput: e => { st.pr.weight = e.target.value; upd(); } })),
        h("label", { class: "mini" }, h("span", null, "Unit"),
          h("select", { class: "input", onchange: e => { st.unit = e.target.value; localStorage.setItem("fc.unit", st.unit); upd(); } },
            h("option", { value: "lb", selected: st.unit === "lb" }, "lb"), h("option", { value: "kg", selected: st.unit === "kg" }, "kg"))),
        h("label", { class: "mini" }, h("span", null, "Reps"),
          h("input", { class: "input", type: "number", min: 1, step: 1, inputmode: "numeric", value: st.pr.reps, oninput: e => { st.pr.reps = e.target.value; upd(); } }))),
      est);
  }

  // ---- form-check video picker (checked here: type, 50 MB, 60 seconds) ----
  let video = null, previewUrl = null;
  const freePreview = () => { if (previewUrl) URL.revokeObjectURL(previewUrl); previewUrl = null; };
  onLeave(freePreview);
  function videoPicker() {
    const preview = h("div", { class: "video-preview" });
    const showPreview = () => {
      if (!video) { preview.replaceChildren(); return; }
      freePreview();
      previewUrl = URL.createObjectURL(video);
      preview.replaceChildren(h("video", { src: previewUrl, controls: true, playsinline: true, preload: "metadata" }),
        h("p", { class: "muted small" }, `${video.name} · ${fmtNum(Math.round(video.size / 1024 / 102.4) / 10)} MB`));
    };
    const input = h("input", { type: "file", accept: "video/mp4,video/quicktime,video/webm", class: "input", onchange: async e => {
      const f = e.target.files[0];
      video = null; showPreview();
      if (!f) return;
      if (!api.videoTypeOk(f.type)) { e.target.value = ""; return toast("Use an MP4, MOV or WebM video.", "error"); }
      if (f.size > api.VIDEO_MAX_BYTES) { e.target.value = ""; return toast("That video is over 50 MB. Trim it to a few reps and try again.", "error"); }
      const secs = await videoSeconds(f);
      if (secs > api.VIDEO_MAX_SECONDS + 0.5) { e.target.value = ""; return toast(`That video is ${Math.round(secs)} seconds. Keep it to 60 seconds or less.`, "error"); }
      video = f; showPreview();
    } });
    showPreview();
    return h("div", { class: "builder" },
      h("label", { class: "field" }, h("span", null, "Video (up to 60 seconds, 50 MB)"), input),
      h("p", { class: "hint" }, "Film from the side, with your whole body in view. Only signed-in members can watch it."),
      preview);
  }

  // ---- destination: group / challenge ----
  const dest = h("div", { class: "dest" });
  let groupsCache = null, challengesCache = null;
  async function drawDest() {
    try {
      if (!groupsCache) [groupsCache, challengesCache] = await Promise.all([api.myGroups(), api.myActiveChallenges()]);
    } catch { groupsCache = groupsCache || []; challengesCache = challengesCache || []; }
    const gSel = h("select", { class: "input", onchange: e => {
      const wasText = groupOnly(st.kind);
      st.groupId = e.target.value;
      drawSeg();
      if (wasText && st.kind !== "text") { drawKind(); drawDest(); }
    } },
      h("option", { value: "" }, "Everyone"),
      groupsCache.map(g => h("option", { value: g.id, selected: st.groupId === g.id }, "Group: " + g.name)));
    const parts = [h("label", { class: "mini grow" }, h("span", null, "Post to"), gSel)];
    if (st.kind === "workout" && challengesCache.length) {
      parts.push(h("label", { class: "mini grow" }, h("span", null, "Counts toward challenge"),
        h("select", { class: "input", onchange: e => { st.challengeId = e.target.value; } },
          h("option", { value: "" }, "None"),
          challengesCache.map(c => h("option", { value: c.id, selected: st.challengeId === c.id }, c.title)))));
    }
    dest.replaceChildren(h("div", { class: "row wrap" }, parts));
  }

  // ---- submit ----
  const submit = h("button", { class: "btn primary block", type: "submit" }, "Post");
  const form = h("form", {
    class: "card composer",
    onsubmit: async e => {
      e.preventDefault();
      const post = { kind: st.kind, body: body.value.trim(), group_id: st.groupId || null, challenge_id: null };
      if (st.kind === "text") {
        if (!post.body) return toast("Write something first", "error");
      } else if (st.kind === "formcheck") {
        if (!video) return toast("Choose a video first", "error");
        if (!st.groupId) return toast("Form checks go in a group", "error");
        submit.disabled = true; submit.textContent = "Uploading…";
        let path = null;
        try {
          path = await api.uploadVideo(video);
          const { id } = await api.createPost({ ...post, video_path: path });
          freePreview();
          toast("Posted! Your group can now weigh in. 🎥");
          navigate("/post/" + id, { replace: true });
        } catch (err) {
          if (path) api.removeVideo(path).catch(() => {});
          toast(/bucket|video_path|formcheck|not found/i.test(err.message || "") ? "Run migration 011_form_checks.sql in Supabase first." : errMsg(err), "error");
          submit.disabled = false; submit.textContent = "Post";
        }
        return;
      } else if (st.kind === "workout") {
        const res = wf.serialize();
        if (res.error) return toast(res.error, "error");
        post.workout = res.workout;
        post.challenge_id = st.challengeId || null;
      } else {
        const w = Number(st.pr.weight) || 0, r = Math.round(Number(st.pr.reps) || 0);
        if (!st.pr.exercise.trim()) return toast("Which exercise was the PR?", "error");
        if (r < 1) return toast("Enter how many reps", "error");
        post.pr = { exercise: st.pr.exercise.trim().slice(0, 60), weight: w || null, reps: r, unit: st.unit, e1rm: w ? Math.round(e1rm(w, r) * 10) / 10 : null };
      }
      submit.disabled = true; submit.textContent = "Posting…";
      try {
        const { id } = await api.createPost(post);
        if (post.workout) {
          // Workouts shared as posts also go in the training log
          try {
            const w = post.workout;
            await api.addToDay(todayISO(), w.exercises.map(ex => ({ ...ex, category: entryCategory(ex) })),
              post.body.slice(0, 1000), { unit: w.unit, distUnit: w.distUnit });
          } catch (err) {
            toast("Posted, but it couldn't be added to your training log: " + errMsg(err), "error");
            navigate("/post/" + id, { replace: true });
            return;
          }
        }
        toast("Posted! 🎉");
        navigate("/post/" + id, { replace: true });
      } catch (err) {
        toast(errMsg(err), "error");
        submit.disabled = false; submit.textContent = "Post";
      }
    }
  }, seg, textHint, kindArea, h("label", { class: "field" }, body, counter), dest, submit);

  drawSeg(); drawKind(); drawDest();
  return h("div", { class: "page" },
    h("div", { class: "page-head" },
      h("button", { class: "icon-btn", type: "button", "aria-label": "Back", onclick: () => history.back() }, icon("back")),
      h("h1", null, "New post")),
    datalist, form);
}
