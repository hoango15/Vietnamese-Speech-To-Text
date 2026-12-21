import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from "react";
import { Moon, Sun } from "lucide-react";

type Theme = "light" | "dark";
const storageKey = "thanh-am:theme";
const ThemeContext = createContext<{ theme: Theme; toggle: () => void }>({
  theme: "light",
  toggle: () => {},
});

function savedTheme(): Theme {
  try {
    return localStorage.getItem(storageKey) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState(savedTheme);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    try {
      localStorage.setItem(storageKey, theme);
    } catch {
      // The current page can still switch themes when storage is unavailable.
    }
    return () => { delete root.dataset.theme; };
  }, [theme]);
  return <ThemeContext.Provider value={{ theme, toggle: () => setTheme(current => current === "dark" ? "light" : "dark") }}>
    {children}
  </ThemeContext.Provider>;
}

export function ThemeToggle({ className = "" }: { className?: string }) {
  const { theme, toggle } = useContext(ThemeContext);
  const dark = theme === "dark";
  return <button type="button" className={`icon-button ${className}`} onClick={toggle}
    aria-label="Chế độ tối" aria-pressed={dark} title={dark ? "Chuyển sang chế độ sáng" : "Chuyển sang chế độ tối"}>
    {dark ? <Sun size={19} /> : <Moon size={19} />}
  </button>;
}
