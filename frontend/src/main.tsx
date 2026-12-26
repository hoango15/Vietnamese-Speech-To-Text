import { createRoot } from "react-dom/client";
import "./shared/styles.css";
import "./shared/dark-theme.css";
import "./shared/ui/season-system.css";
import App from "./app/App";
createRoot(document.getElementById("root")!).render(<App />);
