const root = document.documentElement;
const theme = document.getElementById("theme");
const preference = matchMedia("(prefers-color-scheme: dark)");
function applyTheme(dark) {
  root.dataset.theme = dark ? "dark" : "light";
  theme?.setAttribute("aria-pressed", String(dark));
  theme?.setAttribute(
    "aria-label",
    dark ? "Use light theme" : "Use dark theme",
  );
}
function savedTheme() {
  try {
    return localStorage.getItem("splicebench-theme");
  } catch {
    return null;
  }
}
applyTheme(savedTheme() ? savedTheme() === "dark" : preference.matches);
theme?.addEventListener("click", () => {
  const next = root.dataset.theme === "dark" ? "light" : "dark";
  applyTheme(next === "dark");
  try {
    localStorage.setItem("splicebench-theme", next);
  } catch {
    /* Theme still works for this page. */
  }
});
preference.addEventListener("change", (event) => {
  if (!savedTheme()) applyTheme(event.matches);
});

const copy = document.getElementById("copy");
const raw = document.getElementById("raw");
const status = document.getElementById("copy-status");
if (copy && raw && status) {
  copy.hidden = false;
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(raw.textContent);
      status.textContent = "Prompt copied.";
    } catch {
      raw.closest("details").open = true;
      status.textContent = "Select the Markdown text to copy it.";
    }
  });
}
