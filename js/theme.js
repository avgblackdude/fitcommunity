// Light / dark / auto theme, saved per device
export function applyTheme() {
  const pref = localStorage.getItem("fc.theme") || "auto";
  const root = document.documentElement;
  if (pref === "auto") delete root.dataset.theme; else root.dataset.theme = pref;
  const dark = pref === "dark" || (pref === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", dark ? "#1c2621" : "#ffffff");
}
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);
