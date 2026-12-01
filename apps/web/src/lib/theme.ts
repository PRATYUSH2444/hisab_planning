import { useEffect, useState } from "react";

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";
const STORAGE_KEY = "hisab_theme";

function getSystemTheme(): ResolvedTheme {
  if (typeof window === "undefined") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function getStoredThemePreference(): ThemePreference {
  if (typeof window === "undefined") return "system";
  const val = localStorage.getItem(STORAGE_KEY);
  return val === "light" || val === "dark" || val === "system" ? val : "system";
}

export function applyTheme(pref: ThemePreference): ResolvedTheme {
  if (typeof document === "undefined") return "light";
  const resolved = pref === "system" ? getSystemTheme() : pref;
  const isDark = resolved === "dark";
  document.documentElement.classList.toggle("dark", isDark);
  document.documentElement.classList.toggle("light", !isDark);
  const metaTheme = document.querySelector('meta[name="theme-color"]:not([media])');
  if (metaTheme) metaTheme.setAttribute("content", isDark ? "#09090B" : "#F5F5F4");
  return resolved;
}

const listeners = new Set<() => void>();

export function useTheme() {
  const [pref, setPrefState] = useState<ThemePreference>(getStoredThemePreference);
  const [resolved, setResolvedState] = useState<ResolvedTheme>(() => (pref === "system" ? getSystemTheme() : pref));

  useEffect(() => {
    const handleUpdate = () => {
      const current = getStoredThemePreference();
      setPrefState(current);
      setResolvedState(current === "system" ? getSystemTheme() : current);
    };
    listeners.add(handleUpdate);
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onSys = () => {
      if (getStoredThemePreference() === "system") {
        applyTheme("system");
        handleUpdate();
      }
    };
    media.addEventListener("change", onSys);
    return () => {
      listeners.delete(handleUpdate);
      media.removeEventListener("change", onSys);
    };
  }, []);

  const setTheme = (next: ThemePreference) => {
    localStorage.setItem(STORAGE_KEY, next);
    applyTheme(next);
    setPrefState(next);
    setResolvedState(next === "system" ? getSystemTheme() : next);
    listeners.forEach((l) => l());
  };

  return {
    theme: resolved,
    preference: pref,
    setTheme,
    toggleTheme: () => setTheme(resolved === "dark" ? "light" : "dark"),
    isDark: resolved === "dark",
  };
}
