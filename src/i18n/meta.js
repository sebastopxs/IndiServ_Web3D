// Lista oficial de idiomas offline soportados (RTL automático para ar / he)
export const SUPPORTED_LOCALES = [
  {
    "code": "es",
    "native": "Español",
    "english": "Spanish",
    "flag": "🇪🇸",
    "dir": "ltr"
  },
  {
    "code": "en",
    "native": "English",
    "english": "English",
    "flag": "🇺🇸",
    "dir": "ltr"
  },
  {
    "code": "pt",
    "native": "Português",
    "english": "Portuguese",
    "flag": "🇧🇷",
    "dir": "ltr"
  },
  {
    "code": "fr",
    "native": "Français",
    "english": "French",
    "flag": "🇫🇷",
    "dir": "ltr"
  },
  {
    "code": "de",
    "native": "Deutsch",
    "english": "German",
    "flag": "🇩🇪",
    "dir": "ltr"
  },
  {
    "code": "it",
    "native": "Italiano",
    "english": "Italian",
    "flag": "🇮🇹",
    "dir": "ltr"
  },
  {
    "code": "nl",
    "native": "Nederlands",
    "english": "Dutch",
    "flag": "🇳🇱",
    "dir": "ltr"
  },
  {
    "code": "ca",
    "native": "Català",
    "english": "Catalan",
    "flag": "🏴",
    "dir": "ltr"
  },
  {
    "code": "sv",
    "native": "Svenska",
    "english": "Swedish",
    "flag": "🇸🇪",
    "dir": "ltr"
  },
  {
    "code": "pl",
    "native": "Polski",
    "english": "Polish",
    "flag": "🇵🇱",
    "dir": "ltr"
  },
  {
    "code": "ro",
    "native": "Română",
    "english": "Romanian",
    "flag": "🇷🇴",
    "dir": "ltr"
  },
  {
    "code": "cs",
    "native": "Čeština",
    "english": "Czech",
    "flag": "🇨🇿",
    "dir": "ltr"
  },
  {
    "code": "tr",
    "native": "Türkçe",
    "english": "Turkish",
    "flag": "🇹🇷",
    "dir": "ltr"
  },
  {
    "code": "ru",
    "native": "Русский",
    "english": "Russian",
    "flag": "🇷🇺",
    "dir": "ltr"
  },
  {
    "code": "uk",
    "native": "Українська",
    "english": "Ukrainian",
    "flag": "🇺🇦",
    "dir": "ltr"
  },
  {
    "code": "el",
    "native": "Ελληνικά",
    "english": "Greek",
    "flag": "🇬🇷",
    "dir": "ltr"
  },
  {
    "code": "ar",
    "native": "العربية",
    "english": "Arabic",
    "flag": "🇸🇦",
    "dir": "rtl"
  },
  {
    "code": "he",
    "native": "עברית",
    "english": "Hebrew",
    "flag": "🇮🇱",
    "dir": "rtl"
  },
  {
    "code": "hi",
    "native": "हिन्दी",
    "english": "Hindi",
    "flag": "🇮🇳",
    "dir": "ltr"
  },
  {
    "code": "id",
    "native": "Bahasa Indonesia",
    "english": "Indonesian",
    "flag": "🇮🇩",
    "dir": "ltr"
  },
  {
    "code": "vi",
    "native": "Tiếng Việt",
    "english": "Vietnamese",
    "flag": "🇻🇳",
    "dir": "ltr"
  },
  {
    "code": "zh-CN",
    "native": "简体中文",
    "english": "Chinese (Simplified)",
    "flag": "🇨🇳",
    "dir": "ltr"
  },
  {
    "code": "zh-TW",
    "native": "繁體中文",
    "english": "Chinese (Traditional)",
    "flag": "🇹🇼",
    "dir": "ltr"
  },
  {
    "code": "ja",
    "native": "日本語",
    "english": "Japanese",
    "flag": "🇯🇵",
    "dir": "ltr"
  },
  {
    "code": "ko",
    "native": "한국어",
    "english": "Korean",
    "flag": "🇰🇷",
    "dir": "ltr"
  }
];

export const LOCALE_MAP = Object.fromEntries(SUPPORTED_LOCALES.map((l) => [l.code, l]));

export const DEFAULT_LOCALE = "es";

export function normalizeLocale(raw) {
  if (!raw) return null;
  const clean = String(raw).trim().replace("_", "-");
  if (LOCALE_MAP[clean]) return clean;
  const low = clean.toLowerCase();
  if (low === "zh" || low.startsWith("zh-hans") || low === "zh-sg" || low === "zh-cn") return "zh-CN";
  if (low.startsWith("zh-hant") || low === "zh-tw" || low === "zh-hk" || low === "zh-mo") return "zh-TW";
  const base = low.split("-")[0];
  const exact = SUPPORTED_LOCALES.find((l) => l.code.toLowerCase() === low);
  if (exact) return exact.code;
  const prefix = SUPPORTED_LOCALES.find((l) => l.code.toLowerCase().split("-")[0] === base);
  return prefix ? prefix.code : null;
}

export function detectBrowserLocale() {
  try {
    const prefs = Array.isArray(navigator.languages) && navigator.languages.length
      ? navigator.languages
      : [navigator.language || ""];
    for (const p of prefs) {
      const match = normalizeLocale(p);
      if (match) return match;
    }
  } catch {
    // ignore
  }
  return DEFAULT_LOCALE;
}
