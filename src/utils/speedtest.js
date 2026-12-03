/**
 * speedtest.js — Motor multi-flujo estilo Ookla (Ping, Jitter, Pérdida, Bajada y Subida Mbps)
 * para Web3D y APK Android. Opera 100% en memoria contra speed.cloudflare.com (HTTPS).
 *
 * Usa 8 flujos paralelos de bajada (7.5 s, descartando 1.5 s de TCP slow-start)
 * y 4 flujos paralelos de subida (6.5 s, descartando 1.2 s) para saturar conexiones
 * de fibra de 300–1000 Mbps y emitir muestras en vivo cada ~100 ms.
 */

function randomNonce() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function median(arr) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function linkAbort(parentSignal, childController) {
  if (!parentSignal) return () => {};
  if (parentSignal.aborted) {
    childController.abort();
    return () => {};
  }
  const onAbort = () => childController.abort();
  parentSignal.addEventListener('abort', onAbort, { once: true });
  return () => parentSignal.removeEventListener('abort', onAbort);
}

export async function runInternetSpeedTest({ onProgress, onSample, signal } = {}) {
  const notify = (phase, label) => {
    try {
      onProgress?.({ phase, label });
    } catch {
      // noop
    }
  };

  const emit = (payload) => {
    try {
      onSample?.(payload);
    } catch {
      // noop
    }
  };

  // 0. Metadatos ISP / nodo más cercano
  let isp = '';
  let server = 'Cloudflare Edge';
  notify('ping', 'Detectando servidor más cercano…');
  emit({ phase: 'ping', mbps: 0, progress: 0.02, isp, server });
  try {
    const metaCtrl = new AbortController();
    const unlinkMeta = linkAbort(signal, metaCtrl);
    const metaTimer = setTimeout(() => metaCtrl.abort(), 3500);
    try {
      const resp = await fetch(`https://speed.cloudflare.com/meta?t=${randomNonce()}`, {
        cache: 'no-store',
        signal: metaCtrl.signal,
      });
      if (resp.ok) {
        const meta = await resp.json();
        isp = String(meta?.asOrganization || '').trim();
        const city = String(meta?.city || '').trim();
        const colo = String(meta?.colo || '').trim();
        if (city && colo) server = `Cloudflare ${city} (${colo})`;
        else if (colo) server = `Cloudflare (${colo})`;
      }
    } finally {
      clearTimeout(metaTimer);
      unlinkMeta();
    }
  } catch {
    if (signal?.aborted) return { ok: false, aborted: true };
  }

  // 1. Calentamiento TLS + 8 muestras de latencia (Ping mediana, Jitter, Pérdida)
  notify('ping', 'Midiendo ping y jitter…');
  for (let w = 0; w < 2; w++) {
    if (signal?.aborted) return { ok: false, aborted: true };
    try {
      const r = await fetch(`https://speed.cloudflare.com/__down?bytes=0&t=${randomNonce()}`, {
        cache: 'no-store',
        signal,
      });
      await r.arrayBuffer();
    } catch (err) {
      if (err?.name === 'AbortError') return { ok: false, aborted: true };
    }
  }

  const rtts = [];
  let failed = 0;
  const totalProbes = 8;

  for (let i = 0; i < totalProbes; i++) {
    if (signal?.aborted) return { ok: false, aborted: true };
    const t0 = performance.now();
    try {
      const resp = await fetch(`https://speed.cloudflare.com/__down?bytes=0&t=${randomNonce()}`, {
        cache: 'no-store',
        signal,
      });
      await resp.arrayBuffer();
      rtts.push(performance.now() - t0);
    } catch (err) {
      if (err?.name === 'AbortError') return { ok: false, aborted: true };
      failed += 1;
    }
    emit({
      phase: 'ping',
      mbps: 0,
      progress: 0.05 + 0.1 * ((i + 1) / totalProbes),
      pingMs: rtts.length ? Number(median(rtts).toFixed(1)) : 0,
      isp,
      server,
    });
  }

  if (rtts.length === 0) {
    return { ok: false, error: 'Sin respuesta de internet. Verifica tu Wi-Fi o datos móviles.' };
  }

  const pingMs = Number(median(rtts).toFixed(1));
  let jitterMs = 0;
  if (rtts.length >= 2) {
    let diffSum = 0;
    for (let i = 1; i < rtts.length; i++) {
      diffSum += Math.abs(rtts[i] - rtts[i - 1]);
    }
    jitterMs = Number((diffSum / (rtts.length - 1)).toFixed(1));
  }
  const lossPct = Number(((failed / totalProbes) * 100).toFixed(1));

  // 2. Bajada multi-flujo (8 streams paralelos durante 7.5 s, descartando 1.5 s de slow-start)
  notify('download', 'Midiendo bajada (8 flujos paralelos)…');
  const dlDurationMs = 7500;
  const dlWarmupMs = 1500;
  const dlStreams = 8;
  const dlCtrl = new AbortController();
  const unlinkDl = linkAbort(signal, dlCtrl);

  let dlBytes = 0;
  let dlWarmupBytes = null;
  let dlWarmupTime = null;
  const dlStart = performance.now();
  const dlHistory = [[0, 0]];

  const dlWorker = async () => {
    while (!dlCtrl.signal.aborted) {
      try {
        const resp = await fetch(`https://speed.cloudflare.com/__down?bytes=25000000&t=${randomNonce()}`, {
          cache: 'no-store',
          signal: dlCtrl.signal,
        });
        if (resp.body && typeof resp.body.getReader === 'function') {
          const reader = resp.body.getReader();
          while (!dlCtrl.signal.aborted) {
            const { done, value } = await reader.read();
            if (done) break;
            dlBytes += value?.byteLength || 0;
          }
        } else {
          const buf = await resp.arrayBuffer();
          dlBytes += buf.byteLength;
        }
      } catch {
        if (dlCtrl.signal.aborted) break;
      }
    }
  };

  const dlWorkers = Array.from({ length: dlStreams }, () => dlWorker());
  const dlTicker = setInterval(() => {
    const nowRel = performance.now() - dlStart;
    dlHistory.push([nowRel, dlBytes]);
    if (dlWarmupBytes === null && nowRel >= dlWarmupMs) {
      dlWarmupBytes = dlBytes;
      dlWarmupTime = nowRel;
    }
    let winT = dlHistory[0][0];
    let winB = dlHistory[0][1];
    for (let i = dlHistory.length - 1; i >= 0; i--) {
      if (nowRel - dlHistory[i][0] >= 700) {
        winT = dlHistory[i][0];
        winB = dlHistory[i][1];
        break;
      }
    }
    const dtSec = Math.max(0.05, (nowRel - winT) / 1000);
    const liveMbps = Number((((dlBytes - winB) * 8) / (dtSec * 1_000_000)).toFixed(2));
    emit({
      phase: 'download',
      mbps: liveMbps,
      progress: 0.15 + 0.45 * Math.min(1, nowRel / dlDurationMs),
      pingMs,
      jitterMs,
      lossPct,
      isp,
      server,
    });
    if (nowRel >= dlDurationMs) {
      dlCtrl.abort();
    }
  }, 100);

  await Promise.allSettled(dlWorkers);
  clearInterval(dlTicker);
  unlinkDl();

  if (signal?.aborted) return { ok: false, aborted: true };

  const dlEndRel = performance.now() - dlStart;
  if (dlBytes <= 0) {
    return { ok: false, error: 'No se pudo completar la prueba de bajada.' };
  }
  const downloadMbps =
    dlWarmupBytes !== null && dlWarmupTime !== null && dlEndRel - dlWarmupTime >= 1500
      ? Number((((dlBytes - dlWarmupBytes) * 8) / (((dlEndRel - dlWarmupTime) / 1000) * 1_000_000)).toFixed(2))
      : Number(((dlBytes * 8) / (Math.max(0.1, dlEndRel / 1000) * 1_000_000)).toFixed(2));

  // 3. Subida multi-flujo (4 streams paralelos de 1 MB durante 6.5 s, confirmados por servidor)
  notify('upload', 'Midiendo subida (4 flujos paralelos)…');
  const upDurationMs = 6500;
  const upWarmupMs = 1200;
  const upStreams = 4;
  const upChunkSize = 1024 * 1024;
  const upPayload = new Uint8Array(upChunkSize);
  for (let i = 0; i < upPayload.length; i += 4096) {
    upPayload[i] = (i * 31) & 255;
  }

  const upCtrl = new AbortController();
  const unlinkUp = linkAbort(signal, upCtrl);

  let upBytes = 0;
  let upWarmupBytes = null;
  let upWarmupTime = null;
  const upStart = performance.now();
  const upHistory = [[0, 0]];

  const upWorker = async () => {
    while (!upCtrl.signal.aborted) {
      try {
        const resp = await fetch(`https://speed.cloudflare.com/__up?t=${randomNonce()}`, {
          method: 'POST',
          body: upPayload,
          cache: 'no-store',
          signal: upCtrl.signal,
        });
        await resp.text().catch(() => '');
        if (resp.ok) {
          upBytes += upChunkSize;
        }
      } catch {
        if (upCtrl.signal.aborted) break;
      }
    }
  };

  const upWorkers = Array.from({ length: upStreams }, () => upWorker());
  const upTicker = setInterval(() => {
    const nowRel = performance.now() - upStart;
    upHistory.push([nowRel, upBytes]);
    if (upWarmupBytes === null && nowRel >= upWarmupMs) {
      upWarmupBytes = upBytes;
      upWarmupTime = nowRel;
    }
    let winT = upHistory[0][0];
    let winB = upHistory[0][1];
    for (let i = upHistory.length - 1; i >= 0; i--) {
      if (nowRel - upHistory[i][0] >= 900) {
        winT = upHistory[i][0];
        winB = upHistory[i][1];
        break;
      }
    }
    const dtSec = Math.max(0.05, (nowRel - winT) / 1000);
    const liveMbps = Number((((upBytes - winB) * 8) / (dtSec * 1_000_000)).toFixed(2));
    emit({
      phase: 'upload',
      mbps: liveMbps,
      progress: 0.6 + 0.4 * Math.min(1, nowRel / upDurationMs),
      pingMs,
      jitterMs,
      lossPct,
      downloadMbps,
      isp,
      server,
    });
    if (nowRel >= upDurationMs) {
      upCtrl.abort();
    }
  }, 100);

  await Promise.allSettled(upWorkers);
  clearInterval(upTicker);
  unlinkUp();

  if (signal?.aborted) return { ok: false, aborted: true };

  const upEndRel = performance.now() - upStart;
  const uploadMbps =
    upWarmupBytes !== null && upWarmupTime !== null && upEndRel - upWarmupTime >= 1500 && upBytes > upWarmupBytes
      ? Number((((upBytes - upWarmupBytes) * 8) / (((upEndRel - upWarmupTime) / 1000) * 1_000_000)).toFixed(2))
      : Number(((upBytes * 8) / (Math.max(0.1, upEndRel / 1000) * 1_000_000)).toFixed(2));

  let qualityLabel = 'Conexión lenta o congestionada';
  let qualityLevel = 'warn';
  if (downloadMbps >= 100 && pingMs <= 50 && jitterMs <= 15 && lossPct === 0) {
    qualityLabel = 'Excelente (Fibra · 4K · Gaming)';
    qualityLevel = 'ok';
  } else if (downloadMbps >= 25 && pingMs <= 90 && lossPct <= 5) {
    qualityLabel = 'Buena (HD · Videollamadas estables)';
    qualityLevel = 'ok';
  } else if (jitterMs > 25 || lossPct > 5) {
    qualityLabel = 'Inestable (Jitter alto o pérdida)';
    qualityLevel = 'warn';
  }

  return {
    ok: true,
    pingMs,
    jitterMs,
    lossPct,
    downloadMbps,
    uploadMbps,
    qualityLabel,
    qualityLevel,
    isp,
    server,
  };
}
