/**
 * TicketLookupBar.jsx — Centro de Flota y Reportes Privados por Cuenta.
 * Permite buscar por ID, filtrar por tipo/errores, ordenar a elección del usuario y agrupar por Fecha o Dispositivo.
 */

import { useEffect, useState, useCallback, useMemo } from 'react';
import {
  isHoneyTicket,
  triggerHoneytokenAlert,
  fetchHoneytokenAlerts,
  loadSessionToken,
  callAuthOtp,
} from '../utils/security';
import {
  Search, Laptop, Monitor, Smartphone, ArrowRight, RefreshCw, Lock, LogIn,
  ShieldAlert, Calendar, Layers, ArrowUpDown, AlertTriangle, Filter, CheckCircle2,
  GitCompareArrows, X, BarChart3, QrCode, Link2,
} from 'lucide-react';
import { compareTickets, computeFleetAnalytics } from '../utils/upgradeAndCompare';
import { useI18n } from '../i18n/context';

function parseQrOrTicketInput(rawInput) {
  const cleaned = String(rawInput || '').trim();
  if (!cleaned) return { ticketId: '', shareToken: '' };
  try {
    if (/^https?:\/\//i.test(cleaned) || cleaned.includes('ticket=')) {
      const normalized = /^https?:\/\//i.test(cleaned)
        ? cleaned
        : `https://indiserv.local/${cleaned.replace(/^\/+/, '')}`;
      const u = new URL(normalized);
      const hashParams = new URLSearchParams(String(u.hash || '').replace(/^#/, ''));
      const ticketId = (u.searchParams.get('ticket') || '').trim();
      const shareToken = (hashParams.get('st') || u.searchParams.get('st') || '').trim();
      if (ticketId) return { ticketId, shareToken };
    }
  } catch {
    // Fallback a ID directo
  }
  return { ticketId: cleaned, shareToken: '' };
}

function classifyDevice(item) {
  const specs = item.specs_json || {};
  const explicitTipo = String(specs.tipo_equipo || item.tipo_equipo || '')
    .trim()
    .toLowerCase();
  if (explicitTipo === 'phone' || explicitTipo === 'smartphone' || explicitTipo === 'tablet' || explicitTipo === 'mobile') {
    return 'phone';
  }
  if (explicitTipo === 'desktop' || explicitTipo === 'laptop') {
    return explicitTipo;
  }
  if (
    /laptop|notebook|lnvnb|thinkpad|ideapad|macbook|zenbook|vivobook|7735hs|7435hs/i.test(
      `${item.placa_base || ''} ${item.cpu || ''}`
    )
  ) {
    return 'laptop';
  }
  return 'desktop';
}

function getDeviceModelName(item) {
  const specs = item.specs_json || {};
  if (specs.modelo_comercial) return String(specs.modelo_comercial).trim();
  const pb = String(item.placa_base || '').trim();
  if (pb) return pb.replace(/\s*\(Placa\s+[^)]+\)\s*$/i, '').trim() || pb;
  return String(item.cpu || 'Equipo sin modelo').slice(0, 40);
}

function getDateGroupLabel(isoDate) {
  if (!isoDate) return 'Sin fecha registrada';
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return 'Sin fecha registrada';

  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startItem = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diffDays = Math.round((startToday - startItem) / 86_400_000);

  const exactStr = d.toLocaleDateString('es-ES', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  if (diffDays === 0) return `Hoy · ${exactStr}`;
  if (diffDays === 1) return `Ayer · ${exactStr}`;
  return exactStr.charAt(0).toUpperCase() + exactStr.slice(1);
}

function getDateKey(isoDate) {
  if (!isoDate) return '0000-00-00';
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return '0000-00-00';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function TicketLookupBar({ user, onSelectTicket, onRequestLogin, initialPairedTicket = null }) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [filterText, setFilterText] = useState('');
  const [deviceFilter, setDeviceFilter] = useState('all'); // 'all' | 'laptop' | 'desktop' | 'phone' | 'alerts'
  const [groupBy, setGroupBy] = useState('date'); // 'date' | 'device' | 'none'
  const [sortBy, setSortBy] = useState('date_desc'); // 'date_desc' | 'date_asc' | 'health_asc' | 'health_desc' | 'model_asc'

  const [recent, setRecent] = useState([]);
  const [loading, setLoading] = useState(false);
  const [showHoneyAlerts, setShowHoneyAlerts] = useState(false);
  const [honeyAlerts, setHoneyAlerts] = useState([]);
  const [loadingAlerts, setLoadingAlerts] = useState(false);
  const [compareMode, setCompareMode] = useState(false);
  const [compareIds, setCompareIds] = useState([]);
  const [showCompareModal, setShowCompareModal] = useState(false);

  // Emparejamiento PC -> Móvil por QR o enlace compartido
  const [showPairPanel, setShowPairPanel] = useState(false);
  const [pairInput, setPairInput] = useState('');
  const [pairLoading, setPairLoading] = useState(false);
  const [pairError, setPairError] = useState('');
  const [manualPairedTicket, setManualPairedTicket] = useState(null);
  const [dismissedInitialId, setDismissedInitialId] = useState(null);

  const pairedTicket =
    manualPairedTicket ||
    (initialPairedTicket?.id_ticket && initialPairedTicket.id_ticket !== dismissedInitialId
      ? initialPairedTicket
      : null);

  const ownerDni = user?.dni ? String(user.dni).trim() : '';

  const fetchMyTickets = useCallback(async () => {
    if (!ownerDni) {
      setRecent([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const saved = loadSessionToken();
      if (!saved) {
        setRecent([]);
        return;
      }
      const res = await callAuthOtp({
        action: 'tickets_list',
        session_token: saved.token,
        device_hash: saved.deviceHash,
        limit: 120,
      });
      if (!res?.ok) {
        console.warn('[TicketLookupBar] Error consultando tickets privados:', res?.error || res?.error_conexion);
        setRecent([]);
      } else {
        setRecent(Array.isArray(res.tickets) ? res.tickets : []);
      }
    } catch {
      setRecent([]);
    } finally {
      setLoading(false);
    }
  }, [ownerDni]);

  useEffect(() => {
    queueMicrotask(() => {
      fetchMyTickets();
    });
  }, [fetchMyTickets]);

  const handleSubmit = (e) => {
    e.preventDefault();
    const { ticketId, shareToken } = parseQrOrTicketInput(query);
    if (!ticketId) return;
    if (isHoneyTicket(ticketId)) {
      triggerHoneytokenAlert(
        'TICKET_SENUELO_BUSCADOR',
        `Intento de consulta manual sobre ticket trampa o payload '${ticketId.slice(0, 80)}'`
      );
    }
    onSelectTicket(ticketId, shareToken);
  };

  const handlePairPcSubmit = async (e) => {
    e.preventDefault();
    const { ticketId, shareToken } = parseQrOrTicketInput(pairInput);
    if (!ticketId) return;
    setPairLoading(true);
    setPairError('');
    try {
      const saved = loadSessionToken();
      const res = await callAuthOtp({
        action: 'ticket_get_public',
        ticket_id: ticketId,
        ...(shareToken ? { share_token: shareToken } : {}),
        ...(saved ? { session_token: saved.token, device_hash: saved.deviceHash } : {}),
      });
      if (!res?.ok || !res?.ticket) {
        setPairError(res?.error || 'No se pudo emparejar ese ticket. Verifica el enlace QR del PC.');
      } else {
        const t = { ...res.ticket, share_token: res.ticket.share_token || shareToken || null };
        setManualPairedTicket(t);
        setPairInput('');
        setShowPairPanel(false);
      }
    } catch {
      setPairError('Error de conexión al emparejar el PC.');
    } finally {
      setPairLoading(false);
    }
  };

  const handleToggleHoneyAlerts = async () => {
    const next = !showHoneyAlerts;
    setShowHoneyAlerts(next);
    if (next) {
      setLoadingAlerts(true);
      const list = await fetchHoneytokenAlerts(20);
      setHoneyAlerts(list);
      setLoadingAlerts(false);
    }
  };

  // Estadísticas globales de flota (para gestionar 30+ PCs, Laptops y Teléfonos)
  const fleetStats = useMemo(() => {
    const uniqueDevices = new Set();
    let alertCount = 0;
    let totalHealth = 0;
    for (const item of recent) {
      uniqueDevices.add(`${classifyDevice(item)}::${getDeviceModelName(item).toLowerCase()}`);
      const score = Number(item.health_score ?? 100);
      const errs = Array.isArray(item.specs_json?.errores_detectados) ? item.specs_json.errores_detectados.length : 0;
      if (score < 80 || errs > 0) alertCount += 1;
      totalHealth += score;
    }
    return {
      totalReports: recent.length,
      uniqueDevices: uniqueDevices.size,
      alertCount,
      avgHealth: recent.length > 0 ? Math.round(totalHealth / recent.length) : 100,
    };
  }, [recent]);

  const fleetAnalytics = useMemo(
    () => computeFleetAnalytics(recent, classifyDevice),
    [recent]
  );

  const comparisonResult = useMemo(() => {
    if (compareIds.length !== 2) return null;
    const pool = pairedTicket ? [pairedTicket, ...recent] : recent;
    const t1 = pool.find((r) => r.id_ticket === compareIds[0]);
    const t2 = pool.find((r) => r.id_ticket === compareIds[1]);
    return t1 && t2 ? compareTickets(t1, t2) : null;
  }, [compareIds, recent, pairedTicket]);

  const toggleCompareTicket = (ticketId) => {
    setCompareIds((prev) => {
      if (prev.includes(ticketId)) return prev.filter((id) => id !== ticketId);
      if (prev.length >= 2) return [prev[1], ticketId];
      return [...prev, ticketId];
    });
  };

  // Filtrar y ordenar según preferencias del usuario
  const processedTickets = useMemo(() => {
    const kw = filterText.trim().toLowerCase();
    const filtered = recent.filter((item) => {
      const kind = classifyDevice(item);
      const score = Number(item.health_score ?? 100);
      const errs = Array.isArray(item.specs_json?.errores_detectados) ? item.specs_json.errores_detectados.length : 0;
      if (deviceFilter === 'laptop' && kind !== 'laptop') return false;
      if (deviceFilter === 'desktop' && kind !== 'desktop') return false;
      if (deviceFilter === 'phone' && kind !== 'phone') return false;
      if (deviceFilter === 'alerts' && score >= 80 && errs === 0) return false;

      if (kw) {
        const hay = `${item.id_ticket || ''} ${getDeviceModelName(item)} ${item.placa_base || ''} ${item.cpu || ''} ${item.diagnostico || ''} ${item.specs_json?.tipo_evento || ''}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });

    const sorted = [...filtered].sort((a, b) => {
      const tA = a.fecha_creacion ? new Date(a.fecha_creacion).getTime() : 0;
      const tB = b.fecha_creacion ? new Date(b.fecha_creacion).getTime() : 0;
      const sA = Number(a.health_score ?? 100);
      const sB = Number(b.health_score ?? 100);
      if (sortBy === 'date_asc') return tA - tB;
      if (sortBy === 'health_asc') return sA - sB || tB - tA;
      if (sortBy === 'health_desc') return sB - sA || tB - tA;
      if (sortBy === 'model_asc') return getDeviceModelName(a).localeCompare(getDeviceModelName(b));
      return tB - tA; // date_desc
    });
    return sorted;
  }, [recent, deviceFilter, filterText, sortBy]);

  // Agrupación dinámica (Por Fecha / Por Dispositivo / Lista Plana)
  const groupedSections = useMemo(() => {
    if (groupBy === 'none') {
      return [{ key: 'all', title: null, items: processedTickets }];
    }
    const map = new Map();
    for (const item of processedTickets) {
      const key =
        groupBy === 'date'
          ? getDateKey(item.fecha_creacion)
          : `${classifyDevice(item)}::${getDeviceModelName(item)}`;
      const title =
        groupBy === 'date'
          ? getDateGroupLabel(item.fecha_creacion)
          : getDeviceModelName(item);
      if (!map.has(key)) map.set(key, { key, title, items: [] });
      map.get(key).items.push(item);
    }
    return Array.from(map.values());
  }, [processedTickets, groupBy]);

  const maskedDni = ownerDni.length >= 4 ? `••••${ownerDni.slice(-4)}` : ownerDni;

  const renderTicketCard = (item) => {
    const kind = classifyDevice(item);
    const isPhone = kind === 'phone';
    const isLap = kind === 'laptop';
    const evento = item.specs_json?.tipo_evento || 'Diagnóstico';
    const modelName = getDeviceModelName(item);
    const score = Number(item.health_score ?? 100);
    const errs = Array.isArray(item.specs_json?.errores_detectados) ? item.specs_json.errores_detectados : [];
    const soName = item.specs_json?.so?.nombre || (typeof item.specs_json?.so === 'string' ? item.specs_json.so : null);
    const licEstado = item.specs_json?.so?.licencia?.estado || null;

    const fechaFmt = item.fecha_creacion
      ? new Date(item.fecha_creacion).toLocaleString('es-ES', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      : '';

    const scoreColor =
      score >= 80
        ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/25'
        : score >= 55
        ? 'text-amber-300 bg-amber-500/10 border-amber-500/25'
        : 'text-rose-300 bg-rose-500/10 border-rose-500/30';

    const isPicked = compareIds.includes(item.id_ticket);

    return (
      <button
        key={item.id_ticket}
        onClick={() => {
          if (compareMode) {
            toggleCompareTicket(item.id_ticket);
          } else {
            onSelectTicket(item.id_ticket, item.share_token || '');
          }
        }}
        className={`w-full text-left instrument-card hover:bg-[#192235] rounded-xl p-3.5 flex items-center justify-between gap-3 transition-colors ${
          isPicked
            ? 'border-cyan-400/70 bg-cyan-500/[0.08]'
            : 'hover:border-cyan-500/40'
        }`}
      >
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
              isPhone
                ? 'bg-violet-500/15 text-violet-300 border border-violet-500/25'
                : isLap
                ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/25'
                : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/25'
            }`}
          >
            {isPhone ? (
              <Smartphone className="w-4 h-4" />
            ) : isLap ? (
              <Laptop className="w-4 h-4" />
            ) : (
              <Monitor className="w-4 h-4" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-cyan-500/12 text-cyan-300 border border-cyan-500/25">
                {evento}
              </span>
              <span className="text-xs font-mono font-semibold text-white truncate">{item.id_ticket}</span>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                {isPhone ? 'Teléfono' : isLap ? 'Laptop' : 'PC'}
              </span>
              {errs.length > 0 && (
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 inline-flex items-center gap-1">
                  <AlertTriangle className="w-2.5 h-2.5" /> {errs.length} alerta{errs.length === 1 ? '' : 's'}
                </span>
              )}
            </div>
            <p className="text-xs font-semibold text-slate-100 truncate mt-1">{modelName}</p>
            <p className="text-[11px] text-slate-400 truncate mt-0.5">
              {item.diagnostico || item.cpu || 'Reporte global de telemetría'}
            </p>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-slate-500 mt-1">
              {fechaFmt && <span className="font-mono text-slate-400">📅 {fechaFmt}</span>}
              {soName && <span>· {soName}</span>}
              {licEstado && <span className="text-emerald-400/80">· {licEstado}</span>}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className={`text-xs font-mono font-bold px-2 py-1 rounded-lg border ${scoreColor}`}>
            {score}/100
          </span>
          <ArrowRight className="w-4 h-4 text-slate-500" />
        </div>
      </button>
    );
  };

  return (
    <div className="h-full w-full overflow-y-auto bg-[#090c12] text-slate-100 p-4 md:p-5 lg:p-6 pb-28 md:pb-24">
      <div className="max-w-3xl md:max-w-none xl:max-w-[1440px] mx-auto space-y-4">
        {/* Buscador directo por ID exacto */}
        <div className="instrument-card rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[10px] uppercase tracking-widest text-emerald-400 font-semibold">
                Centro de Flota y Reportes · Supabase
              </p>
              <h2 className="text-base font-semibold text-white">{t('tickets.title')}</h2>
            </div>
            {ownerDni && (
              <button
                onClick={fetchMyTickets}
                className="p-2 rounded-xl bg-slate-800/90 hover:bg-slate-700 text-slate-300 border border-slate-700/70"
                title="Actualizar mis tickets"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
            )}
          </div>

          <form onSubmit={handleSubmit} className="flex flex-wrap sm:flex-nowrap gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('tickets.searchPlaceholder')}
                className="w-full bg-[#101521] border border-slate-700 focus:border-emerald-400 rounded-xl pl-10 pr-3 py-2.5 text-sm text-white outline-none"
              />
            </div>
            <button
              type="submit"
              className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#03160f] font-semibold text-xs shrink-0"
            >
              {t('tickets.open3d')}
            </button>
            <button
              type="button"
              onClick={() => setShowPairPanel((v) => !v)}
              className={`px-3.5 py-2.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 ${
                showPairPanel
                  ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/50'
                  : 'bg-[#101521] text-cyan-300 border-slate-700 hover:border-cyan-400/50'
              }`}
            >
              <QrCode className="w-4 h-4" /> {t('tickets.pairPc')}
            </button>
          </form>

          {showPairPanel && (
            <form
              onSubmit={handlePairPcSubmit}
              className="rounded-xl bg-[#0c1220] border border-cyan-500/30 p-3 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-cyan-200 flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5" /> {t('tickets.pairTitle')}
                </span>
                <button
                  type="button"
                  onClick={() => setShowPairPanel(false)}
                  className="text-slate-400 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={pairInput}
                  onChange={(e) => setPairInput(e.target.value)}
                  placeholder="https://indiserv-web3d.vercel.app/?ticket=...#st=..."
                  className="flex-1 bg-[#101521] border border-slate-700 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-white outline-none"
                />
                <button
                  type="submit"
                  disabled={pairLoading || !pairInput.trim()}
                  className="px-3.5 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-[#04141d] font-bold text-xs shrink-0"
                >
                  {pairLoading ? 'Vinculando…' : 'Vincular'}
                </button>
              </div>
              {pairError && <p className="text-[11px] text-rose-300">{pairError}</p>}
            </form>
          )}

          {pairedTicket && (
            <div className="rounded-xl bg-cyan-500/10 border border-cyan-500/35 p-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-200 border border-cyan-400/35">
                    PC Emparejado vía QR
                  </span>
                  <span className="text-xs font-mono font-bold text-white">{pairedTicket.id_ticket}</span>
                  <span className="text-xs font-mono text-emerald-300 font-bold">
                    {Number(pairedTicket.health_score ?? 100)}/100
                  </span>
                </div>
                <p className="text-xs text-slate-200 truncate mt-1">
                  {getDeviceModelName(pairedTicket)} · {pairedTicket.cpu || 'Telemetría PC'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onSelectTicket(pairedTicket.id_ticket, pairedTicket.share_token || '')}
                  className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#03160f] font-bold text-[11px]"
                >
                  Abrir 3D
                </button>
                {recent.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const other = recent.find((r) => r.id_ticket !== pairedTicket.id_ticket) || recent[0];
                      if (other) {
                        setCompareIds([pairedTicket.id_ticket, other.id_ticket]);
                        setShowCompareModal(true);
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-cyan-400/40 text-cyan-200 font-semibold text-[11px] inline-flex items-center gap-1"
                  >
                    <GitCompareArrows className="w-3.5 h-3.5" /> Comparar
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setManualPairedTicket(null);
                    if (initialPairedTicket?.id_ticket) {
                      setDismissedInitialId(initialPairedTicket.id_ticket);
                    }
                  }}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
                  title="Quitar emparejamiento"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Resumen Global de Flota (KPIs + Analítica de Laboratorio) */}
        {ownerDni && recent.length > 0 && !showHoneyAlerts && (
          <div className="space-y-2.5">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="instrument-card rounded-xl p-3">
                <span className="text-[10px] text-slate-400 block">Reportes Totales</span>
                <span className="text-xl font-bold font-mono text-white">{fleetStats.totalReports}</span>
              </div>
              <div className="instrument-card rounded-xl p-3">
                <span className="text-[10px] text-slate-400 block">Equipos Distintos</span>
                <span className="text-xl font-bold font-mono text-cyan-300">{fleetStats.uniqueDevices}</span>
              </div>
              <div className="instrument-card rounded-xl p-3">
                <span className="text-[10px] text-slate-400 block">Con Alertas / Críticos</span>
                <span className={`text-xl font-bold font-mono ${fleetStats.alertCount > 0 ? 'text-amber-300' : 'text-emerald-400'}`}>
                  {fleetStats.alertCount}
                  {fleetAnalytics.criticalCount > 0 && (
                    <span className="text-xs text-rose-400 ml-1">({fleetAnalytics.criticalCount} crít.)</span>
                  )}
                </span>
              </div>
              <div className="instrument-card rounded-xl p-3">
                <span className="text-[10px] text-slate-400 block">Salud Promedio</span>
                <span className="text-xl font-bold font-mono text-emerald-400">{fleetStats.avgHealth}/100</span>
              </div>
            </div>

            <div className="instrument-card rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-3 text-slate-300">
                <span className="inline-flex items-center gap-1.5 font-semibold text-cyan-300">
                  <BarChart3 className="w-3.5 h-3.5" /> Tablero de Flota:
                </span>
                <span className="font-mono">PC: <strong>{fleetAnalytics.counts.desktop}</strong></span>
                <span className="font-mono">Laptop: <strong>{fleetAnalytics.counts.laptop}</strong></span>
                <span className="font-mono">Teléfono: <strong>{fleetAnalytics.counts.phone}</strong></span>
                <span className="text-slate-400">
                  · Falla top: <strong className="text-amber-300">{fleetAnalytics.topFault}</strong>
                  {fleetAnalytics.topFaultCount > 0 ? ` (${fleetAnalytics.topFaultCount})` : ''}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCompareMode((v) => !v);
                    setCompareIds([]);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border inline-flex items-center gap-1.5 ${
                    compareMode
                      ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/45'
                      : 'bg-[#101521] text-slate-300 border-slate-700 hover:border-cyan-400/40'
                  }`}
                >
                  <GitCompareArrows className="w-3.5 h-3.5" />
                  {compareMode ? `Comparar (${compareIds.length}/2)` : 'Comparar Antes/Después'}
                </button>
                {compareMode && compareIds.length === 2 && (
                  <button
                    type="button"
                    onClick={() => setShowCompareModal(true)}
                    className="px-3 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#03160f] text-[11px] font-bold"
                  >
                    Ver Comparativa
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Controles de Organización, Filtro y Ordenamiento elegibles por el usuario */}
        {ownerDni && !showHoneyAlerts && (
          <div className="instrument-card rounded-2xl p-3.5 space-y-3">
            {/* Filtro por texto en vivo */}
            <div className="relative">
              <Filter className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="Filtrar entre tus equipos por modelo (LOQ, Galaxy...), CPU, fecha o error…"
                className="w-full bg-[#101521] border border-slate-800 focus:border-cyan-400 rounded-xl pl-9 pr-3 py-2 text-xs text-slate-100 outline-none"
              />
            </div>

            {/* Pills de Tipo de Equipo */}
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: 'all', label: 'Todos' },
                { id: 'laptop', label: '💻 Laptops' },
                { id: 'desktop', label: '🖥️ PCs' },
                { id: 'phone', label: '📱 Teléfonos' },
                { id: 'alerts', label: '⚠ Con Alertas' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setDeviceFilter(tab.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border ${
                    deviceFilter === tab.id
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                      : 'bg-[#101521] text-slate-400 border-slate-800 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Agrupar por + Ordenar por */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.05]">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[10px] text-slate-400 font-semibold inline-flex items-center gap-1">
                  <Layers className="w-3 h-3" /> Agrupar:
                </span>
                {[
                  { id: 'date', label: '📅 Por Fecha' },
                  { id: 'device', label: '💻 Por Equipo' },
                  { id: 'none', label: 'Lista' },
                ].map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setGroupBy(g.id)}
                    className={`px-2 py-1 rounded-lg text-[10px] font-semibold border ${
                      groupBy === g.id
                        ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35'
                        : 'bg-[#101521] text-slate-400 border-slate-800 hover:text-slate-200'
                    }`}
                  >
                    {g.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <ArrowUpDown className="w-3 h-3 text-slate-400" />
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  className="bg-[#101521] border border-slate-700 text-slate-200 text-[11px] rounded-lg px-2 py-1 outline-none focus:border-cyan-400"
                >
                  <option value="date_desc">Más recientes primero</option>
                  <option value="date_asc">Más antiguos primero</option>
                  <option value="health_asc">Peor salud / Errores primero</option>
                  <option value="health_desc">Mejor salud primero</option>
                  <option value="model_asc">Modelo / Equipo (A-Z)</option>
                </select>
              </div>
            </div>
          </div>
        )}

        {/* Cabecera de lista + botón Honeytoken */}
        <div className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-emerald-400" />
              {ownerDni ? `Mis Reportes Privados (DNI ${maskedDni})` : 'Historial Privado en la Nube'}
            </p>
            {ownerDni && (
              <div className="flex items-center gap-2">
                {user?.rol === 'admin' && (
                  <button
                    type="button"
                    onClick={handleToggleHoneyAlerts}
                    className={`text-[10px] font-semibold px-2.5 py-1 rounded-lg border flex items-center gap-1 ${
                      showHoneyAlerts
                        ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                        : 'bg-[#101521] text-amber-400/90 border-slate-700 hover:border-amber-500/40'
                    }`}
                  >
                    <ShieldAlert className="w-3 h-3" />
                    {showHoneyAlerts ? 'Ver Mis Reportes' : '🍯 Alertas Honeytoken'}
                  </button>
                )}
                <span className="text-[10px] text-slate-500 font-mono">
                  {processedTickets.length}/{recent.length}
                </span>
              </div>
            )}
          </div>

          {ownerDni && showHoneyAlerts ? (
            loadingAlerts ? (
              <div className="p-6 text-center text-xs text-slate-500">Consultando alertas Honeytoken…</div>
            ) : honeyAlerts.length === 0 ? (
              <div className="instrument-card border-emerald-500/25 rounded-2xl p-6 text-center text-xs text-emerald-300 flex flex-col items-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                ✔ 0 alertas de Honeytoken disparadas. Ningún intruso ha tocado las trampas señuelo.
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                {honeyAlerts.map((al) => (
                  <div
                    key={al.id_ticket}
                    className="instrument-card border-rose-500/35 rounded-xl p-3 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-rose-300">🍯 {al.id_ticket}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 font-semibold">
                        INTRUSIÓN DETECTADA
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-300 font-mono break-words">{al.sugerencia}</p>
                  </div>
                ))}
              </div>
            )
          ) : !ownerDni ? (
            <div className="instrument-card rounded-2xl p-6 text-center space-y-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center mx-auto">
                <Lock className="w-5 h-5 text-emerald-400" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-white">Acceso restringido por privacidad</h3>
                <p className="text-xs text-slate-400 max-w-sm mx-auto leading-relaxed">
                  Por seguridad, los reportes en la nube solo se muestran al titular de la cuenta que los generó. Inicia sesión para ver tu flota de equipos o ingresa un ID de ticket exacto arriba.
                </p>
              </div>
              {onRequestLogin && (
                <button
                  onClick={onRequestLogin}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#03160f] text-xs font-semibold"
                >
                  <LogIn className="w-3.5 h-3.5" /> Iniciar Sesión
                </button>
              )}
            </div>
          ) : loading ? (
            <div className="p-6 text-center text-xs text-slate-500">Consultando tus reportes en Supabase…</div>
          ) : processedTickets.length === 0 ? (
            <div className="instrument-card rounded-2xl p-6 text-center text-xs text-slate-400">
              {recent.length === 0
                ? `Aún no tienes reportes guardados con tu cuenta (${maskedDni}).`
                : 'No hay reportes que coincidan con los filtros seleccionados.'}
            </div>
          ) : (
            <div className="space-y-4">
              {groupedSections.map((section) => (
                <div key={section.key} className="space-y-2">
                  {section.title && (
                    <div className="flex items-center justify-between px-1 pt-1">
                      <span className="text-[11px] font-semibold text-cyan-300 flex items-center gap-1.5">
                        {groupBy === 'date' ? <Calendar className="w-3.5 h-3.5" /> : <Laptop className="w-3.5 h-3.5" />}
                        {section.title}
                      </span>
                      <span className="text-[10px] font-mono text-slate-500">
                        {section.items.length} reporte{section.items.length === 1 ? '' : 's'}
                      </span>
                    </div>
                  )}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">{section.items.map(renderTicketCard)}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {showCompareModal && comparisonResult && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[85vh] bg-[#131c2e] border border-slate-700 rounded-2xl flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-4 bg-[#0f172a] border-b border-slate-800 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-cyan-300 flex items-center gap-1.5">
                  <GitCompareArrows className="w-4 h-4" /> Comparativa Antes vs. Después
                </h2>
                <p className="text-[11px] text-slate-400 mt-0.5">{comparisonResult.verdict}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowCompareModal(false)}
                className="text-slate-400 hover:text-white p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="bg-[#101521] border border-slate-800 rounded-xl p-3">
                  <span className="text-[10px] uppercase text-slate-400 block">Antes</span>
                  <p className="font-mono font-bold text-white truncate">{comparisonResult.before.id_ticket}</p>
                  <p className="text-lg font-mono font-bold text-amber-300 mt-1">{comparisonResult.scoreBefore}/100</p>
                </div>
                <div className="bg-[#101521] border border-slate-800 rounded-xl p-3 flex flex-col justify-center items-center">
                  <span className="text-[10px] uppercase text-slate-400">Delta de Salud</span>
                  <span
                    className={`text-2xl font-mono font-bold mt-1 ${
                      comparisonResult.healthDelta > 0
                        ? 'text-emerald-400'
                        : comparisonResult.healthDelta < 0
                        ? 'text-rose-400'
                        : 'text-slate-300'
                    }`}
                  >
                    {comparisonResult.healthDelta > 0 ? `+${comparisonResult.healthDelta}` : comparisonResult.healthDelta} pts
                  </span>
                </div>
                <div className="bg-[#101521] border border-slate-800 rounded-xl p-3">
                  <span className="text-[10px] uppercase text-slate-400 block">Después</span>
                  <p className="font-mono font-bold text-white truncate">{comparisonResult.after.id_ticket}</p>
                  <p className="text-lg font-mono font-bold text-emerald-400 mt-1">{comparisonResult.scoreAfter}/100</p>
                </div>
              </div>

              {comparisonResult.specChanges.length > 0 && (
                <div className="bg-[#101521] border border-slate-800 rounded-xl p-3.5 space-y-2">
                  <h3 className="text-[11px] font-semibold uppercase text-cyan-300">Cambios de Hardware</h3>
                  {comparisonResult.specChanges.map((ch) => (
                    <div key={ch.label} className="text-[11px] text-slate-300 border-t border-slate-800/80 pt-1.5">
                      <strong className="text-white">{ch.label}:</strong>{' '}
                      <span className="text-slate-400">{ch.before}</span> →{' '}
                      <span className="text-emerald-300">{ch.after}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="bg-emerald-500/[0.06] border border-emerald-500/25 rounded-xl p-3.5 space-y-1.5">
                  <h3 className="text-[11px] font-semibold uppercase text-emerald-300">
                    Alertas Resueltas ({comparisonResult.resolvedErrors.length})
                  </h3>
                  {comparisonResult.resolvedErrors.length === 0 ? (
                    <p className="text-[11px] text-slate-400">Ninguna alerta cerrada entre ambos tickets.</p>
                  ) : (
                    comparisonResult.resolvedErrors.map((e, i) => (
                      <p key={i} className="text-[11px] text-emerald-200">✓ {e}</p>
                    ))
                  )}
                </div>
                <div className="bg-rose-500/[0.06] border border-rose-500/25 rounded-xl p-3.5 space-y-1.5">
                  <h3 className="text-[11px] font-semibold uppercase text-rose-300">
                    Alertas Nuevas ({comparisonResult.newErrors.length})
                  </h3>
                  {comparisonResult.newErrors.length === 0 ? (
                    <p className="text-[11px] text-slate-400">Sin nuevas alertas detectadas.</p>
                  ) : (
                    comparisonResult.newErrors.map((e, i) => (
                      <p key={i} className="text-[11px] text-rose-200">⚠ {e}</p>
                    ))
                  )}
                </div>
              </div>
            </div>

            <div className="p-4 bg-[#0f172a] border-t border-slate-800 flex justify-end">
              <button
                type="button"
                onClick={() => setShowCompareModal(false)}
                className="px-4 py-2 rounded-lg text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
