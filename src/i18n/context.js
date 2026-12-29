import { createContext, useContext } from "react";
import esDict from "./locales/es.json";
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "./meta";

export const STORAGE_KEY = "indiserv_lang";
export const COLOR_MODE_KEY = "indiserv_color_mode";

export const LOADERS = {
  es: () => Promise.resolve({ default: esDict }),
  en: () => import("./locales/en.json"),
  pt: () => import("./locales/pt.json"),
  fr: () => import("./locales/fr.json"),
  de: () => import("./locales/de.json"),
  it: () => import("./locales/it.json"),
  nl: () => import("./locales/nl.json"),
  ca: () => import("./locales/ca.json"),
  sv: () => import("./locales/sv.json"),
  pl: () => import("./locales/pl.json"),
  ro: () => import("./locales/ro.json"),
  cs: () => import("./locales/cs.json"),
  tr: () => import("./locales/tr.json"),
  ru: () => import("./locales/ru.json"),
  uk: () => import("./locales/uk.json"),
  el: () => import("./locales/el.json"),
  ar: () => import("./locales/ar.json"),
  he: () => import("./locales/he.json"),
  hi: () => import("./locales/hi.json"),
  id: () => import("./locales/id.json"),
  vi: () => import("./locales/vi.json"),
  "zh-CN": () => import("./locales/zh-CN.json"),
  "zh-TW": () => import("./locales/zh-TW.json"),
  ja: () => import("./locales/ja.json"),
  ko: () => import("./locales/ko.json"),
};

export const dictCache = new Map([["es", esDict]]);

export function formatParams(str, params) {
  if (!params || typeof str !== "string") return str;
  return str.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) =>
    Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match
  );
}

export const I18nContext = createContext({
  locale: DEFAULT_LOCALE,
  dir: "ltr",
  colorMode: "dark",
  locales: SUPPORTED_LOCALES,
  localeMeta: SUPPORTED_LOCALES[0],
  setLocale: () => {},
  setColorMode: () => {},
  t: (key, params) => formatParams(esDict[key] || key, params),
});

export function useI18n() {
  return useContext(I18nContext);
}
