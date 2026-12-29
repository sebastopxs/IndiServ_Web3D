/**
 * AppUpdateModal.jsx — Modal bloqueante de actualización obligatoria para Android APK (SHA-256)
 * y detección de nueva versión Web en Vercel (/version.json).
 * Fail-open offline: si no hay conexión a internet, nunca bloquea el uso.
 */

import { useEffect, useState } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Download, RefreshCw, ShieldCheck } from 'lucide-react';
import { useI18n } from '../i18n/context';

const AppUpdater = registerPlugin('AppUpdater');

/* global __INDISERV_BUILD_ID__ */
const CURRENT_WEB_BUILD = typeof __INDISERV_BUILD_ID__ === 'string' ? __INDISERV_BUILD_ID__ : '';

export default function AppUpdateModal() {
  const { t } = useI18n();
  const [androidUpdate, setAndroidUpdate] = useState(null);
  const [webUpdateAvailable, setWebUpdateAvailable] = useState(false);
  const [progress, setProgress] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    let progressHandle = null;

    if (Capacitor.isNativePlatform()) {
      AppUpdater.addListener('updateProgress', (ev) => {
        if (alive && ev) setProgress(ev);
      })
        .then((h) => {
          progressHandle = h;
        })
        .catch(() => {});

      AppUpdater.checkUpdate({})
        .then((res) => {
          if (!alive || !res) return;
          if (res.ok && res.updateAvailable && res.mandatory) {
            setAndroidUpdate(res);
          }
        })
        .catch(() => {});
    } else if (CURRENT_WEB_BUILD && typeof window !== 'undefined' && window.location.protocol === 'https:') {
      const checkWeb = () => {
        fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' })
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (!alive || !data?.buildId) return;
            if (String(data.buildId) !== CURRENT_WEB_BUILD) {
              setWebUpdateAvailable(true);
            }
          })
          .catch(() => {});
      };
      const timer = setInterval(checkWeb, 10 * 60 * 1000);
      return () => {
        alive = false;
        clearInterval(timer);
      };
    }

    return () => {
      alive = false;
      if (progressHandle && typeof progressHandle.remove === 'function') {
        progressHandle.remove().catch(() => {});
      }
    };
  }, []);

  async function handleAndroidInstall() {
    if (!androidUpdate) return;
    setError('');
    setBusy(true);
    setProgress({ stage: 'downloading', pct: 2, downloadedMb: 0, totalMb: 0 });
    try {
      const res = await AppUpdater.downloadAndInstallApk({
        url: androidUpdate.apkUrl,
        sha256: androidUpdate.sha256,
      });
      if (!res?.ok) {
        setError(res?.error || 'No se pudo descargar o verificar la actualización.');
      }
    } catch (err) {
      setError(err?.message || 'Error inesperado durante la actualización.');
    } finally {
      setBusy(false);
    }
  }

  if (androidUpdate) {
    return (
      <div className="fixed inset-0 z-[1000] bg-black/85 backdrop-blur-md flex items-center justify-center p-5">
        <div className="w-full max-w-md rounded-2xl bg-[#0f1624] border border-cyan-400/40 shadow-2xl p-6 space-y-4 text-slate-100">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-cyan-500/15 border border-cyan-400/35 flex items-center justify-center shrink-0">
              <Download className="w-5 h-5 text-cyan-300" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-bold text-white">{t('update.mandatoryTitle')}</h2>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-cyan-500/15 border border-cyan-400/30 text-cyan-300">
                  v{androidUpdate.latestVersionName || androidUpdate.latestVersionCode}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1">
                {t('update.mandatorySubtitle', {
                  current: androidUpdate.currentVersionName,
                  latest: androidUpdate.latestVersionName || androidUpdate.latestVersionCode,
                })}
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-[#090d16] border border-slate-800 p-3.5 text-xs text-slate-300 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
              <ShieldCheck className="w-3.5 h-3.5" /> {t('update.verifiedSha')}
            </div>
            <p className="leading-relaxed">{androidUpdate.notes || t('update.defaultNotes')}</p>
          </div>

          {progress && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-300">
                  {progress.stage === 'verifying'
                    ? t('update.stageVerifying')
                    : progress.stage === 'installing'
                    ? t('update.stageInstalling')
                    : t('update.stageDownloading')}
                </span>
                <span className="font-mono font-bold text-cyan-300">
                  {progress.pct || 0}%
                  {progress.totalMb > 0 ? ` (${progress.downloadedMb}/${progress.totalMb} MB)` : ''}
                </span>
              </div>
              <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-[width] duration-200"
                  style={{ width: `${Math.max(2, Math.min(100, Number(progress.pct || 0)))}%` }}
                />
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-lg bg-rose-500/15 border border-rose-500/40 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={handleAndroidInstall}
            className="w-full py-3 px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 text-slate-950 font-bold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <Download className="w-4 h-4" />
            {busy ? t('update.updatingBtn') : error ? t('update.retryBtn') : t('update.acceptBtn')}
          </button>
        </div>
      </div>
    );
  }

  if (webUpdateAvailable) {
    return (
      <div className="fixed inset-0 z-[1000] bg-black/80 backdrop-blur-md flex items-center justify-center p-5">
        <div className="w-full max-w-sm rounded-2xl bg-[#0f1624] border border-cyan-400/40 shadow-2xl p-6 space-y-4 text-slate-100 text-center">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-cyan-500/15 border border-cyan-400/35 flex items-center justify-center">
            <RefreshCw className="w-6 h-6 text-cyan-300" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-bold text-white">{t('update.webTitle')}</h2>
            <p className="text-xs text-slate-400">
              {t('update.webSubtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="w-full py-2.5 px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" /> {t('update.acceptBtn')}
          </button>
        </div>
      </div>
    );
  }

  return null;
}
