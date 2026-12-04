import { h, icon, avatar, displayName, toast, errMsg, confirmDialog, modal, spinner } from "../ui.js";
import { navigate } from "../router.js";
import { session, refreshProfile, logOut, setNewPassword } from "../auth.js";
import * as api from "../api.js";
import { applyTheme } from "../theme.js";

export function settingsView() {
  const p = session.profile || {};
  const dn = h("input", { class: "input", maxlength: 40, value: p.display_name || "" });
  const bio = h("textarea", { class: "input", rows: 3, maxlength: 280, value: p.bio || "", placeholder: "Your training style, goals, favorite lift…" });
  const saveBtn = h("button", { class: "btn primary", type: "submit" }, "Save profile");
  const profileForm = h("form", {
    class: "card",
    onsubmit: async e => {
      e.preventDefault();
      saveBtn.disabled = true;
      try { await api.updateProfile({ display_name: dn.value.trim(), bio: bio.value.trim() }); await refreshProfile(); toast("Profile saved"); }
      catch (err) { toast(errMsg(err), "error"); }
      saveBtn.disabled = false;
    }
  },
    h("h2", null, "Profile"),
    h("div", { class: "row" }, avatar(p, 56), h("div", null, h("b", null, displayName(p)), h("div", { class: "muted" }, "@" + (p.username || "")))),
    h("label", { class: "field" }, h("span", null, "Display name"), dn),
    h("label", { class: "field" }, h("span", null, "Bio"), bio),
    saveBtn);

  // Appearance & units
  const themeSel = h("select", { class: "input", onchange: e => { localStorage.setItem("fc.theme", e.target.value); applyTheme(); } },
    [["auto", "Match my device"], ["light", "Light"], ["dark", "Dark"]].map(([v, l]) => h("option", { value: v, selected: (localStorage.getItem("fc.theme") || "auto") === v }, l)));
  const unitSel = h("select", { class: "input", onchange: e => localStorage.setItem("fc.unit", e.target.value) },
    ["lb", "kg"].map(u => h("option", { value: u, selected: (localStorage.getItem("fc.unit") || "lb") === u }, u)));
  const distSel = h("select", { class: "input", onchange: e => localStorage.setItem("fc.dist", e.target.value) },
    ["mi", "km"].map(u => h("option", { value: u, selected: (localStorage.getItem("fc.dist") || "mi") === u }, u)));
  const prefs = h("div", { class: "card" }, h("h2", null, "Preferences"),
    h("label", { class: "field" }, h("span", null, "Theme"), themeSel),
    h("div", { class: "row" },
      h("label", { class: "field grow" }, h("span", null, "Default weight unit"), unitSel),
      h("label", { class: "field grow" }, h("span", null, "Distance unit"), distSel)));

  // Blocked users
  const blockedList = h("div", null, spinner());
  async function loadBlocks() {
    try {
      const rows = await api.myBlocks();
      blockedList.replaceChildren(...(rows.length ? rows.map(b => h("div", { class: "list-row" },
        avatar(b.profiles, 34), h("div", { class: "grow" }, h("b", null, displayName(b.profiles)), h("div", { class: "muted small" }, "@" + (b.profiles && b.profiles.username))),
        h("button", { class: "btn ghost small", onclick: async () => {
          try { await api.unblock(b.blocked_id); toast("Unblocked"); loadBlocks(); } catch (e) { toast(errMsg(e), "error"); }
        } }, "Unblock"))) : [h("p", { class: "muted small" }, "You haven't blocked anyone.")]));
    } catch (e) { blockedList.replaceChildren(h("p", { class: "error-text" }, errMsg(e))); }
  }
  loadBlocks();

  // Account
  const changePw = () => {
    const pw = h("input", { class: "input", type: "password", minlength: 8, required: true, autocomplete: "new-password" });
    const close = modal("Change password", h("form", { onsubmit: async e => {
      e.preventDefault();
      try { await setNewPassword(pw.value); toast("Password changed"); close(); } catch (err) { toast(errMsg(err), "error"); }
    } }, h("label", { class: "field" }, h("span", null, "New password (8+ characters)"), pw), h("button", { class: "btn primary block", type: "submit" }, "Save")));
  };
  const deleteAccount = async () => {
    if (!(await confirmDialog("This permanently deletes your account, posts, comments and reactions. This can't be undone.", { ok: "Continue", danger: true }))) return;
    const typed = h("input", { class: "input", placeholder: "Type DELETE" });
    const close = modal("Delete account", h("form", { onsubmit: async e => {
      e.preventDefault();
      if (typed.value.trim() !== "DELETE") return toast("Type DELETE to confirm", "error");
      try { await api.deleteMyAccount(); await logOut(); close(); toast("Your account was deleted"); navigate("/"); }
      catch (err) { toast(errMsg(err), "error"); }
    } }, h("p", null, "Type DELETE to confirm."), typed, h("button", { class: "btn danger block", type: "submit" }, "Delete my account forever")));
  };

  return h("div", { class: "page" },
    h("div", { class: "page-head" }, h("h1", null, "Settings")),
    profileForm, prefs,
    h("div", { class: "card" }, h("h2", null, "Blocked users"), blockedList),
    h("div", { class: "card" }, h("h2", null, "Account"),
      h("p", { class: "muted small" }, "Signed in as ", session.user ? session.user.email : ""),
      h("div", { class: "row wrap" },
        h("button", { class: "btn ghost", onclick: changePw }, "Change password"),
        h("button", { class: "btn ghost", onclick: async () => { await logOut(); navigate("/"); } }, icon("logout", 18), "Log out"),
        h("button", { class: "btn ghost danger", onclick: deleteAccount }, "Delete account"))));
}
