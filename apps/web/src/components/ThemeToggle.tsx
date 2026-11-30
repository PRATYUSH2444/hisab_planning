import { MoonIcon, SunIcon } from "@phosphor-icons/react";
import { useTranslation } from "react-i18next";
import { useTheme } from "../lib/theme";

export function ThemeToggle({ className }: { className?: string }) {
  const { t } = useTranslation();
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === "dark";
  return (
    <button
      type="button"
      aria-label={t(isDark ? "theme.switchToLight" : "theme.switchToDark")}
      onClick={toggleTheme}
      className={`inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink transition hover:scale-105 active:scale-95 ${className ?? ""}`}
    >
      {isDark ? <SunIcon size={18} weight="bold" className="text-amber-400" /> : <MoonIcon size={18} weight="bold" className="text-brand-800" />}
    </button>
  );
}
