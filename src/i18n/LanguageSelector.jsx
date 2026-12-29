import { useCallback, useEffect, useMemo, useState } from "react";
import { Globe, Check, Search, X } from "lucide-react";
import { useI18n } from "./context";

export default function LanguageSelector({ compact = false, iconOnly = false, externalOpen = false, onExternalClose }) {
  const { locale, localeMeta, locales, setLocale, t } = useI18n();
  const [internalOpen, setInternalOpen] = useState(false);
  const [search, setSearch] = useState("");
  const open = internalOpen || externalOpen;

  const closeModal = useCallback(() => {
    setInternalOpen(false);
    setSearch("");
    onExternalClose?.();
  }, [onExternalClose]);

  const openModal = useCallback(() => {
    setSearch("");
    setInternalOpen(true);
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") closeModal();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, closeModal]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return locales;
    return locales.filter(
      (l) =>
        l.native.toLowerCase().includes(q) ||
        l.english.toLowerCase().includes(q) ||
        l.code.toLowerCase().includes(q)
    );
  }, [locales, search]);

  return (
    <>
      {!externalOpen && (
        <button
          type="button"
          onClick={openModal}
          title={t("lang.selectTitle")}
          aria-label={t("lang.selectTitle")}
          className={
            compact
              ? "inline-flex items-center gap-1 h-8 px-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.12] text-[11px] font-semibold text-slate-100 cursor-pointer shrink-0"
              : "inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-[var(--card,#141b2a)] hover:bg-[var(--card-alt,#1b2433)] border border-[var(--border-strong,rgba(255,255,255,0.14))] text-[11.5px] font-semibold text-[var(--text,#f1f5f9)] cursor-pointer shrink-0"
          }
        >
          <Globe className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          {!iconOnly && <span className="uppercase">{localeMeta.code}</span>}
        </button>
      )}

      {open && (
        <div
          className="fixed inset-0 z-[1100] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={closeModal}
        >
          <div
            className="w-full max-w-xl rounded-2xl bg-[#101624] border border-slate-700/90 shadow-2xl overflow-hidden text-slate-100"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3.5 border-b border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Globe className="w-4 h-4 text-cyan-400 shrink-0" />
                <div>
                  <h3 className="text-sm font-bold leading-tight">{t("lang.selectTitle")}</h3>
                  <p className="text-[11px] text-slate-400">
                    {t("lang.countLabel", { count: locales.length })}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeModal}
                className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
                aria-label={t("common.close")}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 border-b border-slate-800/80">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
                <input
                  autoFocus
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("lang.searchPlaceholder")}
                  className="w-full bg-[#090d16] border border-slate-700 focus:border-cyan-400 rounded-xl ps-9 pe-3 py-2 text-xs text-white outline-none"
                />
              </div>
            </div>

            <div className="max-h-[360px] overflow-y-auto p-2.5 grid grid-cols-2 sm:grid-cols-3 gap-1.5">
              {filtered.length === 0 ? (
                <div className="col-span-full py-8 text-center text-xs text-slate-400">
                  {t("lang.empty")}
                </div>
              ) : (
                filtered.map((item) => {
                  const active = item.code === locale;
                  return (
                    <button
                      key={item.code}
                      type="button"
                      onClick={() => {
                        setLocale(item.code);
                        closeModal();
                      }}
                      className={`p-2.5 rounded-xl border text-start transition-colors cursor-pointer flex items-center justify-between gap-1.5 ${
                        active
                          ? "bg-cyan-500/15 border-cyan-400/50 text-white"
                          : "bg-[#0c1220] border-slate-800 text-slate-300 hover:border-slate-600 hover:text-white"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">
                          <span className="me-1.5">{item.flag}</span>
                          {item.native}
                        </div>
                        <div className="text-[10px] text-slate-400 truncate mt-0.5">
                          {item.english} · {item.code}
                          {item.dir === "rtl" ? " · RTL" : ""}
                        </div>
                      </div>
                      {active && <Check className="w-3.5 h-3.5 text-cyan-300 shrink-0" />}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
