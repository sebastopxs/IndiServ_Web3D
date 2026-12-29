/**
 * PublicOperatorCard.jsx — Tarjeta Pública de Operador (?operador=<slug>).
 * Independiente de modelados 2D/3D y tickets privados.
 * Expone SOLO identidad visual opt-in (nunca DNI, correo, device_hash ni hardware).
 */

import { useEffect, useState } from 'react';
import { ArrowLeft, BadgeCheck, Sparkles, Shield, AlertCircle } from 'lucide-react';
import { callAuthOtp } from '../utils/security';
import {
  getBadgeStyle,
  getStatusStyle,
  getThemeStyle,
} from '../utils/cosmetics';
import { AvatarWithCosmetic, BannerOverlayEffect } from './CosmeticVisuals';
import { useI18n } from '../i18n/context';

export default function PublicOperatorCard({ slug, onClose }) {
  const { t } = useI18n();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [profile, setProfile] = useState(null);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setLoading(true);
      setError('');
    });
    callAuthOtp({
      action: 'public_profile_get',
      slug: String(slug || '').trim().toLowerCase(),
    })
      .then((res) => {
        if (!active) return;
        if (res?.ok && res?.profile) {
          setProfile(res.profile);
        } else {
          setProfile(null);
          setError(res?.error || res?.error_conexion || 'Este perfil público no existe o no está habilitado.');
        }
      })
      .catch(() => {
        if (active) setError('No se pudo consultar el perfil público.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [slug]);

  const theme = getThemeStyle(profile?.equipped_theme);
  const status = getStatusStyle(profile?.operator_status);
  const badge = getBadgeStyle(profile?.equipped_badge);
  const initials = String(profile?.nickname || 'OP').trim().slice(0, 2).toUpperCase();

  return (
    <div className="min-h-screen w-full bg-[#090c12] text-slate-100 flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md space-y-4 view-enter">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-300 hover:text-white bg-[#131b2c] border border-slate-700/80 px-3 py-1.5 rounded-xl"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Ir a IndiServ Analytica
          </button>
          <span className="text-[10px] font-mono uppercase tracking-[0.2em] text-slate-400">
            {t('acc.pubHeader')}
          </span>
        </div>

        {loading ? (
          <div className="instrument-card rounded-2xl p-8 flex flex-col items-center justify-center gap-3">
            <div className="w-7 h-7 border-2 border-cyan-400 border-t-transparent rounded-full animate-spin" />
            <p className="text-xs text-slate-400">{t('acc.pubLoading', { slug })}</p>
          </div>
        ) : error || !profile ? (
          <div className="instrument-card rounded-2xl p-6 text-center space-y-3 border border-rose-500/30">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-500/12 border border-rose-500/30 flex items-center justify-center">
              <AlertCircle className="w-6 h-6 text-rose-400" />
            </div>
            <h1 className="text-base font-semibold text-white">{t('acc.pubUnavail')}</h1>
            <p className="text-xs text-slate-400 leading-relaxed">{error}</p>
          </div>
        ) : (
          <article className={`instrument-card rounded-2xl overflow-hidden border ${theme.cardBorder}`}>
            <div className={`relative h-36 w-full overflow-hidden bg-gradient-to-br ${theme.bannerFallback} border-b border-slate-800/80`}>
              {profile.banner_data ? (
                <img
                  src={profile.banner_data}
                  alt="Portada del operador"
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center">
                  <span className="text-[11px] font-mono uppercase tracking-[0.22em] text-cyan-200/45 select-none">
                    IndiServ Analytica
                  </span>
                </div>
              )}
              <BannerOverlayEffect overlayId={profile.equipped_overlay} />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-[#0d131f]/90 to-transparent" />
            </div>

            <div className="p-5 pt-0 space-y-4">
              <div className="flex items-end gap-4 -mt-10 relative z-10">
                <AvatarWithCosmetic
                  avatarData={profile.avatar_data}
                  initials={initials}
                  alt={profile.nickname}
                  frameId={profile.equipped_frame}
                />

                <div className="min-w-0 pt-11 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <h1 className="text-lg font-bold text-white truncate">{profile.nickname}</h1>
                    {profile.plan_tier === 'pro' && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-200 border border-amber-400/40">
                        <BadgeCheck className="w-3 h-3 text-amber-300" /> PRO
                      </span>
                    )}
                  </div>
                  <p className={`text-xs font-mono ${theme.accentText}`}>@{profile.public_slug}</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-full border ${status.pillClass}`}>
                  <span className={`w-2 h-2 rounded-full ${status.dotClass}`} />
                  {status.label}
                </span>
                {badge && (
                  <span className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-full border ${badge.className}`}>
                    <Sparkles className="w-3 h-3" /> {badge.label}
                  </span>
                )}
              </div>

              {profile.bio ? (
                <p className="text-xs text-slate-200 leading-relaxed bg-[#101521] border border-slate-800/90 rounded-xl p-3.5">
                  {profile.bio}
                </p>
              ) : (
                <p className="text-xs text-slate-400 italic bg-[#101521] border border-slate-800/80 rounded-xl p-3">
                  Operador verificado en IndiServ Analytica.
                </p>
              )}

              <div className="flex items-center gap-2 text-[10px] text-slate-500 pt-1 border-t border-slate-800/70">
                <Shield className="w-3.5 h-3.5 text-emerald-400/80 shrink-0" />
                <span>{t('acc.pubFooter')}</span>
              </div>
            </div>
          </article>
        )}
      </div>
    </div>
  );
}
