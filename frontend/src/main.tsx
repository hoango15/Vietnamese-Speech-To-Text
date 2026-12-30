import { createRoot } from "react-dom/client";
import "./shared/styles.css";
import App from "./app/App";
import "./shared/responsive.css";
import "./shared/dark-theme.css";
import "./shared/ui/season-system.css";

window.addEventListener("vite:preloadError", event => {
  // Retry once per build; a broken deployment must not cause a reload loop.
  const key = "thanh-am:preload-reload";
  try {
    if (sessionStorage.getItem(key) === import.meta.url) return;
    sessionStorage.setItem(key, import.meta.url);
  } catch {
    return;
  }
  event.preventDefault();
  window.location.reload();
});

createRoot(document.getElementById("root")!).render(<App />);
