import type { Lang } from "@hisab/contracts";
import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import en from "./en";
import hi from "./hi";
import ne from "./ne";

export const LANGUAGES: { code: Lang; label: string; short: string }[] = [
  { code: "en", label: "English", short: "EN" },
  { code: "hi", label: "हिन्दी", short: "हि" },
  { code: "ne", label: "नेपाली", short: "ने" },
];

const STORAGE_KEY = "hisab.lang";

function initialLanguage(): Lang {
  if (typeof localStorage === "undefined" || typeof navigator === "undefined") return "en";
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved === "en" || saved === "hi" || saved === "ne") return saved;
  if (navigator.languages?.some((l) => l.toLowerCase().startsWith("ne"))) return "ne";
  return navigator.languages?.some((l) => l.toLowerCase().startsWith("hi")) ? "hi" : "en";
}

export function hasSavedLanguage(): boolean {
  if (typeof localStorage === "undefined") return false;
  return localStorage.getItem(STORAGE_KEY) !== null;
}

export function setLanguage(lang: Lang) {
  if (typeof localStorage !== "undefined") localStorage.setItem(STORAGE_KEY, lang);
  void i18n.changeLanguage(lang);
}

export function initI18n() {
  if (i18n.isInitialized) return i18n;
  if (typeof document !== "undefined") {
    i18n.on("languageChanged", (lang) => {
      document.documentElement.lang = lang;
    });
  }
  void i18n.use(initReactI18next).init({
    resources: { en: { translation: en }, hi: { translation: hi }, ne: { translation: ne } },
    lng: initialLanguage(),
    fallbackLng: "en",
    interpolation: { escapeValue: false },
  });
  if (typeof document !== "undefined") {
    document.documentElement.lang = i18n.language;
  }
  return i18n;
}

export { en, hi, ne, i18n };
export type { Translations } from "./en";
