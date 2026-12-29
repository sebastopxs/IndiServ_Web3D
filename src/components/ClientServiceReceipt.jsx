/**
 * ClientServiceReceipt.jsx — Vista "Recibo de Servicio" amigable para el cliente final.
 * Presenta el diagnóstico en lenguaje claro, sin jerga técnica pesada, con acceso directo
 * al Certificado PDF y al Gemelo Digital 3D interactivo.
 */

import { useState } from 'react';
import {
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  Box,
  FileDown,
  Share2,
  Check,
  Cpu,
  HardDrive,
  MemoryStick,
  Monitor,
  BatteryCharging,
  Sparkles,
  Laptop,
  Smartphone,
} from 'lucide-react';
import { useI18n } from '../i18n/context';
import LanguageSelector from '../i18n/LanguageSelector';

function getHealthVerdict(score) {
  if (score >= 85) {
    return {
      title: 'Equipo en Excelente Estado',
      subtitle: 'Todos los componentes principales operan de forma saludable.',
      badge: 'CERTIFICADO ÓPTIMO',
      ring: 'border-emerald-400/50 bg-emerald-500/10 text-emerald-300',
      bar: 'bg-emerald-400',
      ok: true,
    };
  }
  if (score >= 65) {
    return {
      title: 'Operativo con Observaciones',
      subtitle: 'El equipo funciona, pero se recomienda mantenimiento preventivo.',
      badge: 'ATENCIÓN PREVENTIVA',
      ring: 'border-amber-400/50 bg-amber-500/10 text-amber-300',
      bar: 'bg-amber-400',
      ok: false,
    };
  }
  return {
    title: 'Requiere Intervención Técnica',
    subtitle: 'Se detectaron alertas importantes que conviene atender cuanto antes.',
    badge: 'ATENCIÓN PRIORITARIA',
    ring: 'border-rose-400/50 bg-rose-500/10 text-rose-300',
    bar: 'bg-rose-400',
    ok: false,
  };
}

function getDeviceTitle(telemetry) {
  const specs = telemetry?.specs_json || {};
  if (specs.modelo_comercial) return String(specs.modelo_comercial);
  if (telemetry?.placa_base) {
    return String(telemetry.placa_base).replace(/\s*\(Placa\s+[^)]+\)\s*$/i, '').trim();
  }
  return telemetry?.cpu || 'Equipo Diagnosticado';
}

function getDeviceKind(telemetry) {
  const tipo = String(telemetry?.specs_json?.tipo_equipo || telemetry?.tipo_equipo || '').toLowerCase();
  if (tipo === 'phone' || tipo === 'smartphone') return 'phone';
  if (tipo === 'laptop') return 'laptop';
  return 'desktop';
}

export default function ClientServiceReceipt({
  telemetry,
  onOpen3D,
  onDownloadPdf,
}) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  const score = Math.max(0, Math.min(100, Number(telemetry?.health_score ?? 100)));
  const verdict = getHealthVerdict(score);
  const verdictTitle = score >= 85 ? t('receipt.verdictOk') : score >= 65 ? t('receipt.verdictWarn') : t('receipt.verdictErr');
  const verdictSub = score >= 85 ? t('receipt.verdictOkSub') : score >= 65 ? t('receipt.verdictWarnSub') : t('receipt.verdictErrSub');
  const verdictBadge = score >= 85 ? t('receipt.verdictOkBadge') : score >= 65 ? t('receipt.verdictWarnBadge') : t('receipt.verdictErrBadge');
  const deviceKind = getDeviceKind(telemetry);
  const deviceTitle = getDeviceTitle(telemetry);
  const ticketId = telemetry?.id_ticket || telemetry?.ticket_id || 'TICKET';
  const scanDate = telemetry?.scan_date || 'Reciente';
  const specs = telemetry?.specs_json || {};
  const batPct = specs?.bateria_energia?.salud_bateria_pct ?? null;

  const summaryItems = [
    { label: t('receipt.cpu'), value: telemetry?.cpu || 'N/A', icon: Cpu },
    { label: t('receipt.ram'), value: telemetry?.ram || 'N/A', icon: MemoryStick },
    { label: t('receipt.gpu'), value: telemetry?.gpu || 'N/A', icon: Monitor },
    { label: t('receipt.storage'), value: telemetry?.almacenamiento || 'N/A', icon: HardDrive },
  ];

  const handleCopyShareLink = async () => {
    try {
      const base = `${window.location.origin}${window.location.pathname}?ticket=${encodeURIComponent(ticketId)}`;
      const url = telemetry?.share_token
        ? `${base}#st=${encodeURIComponent(telemetry.share_token)}`
        : base;
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#090c12] text-slate-100 px-4 py-6 sm:px-6">
      <div className="max-w-2xl mx-auto space-y-5 pb-10">
        {/* Cabecera oficial */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <p className="text-[10.5px] uppercase tracking-[0.18em] text-emerald-400 font-semibold">
                {t('receipt.eyebrow')}
              </p>
              <h1 className="text-base sm:text-lg font-bold text-white leading-tight">
                IndiServ Analytica
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <LanguageSelector compact />
            <div className="text-end">
              <span className="inline-block font-mono text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-slate-800/90 border border-slate-700 text-cyan-300">
                {ticketId}
              </span>
              <p className="text-[11px] text-slate-400 mt-1">{scanDate}</p>
            </div>
          </div>
        </div>

        {/* Tarjeta principal de Salud y Equipo */}
        <div className="rounded-3xl bg-[#101624] border border-slate-800/90 p-5 sm:p-6 shadow-[0_20px_50px_rgba(0,0,0,0.45)] space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-300 bg-slate-800/70 px-2.5 py-1 rounded-full">
                {deviceKind === 'phone' ? (
                  <Smartphone className="w-3.5 h-3.5 text-cyan-400" />
                ) : deviceKind === 'laptop' ? (
                  <Laptop className="w-3.5 h-3.5 text-cyan-400" />
                ) : (
                  <Monitor className="w-3.5 h-3.5 text-cyan-400" />
                )}
                <span>{deviceTitle}</span>
              </div>
              <h2 className="text-xl font-bold text-white flex items-center gap-2">
                {verdict.ok ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                ) : (
                  <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" />
                )}
                <span>{verdictTitle}</span>
              </h2>
              <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                {verdictSub}
              </p>
            </div>

            <div className={`shrink-0 rounded-2xl border px-4 py-3 text-center min-w-[126px] ${verdict.ring}`}>
              <div className="text-[10px] font-bold tracking-wider opacity-90">{t('receipt.globalHealth')}</div>
              <div className="text-3xl font-extrabold font-mono leading-tight mt-0.5">
                {score}
                <span className="text-sm font-normal opacity-75">/100</span>
              </div>
              <div className="text-[9.5px] font-semibold mt-0.5">{verdictBadge}</div>
            </div>
          </div>

          <div className="w-full h-2.5 rounded-full bg-slate-800 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-500 ${verdict.bar}`}
              style={{ width: `${score}%` }}
            />
          </div>

          {/* Diagnóstico y Solución en lenguaje claro */}
          <div className="grid sm:grid-cols-2 gap-3.5">
            <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-4 space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">
                {t('receipt.whatWeFound')}
              </div>
              <p className="text-xs sm:text-[13px] text-slate-200 leading-relaxed whitespace-pre-line">
                {telemetry?.diagnostico || 'Revisión preventiva completa sin incidencias críticas.'}
              </p>
            </div>
            <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-4 space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" /> {t('receipt.actionRec')}
              </div>
              <p className="text-xs sm:text-[13px] text-slate-200 leading-relaxed whitespace-pre-line">
                {telemetry?.solucion || 'Equipo verificado y listo para uso diario normal.'}
              </p>
            </div>
          </div>

          {/* Resumen de componentes clave */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              {t('receipt.verifiedComponents')}
            </h3>
            <div className="grid sm:grid-cols-2 gap-2.5">
              {summaryItems.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.label}
                    className="rounded-xl bg-slate-900/60 border border-slate-800/80 px-3.5 py-2.5 flex items-start gap-2.5"
                  >
                    <Icon className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-[10.5px] text-slate-400">{item.label}</div>
                      <div className="text-xs font-medium text-slate-100 break-words">
                        {item.value}
                      </div>
                    </div>
                  </div>
                );
              })}
              {deviceKind === 'laptop' && batPct != null && (
                <div className="sm:col-span-2 rounded-xl bg-slate-900/60 border border-slate-800/80 px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <BatteryCharging className="w-4 h-4 text-emerald-400 shrink-0" />
                    <div>
                      <div className="text-[10.5px] text-slate-400">{t('battery.clientRowTitle')}</div>
                      <div className="text-xs font-medium text-slate-100">
                        {t('battery.clientRowSubtitle', { pct: batPct })}
                      </div>
                    </div>
                  </div>
                  <span className="text-xs font-mono font-bold text-emerald-300">{batPct}%</span>
                </div>
              )}
            </div>
          </div>

          {/* Acciones para el cliente */}
          <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-800/80">
            <button
              type="button"
              onClick={onOpen3D}
              className="flex-1 min-w-[190px] inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#03160f] font-bold text-xs sm:text-sm transition-colors cursor-pointer"
            >
              <Box className="w-4 h-4" />
              {t('receipt.explore3d')}
            </button>
            <button
              type="button"
              onClick={onDownloadPdf}
              className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-semibold text-xs sm:text-sm transition-colors cursor-pointer"
            >
              <FileDown className="w-4 h-4 text-cyan-300" />
              {t('receipt.pdfCert')}
            </button>
            <button
              type="button"
              onClick={handleCopyShareLink}
              className="inline-flex items-center justify-center gap-2 px-3.5 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-slate-300 font-medium text-xs transition-colors cursor-pointer"
              title={t('common.share')}
            >
              {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Share2 className="w-4 h-4" />}
              {copied ? t('common.copied') : t('common.share')}
            </button>
          </div>
        </div>

        <p className="text-center text-[11px] text-slate-500">
          {t('receipt.footer')}
        </p>
      </div>
    </div>
  );
}
