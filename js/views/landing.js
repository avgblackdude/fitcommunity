import { h, icon } from "../ui.js";
import { APP_NAME, TAGLINE, isConfigured } from "../config.js";
import { wordmark } from "../wordmark.js";

export function landingView() {
  const features = [
    ["dumbbell", "Track every workout", "Log your sets on a training calendar, grouped by body part, and track progress on every lift and your bodyweight."],
    ["trophy", "Celebrate PRs", "Hit a new personal record? Share it and let the crew hype you up with 💪 🔥 👏 ❤️."],
    ["groups", "Train together", "Join groups for your sport or gym, start challenges, and climb the leaderboard."]
  ];
  return h("div", { class: "landing" },
    h("section", { class: "hero" },
      h("h1", { class: "hero-wordmark", "aria-label": APP_NAME }, wordmark({ height: 150, title: APP_NAME })),
      h("p", { class: "hero-tag" }, TAGLINE),
      isConfigured()
        ? h("div", { class: "row center" },
            h("a", { class: "btn primary lg", href: "#/signup" }, "Create free account"),
            h("a", { class: "btn ghost lg", href: "#/login" }, "Log in"))
        : setupNotice()),
    h("section", { class: "features" },
      features.map(([ic, title, text]) => h("div", { class: "card feature" },
        h("div", { class: "feature-ico" }, icon(ic, 26)), h("h3", null, title), h("p", { class: "muted" }, text)))),
    h("p", { class: "muted small center" }, "Works in any browser. On your phone, use “Add to Home Screen” to install it like an app."));
}

export function setupNotice() {
  return h("div", { class: "card notice" },
    h("h3", null, "Almost ready: connect your database"),
    h("p", null, "This copy of the app isn't connected to Supabase yet. Follow SETUP.md: create a free Supabase project, run supabase/schema.sql, then paste your Project URL and anon key into js/config.js."));
}
