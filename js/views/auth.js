import { h, toast, errMsg, debounce, icon } from "../ui.js";
import { navigate } from "../router.js";
import { APP_NAME } from "../config.js";
import { wordmark } from "../wordmark.js";
import * as auth from "../auth.js";

function shell(title, sub, ...content) {
  return h("div", { class: "auth-wrap" },
    h("div", { class: "card auth-card" },
      h("a", { href: "#/", class: "auth-logo", "aria-label": APP_NAME + " home" }, wordmark({ height: 56, title: APP_NAME })),
      h("h1", null, title),
      sub && h("p", { class: "muted" }, sub),
      ...content));
}

const field = (label, input, hint) => h("label", { class: "field" }, h("span", null, label), input, hint);

function busy(btn, on, text) {
  btn.disabled = on;
  if (on) { btn.dataset.text = btn.textContent; btn.textContent = text || "Please wait…"; }
  else if (btn.dataset.text) btn.textContent = btn.dataset.text;
}

export function loginView() {
  const username = h("input", { class: "input", autocomplete: "username", autocapitalize: "none", spellcheck: "false",
    required: true, placeholder: "e.g. squat_queen" });
  const pw = h("input", { class: "input", type: "password", autocomplete: "current-password", required: true });
  const btn = h("button", { class: "btn primary block", type: "submit" }, "Log in");
  const form = h("form", {
    onsubmit: async e => {
      e.preventDefault();
      busy(btn, true, "Logging in…");
      try { await auth.logIn({ username: username.value, password: pw.value }); navigate("/train"); }
      catch (err) {
        toast(/confirm/i.test(err.message) ? "Please confirm your email first (check your inbox)." :
              /Invalid login/i.test(err.message) ? "Wrong username or password." : errMsg(err), "error");
      }
      busy(btn, false);
    }
  }, field("Username", username), field("Password", pw), btn);
  return shell("Welcome back", null, form,
    h("p", { class: "auth-links" }, h("a", { href: "#/forgot" }, "Forgot password?")),
    h("div", { class: "auth-new" },
      h("p", { class: "muted" }, "New here?"),
      h("a", { class: "btn ghost block", href: "#/signup" }, "Create an account")));
}

export function signupView() {
  const username = h("input", { class: "input", autocomplete: "username", required: true, minlength: 3, maxlength: 20,
    pattern: "[a-zA-Z0-9_]{3,20}", placeholder: "e.g. squat_queen" });
  const uHint = h("small", { class: "hint" }, "3–20 letters, numbers or _");
  const email = h("input", { class: "input", type: "email", autocomplete: "email", required: true });
  const pw = h("input", { class: "input", type: "password", autocomplete: "new-password", required: true, minlength: 8 });
  const agree = h("input", { type: "checkbox", required: true });
  const btn = h("button", { class: "btn primary block", type: "submit" }, "Create account");
  let status = null;
  const MSG = {
    format: "3–20 letters, numbers or _",
    numbers: "Usernames can't be only numbers",
    not_allowed: "That username isn't allowed. Try another.",
    taken: "That username is taken"
  };
  const showStatus = (v, st) => {
    uHint.textContent = st === "ok" ? `@${v} is available` : st === "taken" ? `@${v} is taken` : MSG[st] || "";
    uHint.className = "hint " + (st === "ok" ? "good" : st === "format" ? "" : "bad");
  };

  const check = debounce(async () => {
    const v = username.value.trim().toLowerCase();
    status = null;
    try {
      const st = await auth.usernameCheck(v);
      if (v !== username.value.trim().toLowerCase()) return;   // typed more since
      status = st; showStatus(v, st);
    } catch { uHint.textContent = ""; }
  }, 350);
  username.addEventListener("input", check);

  const form = h("form", {
    onsubmit: async e => {
      e.preventDefault();
      const u = username.value.trim().toLowerCase();
      if (status && status !== "ok") return toast(MSG[status], "error");
      busy(btn, true, "Creating account…");
      try {
        const st = await auth.usernameCheck(u);
        if (st !== "ok") { showStatus(u, st); toast(MSG[st], "error"); busy(btn, false); return; }
        const res = await auth.signUp({ email: email.value.trim(), password: pw.value, username: u });
        if (res.session) navigate("/train");
        else form.replaceWith(h("div", { class: "notice-ok" },
          h("h3", null, "Check your email ✉️"),
          h("p", null, `We sent a confirmation link to ${email.value.trim()}. Click it, then come back and log in.`),
          h("a", { class: "btn primary block", href: "#/login" }, "Go to log in")));
      } catch (err) { toast(errMsg(err), "error"); }
      busy(btn, false);
    }
  },
    field("Username", username, uHint),
    field("Email", email),
    field("Password", pw, h("small", { class: "hint" }, "At least 8 characters")),
    h("label", { class: "check" }, agree, h("span", null, "I'll keep it respectful: no harassment, spam, or unsafe advice.")),
    btn);
  return shell("Join " + APP_NAME, "Share workouts, celebrate PRs and train together.", form,
    h("p", { class: "auth-links" }, "Already have an account? ", h("a", { href: "#/login" }, "Log in")));
}

export function forgotView() {
  const email = h("input", { class: "input", type: "email", autocomplete: "email", required: true });
  const btn = h("button", { class: "btn primary block", type: "submit" }, "Send reset link");
  const form = h("form", {
    onsubmit: async e => {
      e.preventDefault();
      busy(btn, true, "Sending…");
      try {
        await auth.sendReset(email.value.trim());
        form.replaceWith(h("p", { class: "notice-ok" }, "If that email has an account, a reset link is on its way. Open it on this device."));
      } catch (err) { toast(errMsg(err), "error"); }
      busy(btn, false);
    }
  }, field("Email", email), btn);
  return shell("Reset your password", "Enter the email you signed up with. We'll send you a link to choose a new one.", form,
    h("p", { class: "auth-links" }, h("a", { href: "#/login" }, "Back to log in")));
}

export function resetView() {
  const pw = h("input", { class: "input", type: "password", autocomplete: "new-password", required: true, minlength: 8 });
  const btn = h("button", { class: "btn primary block", type: "submit" }, "Save new password");
  const form = h("form", {
    onsubmit: async e => {
      e.preventDefault();
      busy(btn, true, "Saving…");
      try { await auth.setNewPassword(pw.value); toast("Password updated"); navigate("/train"); }
      catch (err) { toast(errMsg(err), "error"); }
      busy(btn, false);
    }
  }, field("New password", pw, h("small", { class: "hint" }, "At least 8 characters")), btn);
  return shell("Choose a new password", null, form);
}
