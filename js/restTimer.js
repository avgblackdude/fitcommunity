// Rest timer between sets. Starts when a set is added in Training (if turned on in
// Settings > Preferences). Floats over every page and counts down from an end time,
// so redraws, tab switches and short screen sleeps don't throw it off.
import { h, icon } from "./ui.js";

export const REST_CHOICES = [30, 45, 60, 90, 120, 150, 180, 240, 300];
export const restEnabled = () => localStorage.getItem("fc.restOn") !== "0";
export const restSeconds = () => {
  const n = parseInt(localStorage.getItem("fc.restSecs"), 10);
  return REST_CHOICES.includes(n) ? n : 90;
};
export const fmtRest = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
export const restLabel = s => s < 60 ? `${s} sec` : s % 60 ? fmtRest(s) : `${s / 60} min`;

let el = null, endAt = 0, total = 0, tick = null, hideT = null;

function build() {
  const time = h("span", { class: "rest-time", "aria-live": "off" });
  const label = h("span", { class: "rest-label" }, "Rest");
  const fill = h("span", { class: "rest-fill" });
  const adj = d => h("button", { type: "button", class: "rest-btn", "aria-label": `${d > 0 ? "Add" : "Remove"} 15 seconds`, onclick: () => adjust(d) }, d > 0 ? "+15" : "−15");
  el = h("div", { class: "rest-timer", role: "timer", "aria-label": "Rest timer" },
    h("span", { class: "rest-bar" }, fill),
    label, time, adj(-15), adj(15),
    h("button", { type: "button", class: "rest-btn rest-x", "aria-label": "Dismiss rest timer", onclick: stopRest }, icon("close", 16)));
  el._time = time; el._label = label; el._fill = fill;
  document.body.append(el);
}

function render() {
  if (!el) return;
  const left = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
  el._time.textContent = fmtRest(left);
  el._fill.style.width = `${total ? (left / total) * 100 : 0}%`;
  if (left <= 0) finish();
}

function finish() {
  clearInterval(tick); tick = null;
  el.classList.add("done");
  el._label.textContent = "Rest over — go!";
  el._time.textContent = "";
  try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch { /* not supported */ }
  beep();
  hideT = setTimeout(stopRest, 4000);
}

function adjust(d) {
  if (!tick) return;
  endAt = Math.max(Date.now() + 1000, endAt + d * 1000);
  total = Math.max(total, Math.ceil((endAt - Date.now()) / 1000));
  render();
}

export function startRest() {
  if (!restEnabled()) return;
  clearTimeout(hideT); clearInterval(tick);
  if (!el) build();
  total = restSeconds();
  endAt = Date.now() + total * 1000;
  el.classList.remove("done");
  el._label.textContent = "Rest";
  document.body.classList.add("resting");
  requestAnimationFrame(() => el && el.classList.add("show"));
  tick = setInterval(render, 250);
  render();
}

export function stopRest() {
  clearInterval(tick); clearTimeout(hideT); tick = null;
  document.body.classList.remove("resting");
  if (!el) return;
  const old = el; el = null;
  old.classList.remove("show");
  setTimeout(() => old.remove(), 200);
}

let audio;
function beep() {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.25].forEach(at => {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(audio.destination);
      const t = audio.currentTime + at;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      o.start(t); o.stop(t + 0.2);
    });
  } catch { /* audio not available */ }
}
// Unlock audio on the tap that starts the timer (browsers block sound without a gesture)
document.addEventListener("pointerdown", () => {
  if (audio || !window.AudioContext) return;
  try { audio = new AudioContext(); } catch { /* ignore */ }
}, { once: true, capture: true });
