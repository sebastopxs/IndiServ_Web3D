/**
 * CosmeticVisuals.jsx — Accesorios visuales SVG/CSS para Foto de Perfil y Portada (Banner).
 * 100% independiente de los modelados 2D/3D y del motor de diagnóstico.
 */

import { getFrameStyle, getOverlayStyle } from '../utils/cosmetics';

function AvatarAccessorySvg({ accessory }) {
  if (accessory === 'neon_cat_ears') {
    return (
      <svg
        viewBox="0 0 100 100"
        className="pointer-events-none absolute -inset-3 w-[calc(100%+24px)] h-[calc(100%+24px)] z-20 cosmetic-anim-float"
        aria-hidden="true"
      >
        <path
          d="M22 36 L14 8 L39 22 Z"
          fill="#0f172a"
          stroke="#22d3ee"
          strokeWidth="2.6"
          strokeLinejoin="round"
        />
        <path d="M23 30 L18 14 L33 23 Z" fill="#e879f9" opacity="0.82" />
        <path
          d="M78 36 L86 8 L61 22 Z"
          fill="#0f172a"
          stroke="#22d3ee"
          strokeWidth="2.6"
          strokeLinejoin="round"
        />
        <path d="M77 30 L82 14 L67 23 Z" fill="#e879f9" opacity="0.82" />
      </svg>
    );
  }

  if (accessory === 'royal_crown') {
    return (
      <svg
        viewBox="0 0 100 100"
        className="pointer-events-none absolute -inset-3 w-[calc(100%+24px)] h-[calc(100%+24px)] z-20 cosmetic-anim-float"
        aria-hidden="true"
      >
        <path
          d="M28 24 L32 8 L43 17 L50 4 L57 17 L68 8 L72 24 Z"
          fill="#fbbf24"
          stroke="#fef08a"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <rect x="28" y="22" width="44" height="5" rx="2.5" fill="#d97706" />
        <circle cx="50" cy="14" r="2.6" fill="#22d3ee" />
        <circle cx="38" cy="19" r="1.8" fill="#fef08a" />
        <circle cx="62" cy="19" r="1.8" fill="#fef08a" />
      </svg>
    );
  }

  if (accessory === 'pixel_visor') {
    return (
      <svg
        viewBox="0 0 100 100"
        className="pointer-events-none absolute -inset-2 w-[calc(100%+16px)] h-[calc(100%+16px)] z-20"
        aria-hidden="true"
      >
        <path
          d="M14 40 L24 34 L76 34 L86 40 L83 50 L60 50 L54 45 L46 45 L40 50 L17 50 Z"
          fill="rgba(6,182,212,0.28)"
          stroke="#22d3ee"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <line x1="25" y1="41" x2="43" y2="41" stroke="#a5f3fc" strokeWidth="2.2" strokeLinecap="round" />
        <line x1="57" y1="41" x2="75" y2="41" stroke="#a5f3fc" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
    );
  }

  if (accessory === 'plasma_orbit') {
    return (
      <svg
        viewBox="0 0 100 100"
        className="pointer-events-none absolute -inset-3 w-[calc(100%+24px)] h-[calc(100%+24px)] z-20 cosmetic-anim-spin"
        aria-hidden="true"
      >
        <ellipse
          cx="50"
          cy="50"
          rx="45"
          ry="18"
          transform="rotate(-24 50 50)"
          fill="none"
          stroke="#a855f7"
          strokeWidth="2"
          strokeDasharray="6 4"
          opacity="0.85"
        />
        <circle cx="88" cy="33" r="4" fill="#22d3ee" />
        <circle cx="12" cy="67" r="3.2" fill="#f472b6" />
      </svg>
    );
  }

  if (accessory === 'emerald_wings') {
    return (
      <svg
        viewBox="0 0 120 100"
        className="pointer-events-none absolute -left-5 -right-5 -top-1 -bottom-1 w-[calc(100%+40px)] h-[calc(100%+8px)] z-20 cosmetic-anim-float"
        aria-hidden="true"
      >
        <path
          d="M24 54 L4 34 L12 46 L2 52 L16 58 L8 68 L26 64 Z"
          fill="rgba(16,185,129,0.25)"
          stroke="#34d399"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="M96 54 L116 34 L108 46 L118 52 L104 58 L112 68 L94 64 Z"
          fill="rgba(16,185,129,0.25)"
          stroke="#34d399"
          strokeWidth="2"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (accessory === 'sakura_halo') {
    return (
      <svg
        viewBox="0 0 100 100"
        className="pointer-events-none absolute -inset-3 w-[calc(100%+24px)] h-[calc(100%+24px)] z-20 cosmetic-anim-float"
        aria-hidden="true"
      >
        <ellipse
          cx="50"
          cy="14"
          rx="26"
          ry="6"
          fill="none"
          stroke="#f9a8d4"
          strokeWidth="2.6"
        />
        <circle cx="24" cy="24" r="3" fill="#f472b6" />
        <circle cx="77" cy="22" r="2.6" fill="#22d3ee" />
        <circle cx="84" cy="72" r="2.8" fill="#fbcfe8" />
      </svg>
    );
  }

  return null;
}

export function AvatarWithCosmetic({
  avatarData,
  initials = 'OP',
  alt = 'Avatar de operador',
  frameId = 'frame_none',
}) {
  const frame = getFrameStyle(frameId);
  return (
    <div className="relative w-20 h-20 shrink-0">
      {frame.spinRing && (
        <div
          className="cosmetic-anim-spin absolute -inset-1 rounded-full opacity-90"
          style={{ background: frame.spinGradient }}
        />
      )}
      <div
        className={`relative w-20 h-20 rounded-full overflow-hidden bg-[#192235] flex items-center justify-center z-10 ${frame.ringClass}`}
      >
        {avatarData ? (
          <img src={avatarData} alt={alt} className="w-full h-full object-cover" />
        ) : (
          <span className="text-xl font-bold text-cyan-300 font-mono">{initials}</span>
        )}
      </div>
      <AvatarAccessorySvg accessory={frame.accessory} />
    </div>
  );
}

const RAIN_COLUMNS = [8, 18, 29, 41, 53, 64, 76, 88];
const STARS = [
  { x: '12%', y: '22%', d: '0s', s: 'w-1.5 h-1.5' },
  { x: '26%', y: '62%', d: '0.7s', s: 'w-1 h-1' },
  { x: '44%', y: '28%', d: '1.3s', s: 'w-2 h-2' },
  { x: '61%', y: '56%', d: '0.4s', s: 'w-1.5 h-1.5' },
  { x: '78%', y: '24%', d: '1.6s', s: 'w-1.5 h-1.5' },
  { x: '89%', y: '64%', d: '1.0s', s: 'w-1 h-1' },
];
const PETALS = [
  { left: '10%', delay: '0s' },
  { left: '26%', delay: '1.2s' },
  { left: '44%', delay: '0.6s' },
  { left: '62%', delay: '2.1s' },
  { left: '78%', delay: '1.5s' },
  { left: '90%', delay: '0.3s' },
];

export function BannerOverlayEffect({ overlayId = 'overlay_none' }) {
  const ov = getOverlayStyle(overlayId);

  if (ov.kind === 'grid') {
    return (
      <div
        className="pointer-events-none absolute inset-0 opacity-45"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(34,211,238,0.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(34,211,238,0.22) 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
      />
    );
  }

  if (ov.kind === 'laser') {
    return (
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="cosmetic-anim-laser h-12 w-full bg-gradient-to-b from-transparent via-cyan-400/35 to-transparent border-y border-cyan-300/40" />
      </div>
    );
  }

  if (ov.kind === 'prism') {
    return (
      <div
        className="pointer-events-none absolute inset-0 opacity-45 cosmetic-anim-prism mix-blend-screen"
        style={{
          backgroundImage:
            'linear-gradient(120deg, rgba(34,211,238,0.45), rgba(168,85,247,0.45), rgba(251,191,36,0.45), rgba(16,185,129,0.45))',
        }}
      />
    );
  }

  if (ov.kind === 'cyber_rain') {
    return (
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {RAIN_COLUMNS.map((leftPct, i) => (
          <div
            key={leftPct}
            className="cosmetic-anim-rain absolute top-0 w-[2px] h-16 bg-gradient-to-b from-transparent via-emerald-400 to-cyan-200 rounded-full"
            style={{
              left: `${leftPct}%`,
              animationDelay: `${(i * 0.42).toFixed(2)}s`,
            }}
          />
        ))}
      </div>
    );
  }

  if (ov.kind === 'aurora_waves') {
    return (
      <div
        className="pointer-events-none absolute inset-0 opacity-55 cosmetic-anim-prism mix-blend-screen"
        style={{
          backgroundImage:
            'radial-gradient(ellipse at 20% 20%, rgba(16,185,129,0.55), transparent 55%), radial-gradient(ellipse at 80% 35%, rgba(139,92,246,0.55), transparent 55%), linear-gradient(110deg, rgba(6,182,212,0.3), rgba(16,185,129,0.28), rgba(168,85,247,0.35))',
        }}
      />
    );
  }

  if (ov.kind === 'starfield_drift') {
    return (
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className="absolute inset-0 opacity-35"
          style={{
            backgroundImage:
              'radial-gradient(circle at 70% 30%, rgba(139,92,246,0.45), transparent 50%), radial-gradient(circle at 25% 70%, rgba(34,211,238,0.35), transparent 50%)',
          }}
        />
        {STARS.map((st, idx) => (
          <span
            key={idx}
            className={`cosmetic-anim-twinkle absolute rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.95)] ${st.s}`}
            style={{ left: st.x, top: st.y, animationDelay: st.d }}
          />
        ))}
      </div>
    );
  }

  if (ov.kind === 'circuit_corners') {
    return (
      <svg
        viewBox="0 0 360 120"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 w-full h-full opacity-85"
        aria-hidden="true"
      >
        <path d="M10 34 L10 10 L46 10 M18 10 L26 18 L52 18" fill="none" stroke="#22d3ee" strokeWidth="2" />
        <circle cx="54" cy="18" r="2.5" fill="#10b981" />
        <path d="M350 34 L350 10 L314 10 M342 10 L334 18 L308 18" fill="none" stroke="#22d3ee" strokeWidth="2" />
        <circle cx="306" cy="18" r="2.5" fill="#10b981" />
        <path d="M10 86 L10 110 L46 110 M18 110 L26 102 L52 102" fill="none" stroke="#22d3ee" strokeWidth="2" />
        <circle cx="54" cy="102" r="2.5" fill="#22d3ee" />
        <path d="M350 86 L350 110 L314 110 M342 110 L334 102 L308 102" fill="none" stroke="#22d3ee" strokeWidth="2" />
        <circle cx="306" cy="102" r="2.5" fill="#22d3ee" />
      </svg>
    );
  }

  if (ov.kind === 'sakura_petals') {
    return (
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {PETALS.map((pt, idx) => (
          <span
            key={idx}
            className="cosmetic-anim-drift absolute top-0 w-2.5 h-1.5 rounded-full bg-pink-300/90 shadow-[0_0_8px_rgba(244,114,182,0.85)]"
            style={{ left: pt.left, animationDelay: pt.delay }}
          />
        ))}
      </div>
    );
  }

  if (ov.kind === 'gold_confetti') {
    return (
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {STARS.map((st, idx) => (
          <span
            key={idx}
            className={`cosmetic-anim-twinkle absolute rotate-45 bg-amber-300 shadow-[0_0_10px_rgba(251,191,36,0.95)] ${st.s}`}
            style={{ left: st.x, top: st.y, animationDelay: st.d }}
          />
        ))}
      </div>
    );
  }

  return null;
}
