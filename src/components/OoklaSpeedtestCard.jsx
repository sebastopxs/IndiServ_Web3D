/**
 * OoklaSpeedtestCard.jsx — Velocímetro interactivo estilo Ookla Speedtest
 * con escala logarítmica 0–1000 Mbps, aguja animada, sparkline en vivo y botón GO circular.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Gauge, Globe, RotateCcw, Square } from 'lucide-react';
import { runInternetSpeedTest } from '../utils/speedtest';
import { useI18n } from '../i18n/context';

const OOKLA_TICKS = [0, 5, 10, 25, 50, 100, 250, 500, 1000];
const START_ANGLE = 210; // grados (inferior izquierdo)
const SWEEP_ANGLE = 240; // recorrido horario de 240°

function mbpsToFraction(mbps) {
  const v = Math.max(0, Number(mbps) || 0);
  if (v <= 0) return 0;
  for (let i = 0; i < OOKLA_TICKS.length - 1; i++) {
    const lo = OOKLA_TICKS[i];
    const hi = OOKLA_TICKS[i + 1];
    if (v <= hi) {
      const seg = (v - lo) / Math.max(1e-6, hi - lo);
      return (i + seg) / (OOKLA_TICKS.length - 1);
    }
  }
  return 1;
}

function polarToCartesian(cx, cy, r, angleDeg) {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy - r * Math.sin(rad),
  };
}

function describeArc(cx, cy, r, startDeg, endDeg) {
  const start = polarToCartesian(cx, cy, r, startDeg);
  const end = polarToCartesian(cx, cy, r, endDeg);
  const delta = Math.abs(startDeg - endDeg);
  const largeArcFlag = delta > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArcFlag} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

export default function OoklaSpeedtestCard() {
  const { t } = useI18n();
  const [running, setRunning] = useState(false);
  const [phase, setPhase] = useState('idle'); // idle | ping | download | upload | done
  const [phaseLabel, setPhaseLabel] = useState('');
  const [liveMbps, setLiveMbps] = useState(0);
  const [livePing, setLivePing] = useState(null);
  const [liveJitter, setLiveJitter] = useState(null);
  const [liveDown, setLiveDown] = useState(null);
  const [liveUp, setLiveUp] = useState(null);
  const [serverMeta, setServerMeta] = useState({ isp: '', server: 'Cloudflare Edge' });
  const [sparkline, setSparkline] = useState([]);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const abortRef = useRef(null);

  useEffect(() => () => {
    abortRef.current?.abort();
  }, []);

  const handleToggle = useCallback(async () => {
    if (running) {
      abortRef.current?.abort();
      setRunning(false);
      setPhase('idle');
      setPhaseLabel('');
      setLiveMbps(0);
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setError('');
    setResult(null);
    setPhase('ping');
    setPhaseLabel(t('tel.netConn'));
    setLiveMbps(0);
    setLivePing(null);
    setLiveJitter(null);
    setLiveDown(null);
    setLiveUp(null);
    setSparkline([]);

    try {
      const res = await runInternetSpeedTest({
        signal: controller.signal,
        onProgress: ({ label }) => setPhaseLabel(label),
        onSample: (s) => {
          setPhase(s.phase);
          if (s.isp || s.server) {
            setServerMeta({ isp: s.isp || '', server: s.server || 'Cloudflare Edge' });
          }
          if (s.pingMs) setLivePing(s.pingMs);
          if (s.jitterMs != null && s.phase !== 'ping') setLiveJitter(s.jitterMs);
          if (s.phase === 'download') {
            setLiveMbps(s.mbps);
            setLiveDown(s.mbps);
            setSparkline((prev) => [...prev.slice(-34), { p: 'dl', v: s.mbps }]);
          } else if (s.phase === 'upload') {
            if (s.downloadMbps != null) setLiveDown(s.downloadMbps);
            setLiveMbps(s.mbps);
            setLiveUp(s.mbps);
            setSparkline((prev) => [...prev.slice(-34), { p: 'ul', v: s.mbps }]);
          }
        },
      });

      if (res?.aborted) return;
      if (!res?.ok) {
        setError(res?.error || 'No se pudo completar el test.');
        setPhase('idle');
        return;
      }

      setResult(res);
      setLivePing(res.pingMs);
      setLiveJitter(res.jitterMs);
      setLiveDown(res.downloadMbps);
      setLiveUp(res.uploadMbps);
      setLiveMbps(res.downloadMbps);
      setServerMeta({ isp: res.isp || '', server: res.server || 'Cloudflare Edge' });
      setPhase('done');
    } catch {
      setError('Error inesperado al medir la velocidad.');
      setPhase('idle');
    } finally {
      setRunning(false);
      setPhaseLabel('');
    }
  }, [running, t]);

  const cx = 150;
  const cy = 132;
  const radius = 104;
  const frac = mbpsToFraction(liveMbps);
  const currentAngle = START_ANGLE - SWEEP_ANGLE * frac;

  const trackPath = describeArc(cx, cy, radius, START_ANGLE, START_ANGLE - SWEEP_ANGLE);
  const activePath = frac > 0.004 ? describeArc(cx, cy, radius, START_ANGLE, currentAngle) : '';
  const needleTip = polarToCartesian(cx, cy, radius - 16, currentAngle);

  const accentStroke =
    phase === 'upload'
      ? 'url(#ooklaGradUp)'
      : phase === 'done'
      ? 'url(#ooklaGradDone)'
      : 'url(#ooklaGradDown)';

  const accentColor =
    phase === 'upload' ? '#c084fc' : phase === 'done' ? '#34d399' : '#22d3ee';

  const sparkMax = Math.max(10, ...sparkline.map((pt) => pt.v));
  const sparkPoints = sparkline
    .map((pt, i) => {
      const x = sparkline.length > 1 ? (i / (sparkline.length - 1)) * 220 : 110;
      const y = 30 - (pt.v / sparkMax) * 26;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <div className="bg-[#0d1526] border border-slate-800 rounded-2xl p-4 space-y-3 shadow-lg shadow-black/30">
      {/* Cabecera */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 text-cyan-400 text-[10px] font-bold uppercase tracking-wider">
          <Gauge className="w-3.5 h-3.5" /> Speedtest de Internet · Multi-Flujo
        </div>
        <div className="flex items-center gap-1.5 text-[10px] text-slate-400 font-mono truncate max-w-[230px]">
          <Globe className="w-3 h-3 text-slate-500 shrink-0" />
          <span className="truncate">
            {serverMeta.server}
            {serverMeta.isp ? ` · ${serverMeta.isp}` : ''}
          </span>
        </div>
      </div>

      {/* 4 KPIs superiores estilo Ookla */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div className="bg-[#131e33] border border-slate-800/90 rounded-xl px-2.5 py-2 text-center">
          <div className="text-[9px] font-bold uppercase text-amber-400 tracking-wider">Ping</div>
          <div className="text-sm font-bold font-mono text-white mt-0.5">
            {livePing != null ? livePing : '—'}
            <span className="text-[10px] text-slate-400 font-normal ml-0.5">ms</span>
          </div>
        </div>
        <div className="bg-[#131e33] border border-slate-800/90 rounded-xl px-2.5 py-2 text-center">
          <div className="text-[9px] font-bold uppercase text-slate-400 tracking-wider">Jitter</div>
          <div className="text-sm font-bold font-mono text-white mt-0.5">
            {liveJitter != null ? liveJitter : '—'}
            <span className="text-[10px] text-slate-400 font-normal ml-0.5">ms</span>
          </div>
        </div>
        <div className="bg-[#131e33] border border-cyan-500/20 rounded-xl px-2.5 py-2 text-center">
          <div className="flex items-center justify-center gap-1 text-[9px] font-bold uppercase text-cyan-400 tracking-wider">
            <ArrowDown className="w-2.5 h-2.5" /> {t('tel.netDl')}
          </div>
          <div className="text-sm font-bold font-mono text-white mt-0.5">
            {liveDown != null ? (liveDown >= 100 ? liveDown.toFixed(1) : liveDown.toFixed(2)) : '—'}
            <span className="text-[10px] text-slate-400 font-normal ml-0.5">Mbps</span>
          </div>
        </div>
        <div className="bg-[#131e33] border border-purple-500/20 rounded-xl px-2.5 py-2 text-center">
          <div className="flex items-center justify-center gap-1 text-[9px] font-bold uppercase text-purple-400 tracking-wider">
            <ArrowUp className="w-2.5 h-2.5" /> {t('tel.netUl')}
          </div>
          <div className="text-sm font-bold font-mono text-white mt-0.5">
            {liveUp != null ? (liveUp >= 100 ? liveUp.toFixed(1) : liveUp.toFixed(2)) : '—'}
            <span className="text-[10px] text-slate-400 font-normal ml-0.5">Mbps</span>
          </div>
        </div>
      </div>

      {/* Velocímetro semicircular SVG estilo Ookla */}
      <div className="relative flex flex-col items-center justify-center pt-1">
        <svg viewBox="0 0 300 206" className="w-full max-w-[310px] overflow-visible select-none">
          <defs>
            <linearGradient id="ooklaGradDown" x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#0ea5e9" />
              <stop offset="100%" stopColor="#22d3ee" />
            </linearGradient>
            <linearGradient id="ooklaGradUp" x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#8b5cf6" />
              <stop offset="100%" stopColor="#e879f9" />
            </linearGradient>
            <linearGradient id="ooklaGradDone" x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#06b6d4" />
              <stop offset="100%" stopColor="#10b981" />
            </linearGradient>
          </defs>

          {/* Pista base */}
          <path d={trackPath} fill="none" stroke="#1e293b" strokeWidth="14" strokeLinecap="round" />

          {/* Arco activo con resplandor */}
          {activePath && (
            <path
              d={activePath}
              fill="none"
              stroke={accentStroke}
              strokeWidth="14"
              strokeLinecap="round"
              style={{ transition: 'all 110ms linear' }}
            />
          )}

          {/* Etiquetas logarítmicas Ookla */}
          {OOKLA_TICKS.map((tv, idx) => {
            const tf = idx / (OOKLA_TICKS.length - 1);
            const ang = START_ANGLE - SWEEP_ANGLE * tf;
            const pos = polarToCartesian(cx, cy, radius - 22, ang);
            return (
              <text
                key={tv}
                x={pos.x}
                y={pos.y + 3}
                textAnchor="middle"
                className="fill-slate-400 font-mono text-[9px] font-semibold"
              >
                {tv}
              </text>
            );
          })}

          {/* Aguja animada (visible cuando corre o finalizó) */}
          {(running || phase === 'done') && (
            <g>
              <line
                x1={cx}
                y1={cy}
                x2={needleTip.x}
                y2={needleTip.y}
                stroke={accentColor}
                strokeWidth="3"
                strokeLinecap="round"
              />
              <circle cx={cx} cy={cy} r="5.5" fill="#f8fafc" stroke={accentColor} strokeWidth="2.5" />
            </g>
          )}

          {/* Lectura digital central cuando corre o terminó */}
          {(running || phase === 'done') && (
            <g>
              <text
                x={cx}
                y={cy + 36}
                textAnchor="middle"
                className="fill-white font-mono text-[28px] font-extrabold"
              >
                {liveMbps >= 100 ? liveMbps.toFixed(1) : liveMbps.toFixed(2)}
              </text>
              <text
                x={cx}
                y={cy + 52}
                textAnchor="middle"
                className="fill-slate-400 text-[10px] font-semibold uppercase tracking-widest"
              >
                Mbps
              </text>
              <text
                x={cx}
                y={cy - 34}
                textAnchor="middle"
                fill={accentColor}
                className="text-[9px] font-bold uppercase tracking-widest"
              >
                {phase === 'ping'
                  ? t('tel.netPingPh')
                  : phase === 'download'
                  ? t('tel.netDlPh')
                  : phase === 'upload'
                  ? t('tel.netUlPh')
                  : t('tel.netDone')}
              </text>
            </g>
          )}
        </svg>

        {/* Botón circular GO estilo Ookla cuando está en reposo */}
        {!running && phase === 'idle' && (
          <button
            type="button"
            onClick={handleToggle}
            className="absolute top-[52%] -translate-y-1/2 w-24 h-24 rounded-full bg-[#0b1220] border-2 border-cyan-400/80 text-white font-extrabold text-xl tracking-widest shadow-[0_0_28px_rgba(34,211,238,0.35)] hover:shadow-[0_0_38px_rgba(34,211,238,0.6)] hover:scale-105 active:scale-95 transition flex flex-col items-center justify-center"
          >
            <span>GO</span>
            <span className="text-[9px] font-semibold text-cyan-300 tracking-normal mt-0.5">{t('tel.netStart')}</span>
          </button>
        )}

        {/* Mini gráfica sparkline en vivo */}
        {sparkline.length >= 2 && (
          <div className="w-full max-w-[240px] -mt-2 mb-1">
            <svg viewBox="0 0 220 34" className="w-full h-7 overflow-visible">
              <polyline
                fill="none"
                stroke={accentColor}
                strokeWidth="2"
                strokeLinejoin="round"
                strokeLinecap="round"
                points={sparkPoints}
              />
            </svg>
          </div>
        )}

        {/* Controles debajo del velocímetro */}
        <div className="flex items-center justify-center gap-2 mt-1">
          {running && (
            <button
              type="button"
              onClick={handleToggle}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold bg-rose-500/15 text-rose-300 border border-rose-500/35 hover:bg-rose-500/25 transition"
            >
              <Square className="w-3 h-3" /> {t('stress.cancel')} · {phaseLabel || t('common.loading')}
            </button>
          )}
          {!running && phase === 'done' && (
            <button
              type="button"
              onClick={handleToggle}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-semibold bg-cyan-500/15 text-cyan-200 border border-cyan-500/35 hover:bg-cyan-500/25 transition"
            >
              <RotateCcw className="w-3.5 h-3.5" /> {t('tel.netStart')}
            </button>
          )}
        </div>
      </div>

      {error && !running && (
        <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2 text-center">
          {error}
        </div>
      )}

      {result && (
        <div className="flex items-center justify-between gap-2 text-[11px] pt-1 border-t border-slate-800/80 flex-wrap">
          <span
            className={`px-2.5 py-0.5 rounded-full border font-semibold ${
              result.qualityLevel === 'ok'
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
            }`}
          >
            {result.qualityLabel}
          </span>
          <span className="text-slate-400 font-mono">
            {t('tel.netLoss', { p: result.lossPct })}
          </span>
        </div>
      )}
    </div>
  );
}
