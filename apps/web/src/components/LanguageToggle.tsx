import { useMe, useUpdateMe } from "@hisab/api-client";
import { LANGUAGES, setLanguage } from "@hisab/i18n";
import { useTranslation } from "react-i18next";
import { cn } from "../lib/format";

export function LanguageToggle({ size = "sm" }: { size?: "sm" | "lg" }) {
  const { t, i18n } = useTranslation();
  const me = useMe().data;
  const updateMe = useUpdateMe();
  return (
    <div
      role="group"
      aria-label={t("lang.switchTo")}
      className={cn("inline-flex rounded-md border border-line bg-surface p-0.5", size === "lg" && "w-full")}
    >
      {LANGUAGES.map((l) => {
        const active = i18n.language === l.code;
        return (
          <button
            key={l.code}
            type="button"
            lang={l.code}
            aria-pressed={active}
            aria-label={size === "sm" ? `${l.short} (${l.label})` : l.label}
            onClick={() => {
              setLanguage(l.code);
              if (me && me.lang !== l.code) updateMe.mutate({ lang: l.code });
            }}
            className={cn(
              "rounded font-semibold transition-colors",
              size === "sm" ? "min-w-7 px-2 py-1 text-[11px]" : "flex-1 px-4 py-2.5 text-sm",
              active ? "bg-ink text-canvas" : "text-muted hover:text-ink",
            )}
          >
            {size === "sm" ? l.short : l.label}
          </button>
        );
      })}
    </div>
  );
}
