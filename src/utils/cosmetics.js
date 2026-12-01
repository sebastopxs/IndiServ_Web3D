/**
 * cosmetics.js — Definiciones visuales del Perfil Vivo y Tienda Cosmética.
 * 100% independiente de los modelados 2D/3D y del motor de diagnóstico.
 * La posesión real de cada ítem siempre se valida en servidor (`user_entitlements`).
 */

export const OPERATOR_STATUSES = [
  { id: 'online', label: 'En línea', dotClass: 'bg-emerald-400', pillClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35' },
  { id: 'available', label: 'Disponible', dotClass: 'bg-cyan-400', pillClass: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35' },
  { id: 'diagnosing', label: 'En diagnóstico', dotClass: 'bg-amber-400', pillClass: 'bg-amber-500/15 text-amber-300 border-amber-500/35' },
  { id: 'lab', label: 'En laboratorio', dotClass: 'bg-violet-400', pillClass: 'bg-violet-500/15 text-violet-300 border-violet-500/35' },
  { id: 'busy', label: 'Ocupado', dotClass: 'bg-rose-400', pillClass: 'bg-rose-500/15 text-rose-300 border-rose-500/35' },
];

export const RARITY_STYLES = {
  common: { label: 'Base', badgeClass: 'bg-slate-800 text-slate-300 border-slate-700' },
  rare: { label: 'Raro', badgeClass: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35' },
  epic: { label: 'Épico', badgeClass: 'bg-violet-500/15 text-violet-300 border-violet-500/35' },
  legendary: { label: 'Legendario', badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/40' },
};

export const COSMETIC_FRAMES = {
  frame_none: {
    name: 'Sin marco',
    ringClass: 'border-2 border-cyan-500/50 ring-4 ring-[#0d131f]',
    spinRing: false,
  },
  frame_cyber_cyan: {
    name: 'Marco Cyber Cyan',
    ringClass: 'border-2 border-cyan-300 ring-4 ring-[#0d131f] shadow-[0_0_22px_rgba(34,211,238,0.55)]',
    spinRing: false,
  },
  frame_thermal_pulse: {
    name: 'Marco Thermal Pulse',
    ringClass: 'border-2 border-amber-400 ring-4 ring-[#0d131f] cosmetic-anim-pulse',
    spinRing: false,
  },
  frame_matrix_ring: {
    name: 'Marco Matrix Ring',
    ringClass: 'border-2 border-emerald-400 ring-4 ring-[#0d131f] shadow-[0_0_18px_rgba(16,185,129,0.5)]',
    spinRing: true,
    spinGradient: 'conic-gradient(from 0deg, transparent 0deg, #10b981 90deg, transparent 180deg, #22d3ee 270deg, transparent 360deg)',
  },
  frame_gold_analytica: {
    name: 'Marco Gold Analytica',
    ringClass: 'border-2 border-amber-300 ring-4 ring-[#0d131f] shadow-[0_0_24px_rgba(251,191,36,0.65)]',
    spinRing: true,
    spinGradient: 'conic-gradient(from 0deg, #f59e0b 0deg, #fef08a 120deg, #b45309 240deg, #f59e0b 360deg)',
    accessory: null,
  },
  frame_neon_cat_ears: {
    name: 'Orejas Cyber Neón',
    ringClass: 'border-2 border-fuchsia-400 ring-4 ring-[#0d131f] shadow-[0_0_20px_rgba(232,121,249,0.55)]',
    spinRing: false,
    accessory: 'neon_cat_ears',
  },
  frame_royal_crown: {
    name: 'Corona Analytica',
    ringClass: 'border-2 border-amber-300 ring-4 ring-[#0d131f] shadow-[0_0_22px_rgba(251,191,36,0.6)]',
    spinRing: false,
    accessory: 'royal_crown',
  },
  frame_pixel_visor: {
    name: 'Visor Cyber HUD',
    ringClass: 'border-2 border-cyan-400 ring-4 ring-[#0d131f] shadow-[0_0_20px_rgba(34,211,238,0.6)]',
    spinRing: false,
    accessory: 'pixel_visor',
  },
  frame_plasma_orbit: {
    name: 'Órbita Plasma',
    ringClass: 'border-2 border-violet-400 ring-4 ring-[#0d131f] shadow-[0_0_22px_rgba(167,139,250,0.6)]',
    spinRing: true,
    spinGradient: 'conic-gradient(from 0deg, transparent 0deg, #a855f7 80deg, #22d3ee 160deg, transparent 220deg, #f472b6 300deg, transparent 360deg)',
    accessory: 'plasma_orbit',
  },
  frame_emerald_wings: {
    name: 'Alas Tech Esmeralda',
    ringClass: 'border-2 border-emerald-400 ring-4 ring-[#0d131f] shadow-[0_0_22px_rgba(16,185,129,0.6)]',
    spinRing: false,
    accessory: 'emerald_wings',
  },
  frame_sakura_halo: {
    name: 'Halo Sakura Neón',
    ringClass: 'border-2 border-pink-300 ring-4 ring-[#0d131f] shadow-[0_0_22px_rgba(244,114,182,0.55)]',
    spinRing: false,
    accessory: 'sakura_halo',
  },
};

export const COSMETIC_OVERLAYS = {
  overlay_none: {
    name: 'Sin efecto',
    kind: 'none',
  },
  overlay_telemetry_grid: {
    name: 'Telemetry Grid',
    kind: 'grid',
  },
  overlay_laser_scan: {
    name: 'Laser Scan',
    kind: 'laser',
  },
  overlay_holo_prism: {
    name: 'Holo Prism',
    kind: 'prism',
  },
  overlay_cyber_rain: {
    name: 'Lluvia Digital Matrix',
    kind: 'cyber_rain',
  },
  overlay_aurora_waves: {
    name: 'Ondas Aurora Boreal',
    kind: 'aurora_waves',
  },
  overlay_starfield_drift: {
    name: 'Estrellas & Nebulosa',
    kind: 'starfield_drift',
  },
  overlay_circuit_corners: {
    name: 'Esquinas Circuito HUD',
    kind: 'circuit_corners',
  },
  overlay_sakura_petals: {
    name: 'Pétalos Sakura',
    kind: 'sakura_petals',
  },
  overlay_gold_confetti: {
    name: 'Destellos Dorados VIP',
    kind: 'gold_confetti',
  },
};

export const COSMETIC_THEMES = {
  theme_emerald: {
    name: 'Emerald Analytica',
    cardBorder: 'border-slate-800/90',
    accentText: 'text-emerald-300',
    accentSoftBg: 'bg-emerald-500/12 border-emerald-500/30 text-emerald-300',
    swatch: '#10b981',
    bannerFallback: 'from-[#0f2942] via-[#132036] to-[#0b3b3c]',
  },
  theme_cyan_quantum: {
    name: 'Cyan Quantum',
    cardBorder: 'border-cyan-500/45 shadow-[0_0_30px_rgba(6,182,212,0.12)]',
    accentText: 'text-cyan-300',
    accentSoftBg: 'bg-cyan-500/15 border-cyan-400/35 text-cyan-200',
    swatch: '#22d3ee',
    bannerFallback: 'from-[#082f49] via-[#0f172a] to-[#164e63]',
  },
  theme_amber_overclock: {
    name: 'Amber Overclock',
    cardBorder: 'border-amber-500/45 shadow-[0_0_30px_rgba(245,158,11,0.12)]',
    accentText: 'text-amber-300',
    accentSoftBg: 'bg-amber-500/15 border-amber-400/35 text-amber-200',
    swatch: '#f59e0b',
    bannerFallback: 'from-[#451a03] via-[#1e1b24] to-[#78350f]',
  },
  theme_crimson_rog: {
    name: 'Crimson ROG',
    cardBorder: 'border-rose-500/45 shadow-[0_0_30px_rgba(244,63,94,0.14)]',
    accentText: 'text-rose-300',
    accentSoftBg: 'bg-rose-500/15 border-rose-400/35 text-rose-200',
    swatch: '#f43f5e',
    bannerFallback: 'from-[#4c0519] via-[#18181b] to-[#881337]',
  },
  theme_violet_lab: {
    name: 'Violet Lab',
    cardBorder: 'border-violet-500/45 shadow-[0_0_30px_rgba(139,92,246,0.14)]',
    accentText: 'text-violet-300',
    accentSoftBg: 'bg-violet-500/15 border-violet-400/35 text-violet-200',
    swatch: '#8b5cf6',
    bannerFallback: 'from-[#2e1065] via-[#131426] to-[#4c1d95]',
  },
  theme_gold_exec: {
    name: 'Gold Executive',
    cardBorder: 'border-amber-300/55 shadow-[0_0_34px_rgba(251,191,36,0.16)]',
    accentText: 'text-amber-200',
    accentSoftBg: 'bg-amber-400/15 border-amber-300/45 text-amber-200',
    swatch: '#fbbf24',
    bannerFallback: 'from-[#422006] via-[#1c1917] to-[#713f12]',
  },
};

export const COSMETIC_BADGES = {
  badge_none: null,
  badge_founding: {
    label: 'Founding Member',
    short: 'FOUNDER',
    className: 'bg-amber-500/15 text-amber-200 border-amber-400/45',
  },
  badge_supporter: {
    label: 'Supporter',
    short: 'SUPPORTER',
    className: 'bg-cyan-500/15 text-cyan-200 border-cyan-400/45',
  },
  badge_lab_edition: {
    label: 'Lab Edition',
    short: 'LAB ED.',
    className: 'bg-violet-500/15 text-violet-200 border-violet-400/45',
  },
};

export function getStatusStyle(statusId) {
  return OPERATOR_STATUSES.find((s) => s.id === statusId) || OPERATOR_STATUSES[0];
}

export function getFrameStyle(frameId) {
  return COSMETIC_FRAMES[frameId] || COSMETIC_FRAMES.frame_none;
}

export function getOverlayStyle(overlayId) {
  return COSMETIC_OVERLAYS[overlayId] || COSMETIC_OVERLAYS.overlay_none;
}

export function getThemeStyle(themeId) {
  return COSMETIC_THEMES[themeId] || COSMETIC_THEMES.theme_emerald;
}

export function getBadgeStyle(badgeId) {
  return COSMETIC_BADGES[badgeId] || null;
}

export function formatPricePen(priceCents, currency = 'PEN') {
  const cents = Number(priceCents || 0);
  if (!Number.isFinite(cents) || cents <= 0) return 'Incluido';
  const amount = (cents / 100).toFixed(2);
  if (String(currency).toUpperCase() === 'USD') return `$${amount}`;
  return `S/ ${amount}`;
}
