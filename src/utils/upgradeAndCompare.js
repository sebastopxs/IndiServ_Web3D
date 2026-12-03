/**
 * upgradeAndCompare.js — Asistente de Upgrades determinista, Comparador Antes/Después,
 * Analítica de Flota y Exportador Técnico PDF/Impresión con QR 3D real.
 */

import QRCode from 'qrcode';

function escHtml(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function computeUpgradeRecommendations(ticketData) {
  if (!ticketData || typeof ticketData !== 'object') return [];
  const specs = ticketData.specs_json && typeof ticketData.specs_json === 'object' ? ticketData.specs_json : {};
  const recs = [];

  // 1. Análisis de Memoria RAM
  const ramText = String(ticketData.ram || '');
  const ramGbMatch = ramText.match(/(\d+(?:[.,]\d+)?)\s*GB/i);
  const ramGb = Number(specs.ram?.total_gb ?? (ramGbMatch ? Number(ramGbMatch[1].replace(',', '.')) : 0));
  const ramUso = Number(specs.ram?.uso_pct ?? 0);
  const ramSlotsTot = Number(specs.ram?.ranuras_totales ?? 0);
  const ramSlotsUsed = Number(specs.ram?.ranuras ?? ticketData.components?.['Memoria RAM']?.populated_slots ?? 0);
  const freeSlots = ramSlotsTot > 0 ? Math.max(0, ramSlotsTot - ramSlotsUsed) : 0;

  if (ramGb > 0 && ramGb <= 8.5) {
    recs.push({
      priority: 'alta',
      component: 'Memoria RAM',
      title: `Ampliar a 16 GB${freeSlots > 0 ? ` (${freeSlots} ranura libre)` : ''}`,
      detail: `Con ${ramGb} GB actuales, subir a 16 GB en Dual-Channel reduce paginación en disco y acelera multitarea.`,
    });
  } else if (ramUso >= 82) {
    recs.push({
      priority: 'media',
      component: 'Memoria RAM',
      title: `Alta presión de RAM (${Math.round(ramUso)}%)`,
      detail: 'Considere ampliar memoria o cerrar procesos residentes pesados para mantener fluidez.',
    });
  }

  // 2. Análisis de Almacenamiento (HDD -> SSD y saturación >= 85%)
  const storageText = String(ticketData.almacenamiento || '');
  const isHdd = /\bhdd\b|mecánic|mecanico|5400\s*rpm|7200\s*rpm/i.test(storageText) && !/ssd|nvme/i.test(storageText);
  if (isHdd) {
    recs.push({
      priority: 'alta',
      component: 'Almacenamiento',
      title: 'Migrar disco mecánico (HDD) a SSD NVMe / SATA',
      detail: 'Cambiar el sistema a SSD multiplica de 5× a 15× los tiempos de arranque y apertura de programas.',
    });
  }
  const parts = Array.isArray(specs.discos?.particiones) ? specs.discos.particiones : [];
  for (const p of parts) {
    const pct = Number(p?.porcentaje ?? p?.uso_pct ?? 0);
    if (pct >= 85) {
      recs.push({
        priority: pct >= 92 ? 'alta' : 'media',
        component: 'Almacenamiento',
        title: `Partición ${p.punto_montaje || 'Principal'} al ${Math.round(pct)}%`,
        detail: 'Dejar al menos 15–20% libre protege la vida útil del controlador SSD y evita lentitud.',
      });
    }
  }

  // 3. Análisis Térmico / Batería
  const diagLow = `${ticketData.diagnostico || ''} ${ticketData.solucion || ''}`.toLowerCase();
  if (/throttling|sobrecalent|temperatura alta|calor excesivo/.test(diagLow)) {
    recs.push({
      priority: 'alta',
      component: 'Refrigeración',
      title: 'Mantenimiento térmico y pasta térmica nueva',
      detail: 'Prioriza limpieza de ventiladores y cambio de pasta térmica antes de invertir en otro upgrade.',
    });
  }
  if (specs.bateria?.salud && /degradad|mal|reemplaz|baja/i.test(String(specs.bateria.salud))) {
    recs.push({
      priority: 'media',
      component: 'Batería',
      title: 'Evaluar reemplazo preventivo de batería',
      detail: `Estado reportado: ${specs.bateria.salud}.`,
    });
  }

  if (recs.length === 0) {
    recs.push({
      priority: 'info',
      component: 'Balance General',
      title: 'Configuración equilibrada sin cuellos de botella críticos',
      detail: 'Los subsistemas principales operan dentro de márgenes saludables.',
    });
  }
  return recs;
}

export function compareTickets(ticketA, ticketB) {
  if (!ticketA || !ticketB) return null;
  const tA = ticketA.fecha_creacion ? new Date(ticketA.fecha_creacion).getTime() : 0;
  const tB = ticketB.fecha_creacion ? new Date(ticketB.fecha_creacion).getTime() : 0;
  // Orden cronológico automático: before = más antiguo, after = más reciente
  const [before, after] = tA <= tB ? [ticketA, ticketB] : [ticketB, ticketA];

  const scoreBefore = Number(before.health_score ?? 100);
  const scoreAfter = Number(after.health_score ?? 100);
  const healthDelta = scoreAfter - scoreBefore;

  const errsBefore = Array.isArray(before.specs_json?.errores_detectados)
    ? before.specs_json.errores_detectados.map((e) => String(e?.mensaje || '').trim()).filter(Boolean)
    : [];
  const errsAfter = Array.isArray(after.specs_json?.errores_detectados)
    ? after.specs_json.errores_detectados.map((e) => String(e?.mensaje || '').trim()).filter(Boolean)
    : [];

  const setBefore = new Set(errsBefore);
  const setAfter = new Set(errsAfter);
  const resolvedErrors = errsBefore.filter((m) => !setAfter.has(m));
  const newErrors = errsAfter.filter((m) => !setBefore.has(m));
  const persistentErrors = errsAfter.filter((m) => setBefore.has(m));

  const specChanges = [];
  const pairs = [
    ['CPU', before.cpu, after.cpu],
    ['RAM', before.ram, after.ram],
    ['GPU', before.gpu, after.gpu],
    ['Almacenamiento', before.almacenamiento, after.almacenamiento],
  ];
  for (const [label, v1, v2] of pairs) {
    if (String(v1 || '').trim() !== String(v2 || '').trim()) {
      specChanges.push({ label, before: v1 || 'N/D', after: v2 || 'N/D' });
    }
  }

  let verdict = 'Sin cambios relevantes';
  if (healthDelta > 0 || (resolvedErrors.length > 0 && newErrors.length === 0)) {
    verdict = `Mejora confirmada (${healthDelta >= 0 ? `+${healthDelta}` : healthDelta} pts)`;
  } else if (healthDelta < 0 || newErrors.length > 0) {
    verdict = `Degradación detectada (${healthDelta} pts)`;
  }

  return {
    before,
    after,
    scoreBefore,
    scoreAfter,
    healthDelta,
    resolvedErrors,
    newErrors,
    persistentErrors,
    specChanges,
    verdict,
  };
}

export function computeFleetAnalytics(tickets, classifyFn) {
  const counts = { desktop: 0, laptop: 0, phone: 0 };
  let criticalCount = 0;
  let warnCount = 0;
  const faultFreq = new Map();

  for (const item of tickets || []) {
    const kind = classifyFn(item);
    if (kind in counts) counts[kind] += 1;
    const score = Number(item.health_score ?? 100);
    if (score < 55) criticalCount += 1;
    else if (score < 80) warnCount += 1;

    const errs = Array.isArray(item.specs_json?.errores_detectados) ? item.specs_json.errores_detectados : [];
    for (const e of errs) {
      const area = String(e?.area || 'General').trim();
      faultFreq.set(area, (faultFreq.get(area) || 0) + 1);
    }
  }

  let topFault = 'Sin fallas recurrentes';
  let topFaultCount = 0;
  for (const [area, n] of faultFreq.entries()) {
    if (n > topFaultCount) {
      topFault = area;
      topFaultCount = n;
    }
  }

  return {
    counts,
    criticalCount,
    warnCount,
    topFault,
    topFaultCount,
  };
}

export async function openTechnicalPdfReport(ticketData, user = null) {
  if (!ticketData) return;
  const ticketId = String(ticketData.id_ticket || ticketData.ticket_id || 'TKT-DEMO');
  const baseUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://indiserv-web3d.vercel.app/';

  let shareToken = String(ticketData.share_token || '').trim();
  if (!shareToken && typeof window !== 'undefined') {
    try {
      const hp = new URLSearchParams(String(window.location.hash || '').replace(/^#/, ''));
      shareToken = hp.get('st')?.trim() || '';
    } catch {
      // noop
    }
  }
  const shareUrl = `${baseUrl}?ticket=${encodeURIComponent(ticketId)}${
    shareToken ? `#st=${encodeURIComponent(shareToken)}` : ''
  }`;

  let qrSvg = '';
  try {
    qrSvg = await QRCode.toString(shareUrl, {
      type: 'svg',
      width: 112,
      margin: 1,
      color: { dark: '#0f172a', light: '#ffffff' },
    });
  } catch {
    // fallback sin QR si falla el generador
  }

  const safeImgRe = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
  const isPro = String(user?.plan_tier || '').toLowerCase() === 'pro';
  const safeBanner =
    typeof user?.banner_data === 'string' && safeImgRe.test(user.banner_data.trim())
      ? user.banner_data.trim()
      : '';
  const safeAvatar =
    typeof user?.avatar_data === 'string' && safeImgRe.test(user.avatar_data.trim())
      ? user.avatar_data.trim()
      : '';
  const bannerHtml = safeBanner
    ? `<div class="cover-banner"><img src="${escHtml(safeBanner)}" alt="Portada del operador" /></div>`
    : '';
  const operatorBrand =
    isPro || user?.nickname || safeAvatar
      ? `<div class="pro-brand ${isPro ? 'is-pro' : ''}">
           ${safeAvatar ? `<img class="op-avatar" src="${escHtml(safeAvatar)}" alt="Avatar" />` : ''}
           <div>
             ${isPro ? '<span class="pro-chip">OPERADOR PRO VERIFICADO</span>' : '<span class="op-chip">OPERADOR TÉCNICO</span>'}
             <strong>${escHtml(user?.nickname || 'Operador IndiServ')}</strong>
             ${user?.bio ? `<p>${escHtml(user.bio)}</p>` : ''}
           </div>
         </div>`
      : '';

  const upgrades = computeUpgradeRecommendations(ticketData);
  const comps = ticketData.components && typeof ticketData.components === 'object' ? ticketData.components : {};
  const compRows = Object.entries(comps)
    .map(
      ([name, c]) => `
        <tr>
          <td><strong>${escHtml(name)}</strong></td>
          <td>${escHtml(c?.specs || 'N/D')}</td>
          <td>${escHtml(c?.diagnostic || 'Sin alertas')}</td>
        </tr>`
    )
    .join('');

  const upRows = upgrades
    .map(
      (u) => `<li><strong>[${escHtml(u.priority.toUpperCase())}] ${escHtml(u.component)}:</strong> ${escHtml(u.title)} — ${escHtml(u.detail)}</li>`
    )
    .join('');

  const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<title>Reporte Técnico ${escHtml(ticketId)} — IndiServ Analytica</title>
<style>
  * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
  body { margin: 28px; color: #0f172a; background: #fff; font-size: 12px; line-height: 1.45; }
  .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #0f172a; padding-bottom: 14px; margin-bottom: 16px; gap: 16px; }
  .title h1 { margin: 0; font-size: 20px; letter-spacing: -0.02em; }
  .title p { margin: 4px 0 0; color: #475569; font-size: 11px; }
  .qr-box { text-align: center; border: 1px solid #cbd5e1; border-radius: 10px; padding: 6px; }
  .qr-box span { display: block; font-size: 9px; color: #475569; margin-top: 2px; font-family: monospace; }
  .cover-banner { width: 100%; height: 112px; border-radius: 12px; overflow: hidden; margin-bottom: 12px; border: 1px solid #cbd5e1; }
  .cover-banner img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .pro-brand { display: flex; align-items: center; gap: 10px; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; padding: 10px 14px; margin-bottom: 14px; }
  .pro-brand.is-pro { background: #fffbeb; border-color: #f59e0b; }
  .op-avatar { width: 42px; height: 42px; border-radius: 999px; object-fit: cover; border: 2px solid #cbd5e1; }
  .pro-chip { display: inline-block; background: #f59e0b; color: #fff; font-size: 9px; font-weight: 700; padding: 2px 6px; border-radius: 4px; margin-right: 6px; }
  .op-chip { display: inline-block; background: #0f172a; color: #fff; font-size: 9px; font-weight: 700; padding: 2px 6px; border-radius: 4px; margin-right: 6px; }
  .pro-brand p { margin: 4px 0 0; color: #475569; font-size: 11px; }
  .pro-brand.is-pro p { color: #78350f; }
  .kpi-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 16px; }
  .kpi { border: 1px solid #cbd5e1; border-radius: 10px; padding: 10px; }
  .kpi small { display: block; color: #64748b; text-transform: uppercase; font-size: 9px; letter-spacing: 0.08em; }
  .kpi strong { font-size: 16px; font-family: monospace; }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.08em; color: #0f172a; margin: 16px 0 8px; border-left: 3px solid #10b981; padding-left: 8px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
  th, td { border: 1px solid #e2e8f0; padding: 7px 9px; text-align: left; vertical-align: top; }
  th { background: #f8fafc; font-size: 10px; text-transform: uppercase; color: #475569; }
  .box { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; padding: 10px 12px; }
  ul { margin: 6px 0 0; padding-left: 18px; }
  li { margin-bottom: 4px; }
  .footer { margin-top: 20px; padding-top: 10px; border-top: 1px solid #e2e8f0; font-size: 10px; color: #64748b; display: flex; justify-content: space-between; }
  @media print { body { margin: 12mm; } }
</style>
</head>
<body>
  ${bannerHtml}
  <div class="header">
    <div class="title">
      <h1>IndiServ Analytica — Reporte Técnico Certificado</h1>
      <p>Ticket: <strong>${escHtml(ticketId)}</strong> · Fecha: ${escHtml(ticketData.scan_date || 'En vivo')} · Estado: ${escHtml(ticketData.system_status || 'Evaluado')}</p>
    </div>
    ${qrSvg ? `<div class="qr-box">${qrSvg}<span>Visor 3D QR${shareToken ? ' (72 h)' : ''}</span></div>` : ''}
  </div>
  ${operatorBrand}
  <div class="kpi-grid">
    <div class="kpi"><small>Índice de Salud Global</small><strong>${escHtml(ticketData.health_score ?? 100)}/100</strong></div>
    <div class="kpi"><small>CPU</small><strong>${escHtml(String(ticketData.cpu || 'N/D').slice(0, 36))}</strong></div>
    <div class="kpi"><small>RAM / Almacenamiento</small><strong>${escHtml(String(ticketData.ram || 'N/D').slice(0, 36))}</strong></div>
  </div>
  <h2>Dictamen y Guía de Solución</h2>
  <div class="box">
    <p><strong>Hallazgo:</strong> ${escHtml(ticketData.diagnostico || 'Sin hallazgos críticos registrados.')}</p>
    <p><strong>Solución recomendada:</strong> ${escHtml(ticketData.solucion || 'Operación nominal.')}</p>
  </div>
  <h2>Auditoría por Subsistema</h2>
  <table>
    <thead><tr><th>Componente</th><th>Especificaciones</th><th>Dictamen</th></tr></thead>
    <tbody>${compRows || '<tr><td colspan="3">Sin componentes detallados.</td></tr>'}</tbody>
  </table>
  <h2>Asistente de Upgrades (Determinista)</h2>
  <div class="box"><ul>${upRows}</ul></div>
  <div class="footer">
    <span>Generado por IndiServ Analytica · Visor 3D: ${escHtml(shareUrl)}</span>
    <span>Documento técnico sin datos sensibles del operador</span>
  </div>
</body>
</html>`;

  const w = window.open('', '_blank', 'width=920,height=780');
  if (!w) {
    window.print();
    return;
  }
  w.document.open();
  w.document.write(html);
  w.document.close();
  w.focus();
  setTimeout(() => {
    try {
      w.print();
    } catch {
      // noop
    }
  }, 260);
}
