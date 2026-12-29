import { useCallback, useEffect, useMemo, useState } from "react";
import esDict from "./locales/es.json";
import {
  DEFAULT_LOCALE,
  LOCALE_MAP,
  SUPPORTED_LOCALES,
  detectBrowserLocale,
  normalizeLocale,
} from "./meta";
import { COLOR_MODE_KEY, I18nContext, LOADERS, STORAGE_KEY, dictCache, formatParams } from "./context";

function readStoredLocale() {
  try {
    return normalizeLocale(localStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

function readStoredColorMode() {
  try {
    const raw = String(localStorage.getItem(COLOR_MODE_KEY) || "").toLowerCase();
    return raw === "light" || raw === "dark" ? raw : "dark";
  } catch {
    return "dark";
  }
}

export default function I18nProvider({
  children,
  onLocalePersist,
  onColorModePersist,
  initialLocale = null,
}) {
  const [locale, setLocaleState] = useState(
    () => normalizeLocale(initialLocale) || readStoredLocale() || detectBrowserLocale() || DEFAULT_LOCALE
  );
  const [colorMode, setColorModeState] = useState(() => readStoredColorMode());
  const [activeDict, setActiveDict] = useState(() => dictCache.get(locale) || esDict);
  const [enFallback, setEnFallback] = useState(() => dictCache.get("en") || null);

  useEffect(() => {
    const norm = normalizeLocale(initialLocale);
    if (!norm || readStoredLocale()) return;
    queueMicrotask(() => setLocaleState(norm));
  }, [initialLocale]);

  useEffect(() => {
    const meta = LOCALE_MAP[locale] || LOCALE_MAP[DEFAULT_LOCALE];
    if (typeof document !== "undefined") {
      document.documentElement.lang = meta.code;
      document.documentElement.dir = meta.dir || "ltr";
    }
  }, [locale]);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.setAttribute("data-color-mode", colorMode);
      document.documentElement.classList.toggle("light-mode", colorMode === "light");
      document.documentElement.classList.toggle("dark", colorMode === "dark");
    }
  }, [colorMode]);

  useEffect(() => {
    let alive = true;
    const cached = dictCache.get(locale);
    if (cached) {
      queueMicrotask(() => {
        if (alive) setActiveDict(cached);
      });
    } else {
      const loader = LOADERS[locale] || LOADERS.es;
      loader()
        .then((mod) => {
          const loaded = mod?.default || mod || esDict;
          dictCache.set(locale, loaded);
          if (alive) setActiveDict(loaded);
        })
        .catch(() => {
          if (alive) setActiveDict(esDict);
        });
    }
    if (locale !== "es" && locale !== "en" && !dictCache.get("en")) {
      LOADERS.en()
        .then((mod) => {
          const enD = mod?.default || mod;
          if (enD) {
            dictCache.set("en", enD);
            if (alive) setEnFallback(enD);
          }
        })
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, [locale]);

  const setLocale = useCallback(
    (nextRaw) => {
      const norm = normalizeLocale(nextRaw) || DEFAULT_LOCALE;
      setLocaleState(norm);
      try {
        localStorage.setItem(STORAGE_KEY, norm);
      } catch {
        // ignore
      }
      if (typeof onLocalePersist === "function") {
        try {
          onLocalePersist(norm);
        } catch {
          // ignore
        }
      }
    },
    [onLocalePersist]
  );

  const setColorMode = useCallback(
    (nextRaw) => {
      const norm = String(nextRaw || "").toLowerCase() === "light" ? "light" : "dark";
      setColorModeState(norm);
      try {
        localStorage.setItem(COLOR_MODE_KEY, norm);
      } catch {
        // ignore
      }
      if (typeof onColorModePersist === "function") {
        try {
          onColorModePersist(norm);
        } catch {
          // ignore
        }
      }
    },
    [onColorModePersist]
  );

  const t = useCallback(
    (key, params) => {
      const raw =
        (activeDict && activeDict[key]) ||
        (enFallback && enFallback[key]) ||
        esDict[key] ||
        key;
      return formatParams(raw, params);
    },
    [activeDict, enFallback]
  );

  const meta = LOCALE_MAP[locale] || LOCALE_MAP[DEFAULT_LOCALE];

  const value = useMemo(
    () => ({
      locale,
      dir: meta.dir || "ltr",
      colorMode,
      locales: SUPPORTED_LOCALES,
      localeMeta: meta,
      setLocale,
      setColorMode,
      t,
    }),
    [locale, meta, colorMode, setLocale, setColorMode, t]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}
