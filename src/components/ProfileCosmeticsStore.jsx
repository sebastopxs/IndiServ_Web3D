/**
 * ProfileCosmeticsStore.jsx — Editor de Perfil Vivo + Tienda Cosmética / Vestidor + Canje de Voucher.
 * 100% desacoplado de los modelados 2D/3D y del motor de diagnóstico.
 * Cero puntos gratuitos farmeables: desbloqueo únicamente vía compra verificada (webhook) o voucher único.
 */

import { useCallback, useEffect, useState } from 'react';
import {
  Sparkles,
  Store,
  UserPen,
  Ticket as TicketIcon,
  CheckCircle2,
  AlertCircle,
  Eye,
  Copy,
  Check,
  ExternalLink,
  Crown,
  ShieldCheck,
  CreditCard,
  RefreshCw,
} from 'lucide-react';
import { callAuthOtp, loadSessionToken } from '../utils/security';
import {
  OPERATOR_STATUSES,
  RARITY_STYLES,
  formatPricePen,
  getThemeStyle,
} from '../utils/cosmetics';

const STORE_CATEGORIES = [
  { id: 'frame', label: 'Accesorios Foto', field: 'equipped_frame' },
  { id: 'overlay', label: 'Accesorios Banner', field: 'equipped_overlay' },
  { id: 'theme', label: 'Temas', field: 'equipped_theme' },
  { id: 'badge', label: 'Insignias', field: 'equipped_badge' },
  { id: 'pro_pass', label: 'Pro Pass', field: null },
];

export default function ProfileCosmeticsStore({
  user,
  onUserUpdated,
  onSessionExpired,
  onPreviewChange,
  onOpenPublicCard,
}) {
  const [activeSubTab, setActiveSubTab] = useState('profile'); // 'profile' | 'store' | 'voucher'
  const [storeCategory, setStoreCategory] = useState('frame');

  // Living Profile form state
  const [nickname, setNickname] = useState(user?.nickname || '');
  const [bio, setBio] = useState(user?.bio || '');
  const [operatorStatus, setOperatorStatus] = useState(user?.operator_status || 'online');
  const [publicEnabled, setPublicEnabled] = useState(Boolean(user?.public_profile_enabled));
  const [publicSlug, setPublicSlug] = useState(user?.public_slug || '');
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveMsg, setSaveMsg] = useState({ type: '', text: '' });
  const [copiedSlug, setCopiedSlug] = useState(false);

  // Store / Inventory state
  const [catalog, setCatalog] = useState([]);
  const [ownedIds, setOwnedIds] = useState(() => new Set(Array.isArray(user?.owned_items) ? user.owned_items : []));
  const [storeLoading, setStoreLoading] = useState(false);
  const [equipBusyId, setEquipBusyId] = useState('');
  const [buyBusyId, setBuyBusyId] = useState('');
  const [pendingCheckout, setPendingCheckout] = useState(null);
  const [storeMsg, setStoreMsg] = useState({ type: '', text: '' });
  const [previewState, setPreviewState] = useState(null);

  // Voucher redeem state
  const [voucherCode, setVoucherCode] = useState('');
  const [voucherBusy, setVoucherBusy] = useState(false);
  const [voucherMsg, setVoucherMsg] = useState({ type: '', text: '' });

  // Admin voucher issuer state (solo rol === 'admin')
  const [adminItemId, setAdminItemId] = useState('frame_cyber_cyan');
  const [adminNote, setAdminNote] = useState('');
  const [adminBusy, setAdminBusy] = useState(false);
  const [adminIssuedCode, setAdminIssuedCode] = useState('');
  const [adminMsg, setAdminMsg] = useState({ type: '', text: '' });

  // Sync form when user profile hydrates from profile_get
  useEffect(() => {
    queueMicrotask(() => {
      setNickname(user?.nickname || '');
      setBio(user?.bio || '');
      setOperatorStatus(user?.operator_status || 'online');
      setPublicEnabled(Boolean(user?.public_profile_enabled));
      setPublicSlug(user?.public_slug || '');
      if (Array.isArray(user?.owned_items)) {
        setOwnedIds(new Set(user.owned_items));
      }
    });
  }, [
    user?.nickname,
    user?.bio,
    user?.operator_status,
    user?.public_profile_enabled,
    user?.public_slug,
    user?.owned_items,
  ]);

  const loadStoreCatalog = useCallback(async () => {
    const saved = loadSessionToken();
    if (!saved) {
      onSessionExpired?.();
      return;
    }
    setStoreLoading(true);
    setStoreMsg({ type: '', text: '' });
    try {
      const res = await callAuthOtp({
        action: 'store_get_catalog',
        session_token: saved.token,
        device_hash: saved.deviceHash,
      });
      if (res?.session_expired) {
        onSessionExpired?.();
        return;
      }
      if (res?.ok) {
        const items = Array.isArray(res.catalog) ? res.catalog : [];
        setCatalog(items);
        if (Array.isArray(res.owned_items)) {
          setOwnedIds(new Set(res.owned_items));
          onUserUpdated?.({
            owned_items: res.owned_items,
            plan_tier: res.plan_tier || user?.plan_tier || 'free',
          });
        }
      } else {
        setStoreMsg({
          type: 'err',
          text: res?.error || res?.error_conexion || 'Catálogo aún no disponible. Aplica la migración SQL de la tienda.',
        });
      }
    } finally {
      setStoreLoading(false);
    }
  }, [onSessionExpired, onUserUpdated, user?.plan_tier]);

  useEffect(() => {
    if ((activeSubTab === 'store' || activeSubTab === 'voucher') && catalog.length === 0) {
      queueMicrotask(() => {
        loadStoreCatalog();
      });
    }
  }, [activeSubTab, catalog.length, loadStoreCatalog]);

  useEffect(() => {
    try {
      const qs = new URLSearchParams(window.location.search);
      const pago = qs.get('pago');
      if (!pago) return;
      queueMicrotask(() => {
        setActiveSubTab('store');
        loadStoreCatalog();
        if (pago === 'ok') {
          setStoreMsg({
            type: 'ok',
            text: '¡Pago confirmado! Tu artículo se está acreditando automáticamente en tu inventario.',
          });
        } else if (pago === 'pendiente') {
          setStoreMsg({
            type: 'ok',
            text: 'Pago en proceso. Apenas Mercado Pago lo apruebe, aparecerá automáticamente en tu vestidor.',
          });
        } else {
          setStoreMsg({
            type: 'err',
            text: 'El pago no se completó o fue cancelado. Puedes intentarlo nuevamente cuando gustes.',
          });
        }
      });
      const cleanUrl = new URL(window.location.href);
      cleanUrl.searchParams.delete('pago');
      cleanUrl.searchParams.delete('item');
      window.history.replaceState({}, '', cleanUrl.toString());
    } catch {
      // noop
    }
  }, [loadStoreCatalog]);

  const handleBuyItem = async (item) => {
    const saved = loadSessionToken();
    if (!saved) {
      onSessionExpired?.();
      return;
    }
    setBuyBusyId(item.item_id);
    setStoreMsg({ type: '', text: '' });
    try {
      const res = await callAuthOtp({
        action: 'store_create_checkout',
        session_token: saved.token,
        device_hash: saved.deviceHash,
        item_id: item.item_id,
      });
      if (res?.session_expired) {
        onSessionExpired?.();
        return;
      }
      if (res?.ok && res?.checkout_url) {
        let safeUrl = '';
        try {
          const parsedUrl = new URL(String(res.checkout_url).trim());
          const host = parsedUrl.hostname.toLowerCase();
          const isAllowedMp =
            parsedUrl.protocol === 'https:' &&
            (host === 'mercadopago.com' ||
              host.endsWith('.mercadopago.com') ||
              host === 'mercadopago.com.pe' ||
              host.endsWith('.mercadopago.com.pe') ||
              host.endsWith('.mercadolibre.com') ||
              host.endsWith('.mercadolibre.com.pe'));
          if (isAllowedMp) safeUrl = parsedUrl.toString();
        } catch {
          safeUrl = '';
        }
        if (!safeUrl) {
          setStoreMsg({
            type: 'err',
            text: 'Enlace de pago bloqueado por seguridad: dominio fuera de lista blanca Mercado Pago.',
          });
          return;
        }
        const label = res.nombre || item.nombre || item.name || item.item_id;
        setPendingCheckout({
          itemName: label,
          url: safeUrl,
          sandbox: Boolean(res.sandbox),
        });
        const popup = window.open(safeUrl, '_blank', 'noopener,noreferrer');
        if (!popup) {
          window.location.href = safeUrl;
        }
      } else {
        setStoreMsg({
          type: 'err',
          text: res?.error || res?.error_conexion || 'No se pudo iniciar el pago en Mercado Pago.',
        });
      }
    } finally {
      setBuyBusyId('');
    }
  };

  const applyPreview = (patch) => {
    setPreviewState((prev) => {
      const next = patch ? { ...(prev || {}), ...patch } : null;
      onPreviewChange?.(next);
      return next;
    });
  };

  const handleSaveLivingProfile = async (e) => {
    e.preventDefault();
    const saved = loadSessionToken();
    if (!saved) {
      onSessionExpired?.();
      return;
    }
    setSaveBusy(true);
    setSaveMsg({ type: '', text: '' });
    try {
      const res = await callAuthOtp({
        action: 'profile_update_live',
        session_token: saved.token,
        device_hash: saved.deviceHash,
        nickname: nickname.trim(),
        bio: bio.trim(),
        operator_status: operatorStatus,
        public_profile_enabled: publicEnabled,
        public_slug: publicSlug.trim().toLowerCase(),
      });
      if (res?.session_expired) {
        onSessionExpired?.();
        return;
      }
      if (res?.ok && res?.profile) {
        onUserUpdated?.({
          nickname: res.profile.nickname,
          bio: res.profile.bio || '',
          operator_status: res.profile.operator_status || 'online',
          public_profile_enabled: Boolean(res.profile.public_profile_enabled),
          public_slug: res.profile.public_slug || null,
        });
        setPublicSlug(res.profile.public_slug || '');
        setSaveMsg({ type: 'ok', text: 'Perfil vivo actualizado y sincronizado en la nube.' });
      } else {
        setSaveMsg({
          type: 'err',
          text: res?.error || res?.error_conexion || 'No se pudo actualizar el perfil.',
        });
      }
    } finally {
      setSaveBusy(false);
    }
  };

  const handleEquipItem = async (item) => {
    const catMeta = STORE_CATEGORIES.find((c) => c.id === item.category);
    if (!catMeta?.field) return;
    const saved = loadSessionToken();
    if (!saved) {
      onSessionExpired?.();
      return;
    }
    setEquipBusyId(item.item_id);
    setStoreMsg({ type: '', text: '' });
    try {
      const res = await callAuthOtp({
        action: 'profile_update_live',
        session_token: saved.token,
        device_hash: saved.deviceHash,
        [catMeta.field]: item.item_id,
      });
      if (res?.session_expired) {
        onSessionExpired?.();
        return;
      }
      if (res?.ok && res?.profile) {
        onUserUpdated?.({
          equipped_frame: res.profile.equipped_frame,
          equipped_overlay: res.profile.equipped_overlay,
          equipped_theme: res.profile.equipped_theme,
          equipped_badge: res.profile.equipped_badge,
        });
        applyPreview(null);
        setStoreMsg({ type: 'ok', text: `Equipado: ${item.nombre || item.name || item.item_id}.` });
      } else {
        setStoreMsg({
          type: 'err',
          text: res?.error || res?.error_conexion || 'No tienes desbloqueado este cosmético.',
        });
      }
    } finally {
      setEquipBusyId('');
    }
  };

  const handleRedeemVoucher = async (e) => {
    e.preventDefault();
    const clean = voucherCode.trim().toUpperCase();
    if (clean.length < 8) {
      setVoucherMsg({ type: 'err', text: 'Ingresa un código de voucher válido (ej. IND-XXXX-XXXX-XXXX-XXXX).' });
      return;
    }
    const saved = loadSessionToken();
    if (!saved) {
      onSessionExpired?.();
      return;
    }
    setVoucherBusy(true);
    setVoucherMsg({ type: '', text: '' });
    try {
      const res = await callAuthOtp({
        action: 'store_redeem_voucher',
        session_token: saved.token,
        device_hash: saved.deviceHash,
        code: clean,
      });
      if (res?.session_expired) {
        onSessionExpired?.();
        return;
      }
      if (res?.ok) {
        setVoucherCode('');
        setVoucherMsg({
          type: 'ok',
          text: `¡Canjeado! Se desbloqueó "${res.nombre || res.item_name || res.item_id}" permanentemente en tu cuenta.`,
        });
        await loadStoreCatalog();
      } else {
        setVoucherMsg({
          type: 'err',
          text: res?.error || res?.error_conexion || 'Código inválido, expirado o ya utilizado.',
        });
      }
    } finally {
      setVoucherBusy(false);
    }
  };

  const handleAdminIssueVoucher = async (e) => {
    e.preventDefault();
    const saved = loadSessionToken();
    if (!saved) return;
    setAdminBusy(true);
    setAdminMsg({ type: '', text: '' });
    setAdminIssuedCode('');
    try {
      const res = await callAuthOtp({
        action: 'admin_issue_voucher',
        session_token: saved.token,
        device_hash: saved.deviceHash,
        item_id: adminItemId,
        note: adminNote.trim(),
        expires_days: 30,
      });
      if (res?.ok && res?.code) {
        setAdminIssuedCode(res.code);
        setAdminNote('');
        setAdminMsg({
          type: 'ok',
          text: `Voucher único emitido para ${res.item_id}. Cópialo ahora (no se almacena en texto plano).`,
        });
      } else {
        setAdminMsg({ type: 'err', text: res?.error || 'No se pudo emitir el voucher.' });
      }
    } finally {
      setAdminBusy(false);
    }
  };

  const publicUrl =
    typeof window !== 'undefined' && user?.public_slug
      ? `${window.location.origin}${window.location.pathname}?operador=${encodeURIComponent(user.public_slug)}`
      : '';

  const handleCopyPublicUrl = async () => {
    if (!publicUrl) return;
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopiedSlug(true);
      setTimeout(() => setCopiedSlug(false), 1800);
    } catch {
      // Fallback silencioso
    }
  };

  const filteredItems = catalog.filter((it) => it.category === storeCategory);
  const currentCategoryField = STORE_CATEGORIES.find((c) => c.id === storeCategory)?.field;
  const paidItems = catalog.filter((it) => Number(it.price_cents || 0) > 0);

  return (
    <section className="instrument-card rounded-2xl overflow-hidden">
      {/* Navegación interna del bloque Perfil Vivo & Tienda */}
      <div className="px-4 py-3 bg-[#101521] border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setActiveSubTab('profile');
              applyPreview(null);
            }}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
              activeSubTab === 'profile'
                ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/40'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <UserPen className="w-3.5 h-3.5" /> Perfil Vivo
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('store')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
              activeSubTab === 'store'
                ? 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <Store className="w-3.5 h-3.5" /> Tienda & Vestidor
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveSubTab('voucher');
              applyPreview(null);
            }}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
              activeSubTab === 'voucher'
                ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <TicketIcon className="w-3.5 h-3.5" /> Canjear Código
          </button>
        </div>

        {previewState && (
          <button
            type="button"
            onClick={() => applyPreview(null)}
            className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-violet-500/20 text-violet-200 border border-violet-400/40 hover:bg-violet-500/30"
          >
            Salir de vista previa
          </button>
        )}
      </div>

      {/* SUBTAB 1: PERFIL VIVO */}
      {activeSubTab === 'profile' && (
        <form onSubmit={handleSaveLivingProfile} className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-slate-300">Nombre / Alias de Operador</span>
              <input
                type="text"
                maxLength={40}
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="Tu alias público"
                className="w-full bg-[#0f172a] border border-slate-700 focus:border-cyan-400 rounded-xl px-3 py-2 text-xs text-white outline-none"
              />
            </label>

            <div className="space-y-1">
              <span className="text-[11px] font-semibold text-slate-300 block">Estado en vivo</span>
              <div className="flex flex-wrap gap-1.5">
                {OPERATOR_STATUSES.map((st) => {
                  const selected = operatorStatus === st.id;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setOperatorStatus(st.id)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 border transition-colors ${
                        selected
                          ? st.pillClass
                          : 'bg-[#0f172a] text-slate-400 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${st.dotClass}`} />
                      {st.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <label className="block space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-300">Biografía / Especialidad</span>
              <span className="text-[10px] font-mono text-slate-500">{bio.length}/160</span>
            </div>
            <textarea
              rows={2}
              maxLength={160}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Ej. Técnico en hardware y optimización de sistemas · Lima, PE"
              className="w-full bg-[#0f172a] border border-slate-700 focus:border-cyan-400 rounded-xl px-3 py-2 text-xs text-white outline-none resize-none"
            />
          </label>

          {/* Tarjeta pública opt-in */}
          <div className="bg-[#101521] border border-slate-800 rounded-xl p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-xs font-semibold text-white">Tarjeta Pública de Operador (Opt-in)</h3>
                <p className="text-[11px] text-slate-400">
                  Muestra solo tu portada, avatar, cosméticos, estado y bio. Nunca expone DNI, correo ni tickets.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={publicEnabled}
                onClick={() => setPublicEnabled((v) => !v)}
                className={`w-11 h-6 rounded-full transition-colors p-0.5 shrink-0 ${
                  publicEnabled ? 'bg-emerald-500' : 'bg-slate-700'
                }`}
              >
                <span
                  className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                    publicEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {publicEnabled && (
              <div className="space-y-2 pt-1 border-t border-slate-800/80">
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-300">Slug público (?operador=tu-alias)</span>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono text-slate-500">@</span>
                    <input
                      type="text"
                      maxLength={32}
                      value={publicSlug}
                      onChange={(e) =>
                        setPublicSlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))
                      }
                      placeholder="mi-alias-pro"
                      className="flex-1 bg-[#090c12] border border-slate-700 focus:border-emerald-400 rounded-lg px-3 py-1.5 text-xs font-mono text-white outline-none"
                    />
                  </div>
                </label>

                {user?.public_profile_enabled && user?.public_slug && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCopyPublicUrl}
                      className="px-2.5 py-1.5 rounded-lg bg-[#161f32] hover:bg-slate-800 border border-slate-700 text-[11px] text-cyan-200 font-medium inline-flex items-center gap-1.5"
                    >
                      {copiedSlug ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedSlug ? 'Enlace copiado' : 'Copiar enlace público'}
                    </button>
                    {onOpenPublicCard && (
                      <button
                        type="button"
                        onClick={() => onOpenPublicCard(user.public_slug)}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-[11px] text-emerald-200 font-medium inline-flex items-center gap-1.5"
                      >
                        <ExternalLink className="w-3.5 h-3.5" /> Ver mi tarjeta
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={saveBusy}
            className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#03160f] font-semibold text-xs disabled:opacity-50"
          >
            {saveBusy ? 'Guardando cambios…' : 'Guardar Perfil Vivo'}
          </button>

          {saveMsg.text && (
            <div
              className={`flex items-start gap-2 text-xs rounded-xl p-2.5 border ${
                saveMsg.type === 'ok'
                  ? 'text-emerald-300 bg-emerald-500/10 border-emerald-500/25'
                  : 'text-rose-300 bg-rose-500/10 border-rose-500/25'
              }`}
            >
              {saveMsg.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{saveMsg.text}</span>
            </div>
          )}
        </form>
      )}

      {/* SUBTAB 2: TIENDA COSMÉTICA Y VESTIDOR */}
      {activeSubTab === 'store' && (
        <div className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-[#101521] border border-slate-800 rounded-xl p-3">
            <div className="space-y-0.5">
              <p className="text-xs font-semibold text-white flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                Personalización Premium de Perfil
              </p>
              <p className="text-[11px] text-slate-400">
                100% visual para tu perfil y tarjeta. Sin puntos gratuitos ni pay-to-win: desbloqueo mediante pago verificado o voucher único.
              </p>
            </div>
            {user?.plan_tier === 'pro' && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-200 border border-amber-400/40 shrink-0">
                <Crown className="w-3.5 h-3.5" /> Plan Pro Activo
              </span>
            )}
          </div>

          {pendingCheckout && (
            <div className="bg-cyan-500/10 border border-cyan-400/40 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2.5">
              <div className="space-y-0.5 min-w-0">
                <p className="text-xs font-semibold text-cyan-200">
                  Pago abierto en Mercado Pago{pendingCheckout.sandbox ? ' (Sandbox)' : ''}: {pendingCheckout.itemName}
                </p>
                <p className="text-[11px] text-slate-300">
                  Paga con Tarjeta o Yape en la pestaña abierta. Al terminar, presiona Verificar Compra para equiparlo al instante.
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <a
                  href={pendingCheckout.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2.5 py-1.5 rounded-lg bg-[#161f32] hover:bg-slate-800 text-cyan-200 border border-slate-700 text-[11px] font-semibold inline-flex items-center gap-1"
                >
                  <ExternalLink className="w-3 h-3" /> Abrir pago
                </a>
                <button
                  type="button"
                  disabled={storeLoading}
                  onClick={() => {
                    loadStoreCatalog();
                    setPendingCheckout(null);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#03160f] text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${storeLoading ? 'animate-spin' : ''}`} /> Verificar Compra
                </button>
              </div>
            </div>
          )}

          {/* Categorías */}
          <div className="flex flex-wrap gap-1.5">
            {STORE_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setStoreCategory(cat.id)}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                  storeCategory === cat.id
                    ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/45'
                    : 'bg-[#0f172a] text-slate-400 border-slate-800 hover:text-slate-200'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          {storeLoading && catalog.length === 0 ? (
            <p className="text-xs text-slate-400 text-center py-6">Cargando catálogo de cosméticos…</p>
          ) : filteredItems.length === 0 ? (
            <p className="text-xs text-slate-400 text-center py-6">
              No hay elementos disponibles en esta categoría.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {filteredItems.map((item) => {
                const isFree = Number(item.price_cents || 0) === 0;
                const isOwned = isFree || ownedIds.has(item.item_id) || (item.category === 'pro_pass' && user?.plan_tier === 'pro');
                const isEquipped =
                  currentCategoryField && user?.[currentCategoryField] === item.item_id;
                const isPreviewing =
                  currentCategoryField && previewState?.[currentCategoryField] === item.item_id;
                const rarity = RARITY_STYLES[item.rarity] || RARITY_STYLES.common;
                const themeSwatch = item.category === 'theme' ? getThemeStyle(item.item_id).swatch : null;

                return (
                  <div
                    key={item.item_id}
                    className={`rounded-xl p-3.5 bg-[#101521] border transition-colors flex flex-col justify-between gap-3 ${
                      isEquipped
                        ? 'border-emerald-500/50'
                        : isPreviewing
                        ? 'border-violet-400/60'
                        : 'border-slate-800'
                    }`}
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {themeSwatch && (
                            <span
                              className="w-3.5 h-3.5 rounded-full shrink-0 border border-white/25"
                              style={{ backgroundColor: themeSwatch }}
                            />
                          )}
                          <h4 className="text-xs font-semibold text-white truncate">{item.nombre || item.name || item.item_id}</h4>
                        </div>
                        <span className={`text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded border shrink-0 ${rarity.badgeClass}`}>
                          {rarity.label}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 leading-relaxed">{item.descripcion || item.description || ''}</p>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
                      <span className="text-xs font-mono font-semibold text-amber-300">
                        {isOwned ? (isFree ? 'Incluido' : 'Desbloqueado') : formatPricePen(item.price_cents, item.currency)}
                      </span>

                      <div className="flex items-center gap-1.5">
                        {currentCategoryField && (
                          <button
                            type="button"
                            onClick={() =>
                              applyPreview(
                                isPreviewing ? null : { [currentCategoryField]: item.item_id }
                              )
                            }
                            className="px-2 py-1 rounded-lg bg-[#172033] hover:bg-slate-700 text-slate-200 border border-slate-700 text-[11px] inline-flex items-center gap-1"
                            title="Vista previa en tu tarjeta"
                          >
                            <Eye className="w-3 h-3" /> {isPreviewing ? 'Quitar' : 'Probar'}
                          </button>
                        )}

                        {item.category === 'pro_pass' ? (
                          isOwned ? (
                            <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/35 text-[11px] font-semibold">
                              Activo
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={buyBusyId === item.item_id}
                              onClick={() => handleBuyItem(item)}
                              className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#1c1303] text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50"
                            >
                              <CreditCard className="w-3 h-3" /> {buyBusyId === item.item_id ? 'Abriendo…' : 'Comprar'}
                            </button>
                          )
                        ) : isOwned ? (
                          <button
                            type="button"
                            disabled={isEquipped || equipBusyId === item.item_id}
                            onClick={() => handleEquipItem(item)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold disabled:opacity-60 ${
                              isEquipped
                                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
                                : 'bg-emerald-500 hover:bg-emerald-400 text-[#03160f]'
                            }`}
                          >
                            {isEquipped ? 'Equipado' : equipBusyId === item.item_id ? '…' : 'Equipar'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={buyBusyId === item.item_id}
                            onClick={() => handleBuyItem(item)}
                            className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#1c1303] text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50"
                          >
                            <CreditCard className="w-3 h-3" /> {buyBusyId === item.item_id ? 'Abriendo…' : 'Comprar'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {storeMsg.text && (
            <div
              className={`flex items-start gap-2 text-xs rounded-xl p-2.5 border ${
                storeMsg.type === 'ok'
                  ? 'text-emerald-300 bg-emerald-500/10 border-emerald-500/25'
                  : 'text-rose-300 bg-rose-500/10 border-rose-500/25'
              }`}
            >
              {storeMsg.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{storeMsg.text}</span>
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 3: CANJE DE VOUCHER (+ EMISIÓN ADMIN) */}
      {activeSubTab === 'voucher' && (
        <div className="p-5 space-y-4">
          <form onSubmit={handleRedeemVoucher} className="space-y-3">
            <div>
              <h3 className="text-xs font-semibold text-white">Canjear Código de Compra o Voucher</h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Si compraste un cosmético o el Pro Specialist Pass mediante pago directo (Yape/Plin/Culqi/Stripe), ingresa tu código único de activación.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={voucherCode}
                onChange={(e) => setVoucherCode(e.target.value.toUpperCase())}
                placeholder="IND-XXXX-XXXX-XXXX-XXXX"
                className="flex-1 bg-[#0f172a] border border-slate-700 focus:border-emerald-400 rounded-xl px-3 py-2 text-xs font-mono text-white uppercase outline-none"
              />
              <button
                type="submit"
                disabled={voucherBusy}
                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#03160f] font-semibold text-xs shrink-0 disabled:opacity-50"
              >
                {voucherBusy ? 'Validando…' : 'Canjear Código'}
              </button>
            </div>
          </form>

          {voucherMsg.text && (
            <div
              className={`flex items-start gap-2 text-xs rounded-xl p-2.5 border ${
                voucherMsg.type === 'ok'
                  ? 'text-emerald-300 bg-emerald-500/10 border-emerald-500/25'
                  : 'text-rose-300 bg-rose-500/10 border-rose-500/25'
              }`}
            >
              {voucherMsg.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{voucherMsg.text}</span>
            </div>
          )}

          {/* Panel exclusivo de Administrador para emitir códigos tras venta verificada */}
          {String(user?.rol || '').toLowerCase() === 'admin' && (
            <form
              onSubmit={handleAdminIssueVoucher}
              className="bg-[#101521] border border-amber-500/35 rounded-xl p-4 space-y-3"
            >
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-amber-300" />
                <h4 className="text-xs font-semibold text-amber-200">
                  Consola Admin · Emitir Voucher de Un Solo Uso
                </h4>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <select
                  value={adminItemId}
                  onChange={(e) => setAdminItemId(e.target.value)}
                  className="bg-[#090c12] border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white outline-none"
                >
                  {(paidItems.length > 0
                    ? paidItems
                    : [{ item_id: 'frame_cyber_cyan', nombre: 'Marco Cyber Cyan' }]
                  ).map((it) => (
                    <option key={it.item_id} value={it.item_id}>
                      {it.nombre || it.name || it.item_id} ({formatPricePen(it.price_cents, it.currency)})
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  maxLength={120}
                  value={adminNote}
                  onChange={(e) => setAdminNote(e.target.value)}
                  placeholder="Referencia de pago (ej. Yape #4821)"
                  className="bg-[#090c12] border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={adminBusy}
                className="w-full py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#1c1303] font-semibold text-xs disabled:opacity-50"
              >
                {adminBusy ? 'Generando código criptográfico…' : 'Generar Voucher Único'}
              </button>

              {adminIssuedCode && (
                <div className="bg-[#090c12] border border-emerald-500/40 rounded-lg p-3 flex items-center justify-between gap-2">
                  <code className="text-xs font-mono text-emerald-300 select-all">{adminIssuedCode}</code>
                  <button
                    type="button"
                    onClick={() => navigator.clipboard?.writeText(adminIssuedCode).catch(() => {})}
                    className="px-2.5 py-1 rounded bg-emerald-500/15 text-emerald-200 text-[11px] font-semibold"
                  >
                    Copiar
                  </button>
                </div>
              )}

              {adminMsg.text && (
                <p className={`text-[11px] ${adminMsg.type === 'ok' ? 'text-emerald-300' : 'text-rose-300'}`}>
                  {adminMsg.text}
                </p>
              )}
            </form>
          )}
        </div>
      )}
    </section>
  );
}
