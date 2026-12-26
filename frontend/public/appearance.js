// Blocking, same-origin bootstrap for the first paint, before React loads.
try {
  const root = document.documentElement;
  root.dataset.theme = localStorage.getItem("thanh-am:theme") === "dark" ? "dark" : "light";
  root.dataset.season = "default";
} catch {
  // Browser storage can be disabled.
}
