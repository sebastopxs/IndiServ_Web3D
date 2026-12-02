/**
 * speedtest.js — Test de Velocidad de Internet (Ping, Jitter, Pérdida, Bajada y Subida Mbps)
 * para Web3D y APK Android. Opera 100% en memoria contra speed.cloudflare.com (HTTPS).
 */

function randomNonce() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function runInternetSpeedTest({ onProgress, signal } = {}) {
  const notify = (phase, label) => {
    try {
      onProgress?.({ phase, label });
    } catch {
      // noop
    }
  };

  // 1. Calentamiento TLS + 6 muestras de latencia (Ping, Jitter y Pérdida)
  notify('ping', 'Midiendo ping y jitter (6 muestras)…');
  try {
    await fetch(`https://speed.cloudflare.com/__down?bytes=0&t=${randomNonce()}`, {
      cache: 'no-store',
      signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') return { ok: false, aborted: true };
  }

  const rtts = [];
  let failed = 0;
  const totalProbes = 6;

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
  }

  if (rtts.length === 0) {
    return { ok: false, error: 'Sin respuesta de internet. Verifica tu Wi-Fi o datos móviles.' };
  }

  const pingMs = Number((rtts.reduce((a, b) => a + b, 0) / rtts.length).toFixed(1));
  let jitterMs = 0;
  if (rtts.length >= 2) {
    let diffSum = 0;
    for (let i = 1; i < rtts.length; i++) {
      diffSum += Math.abs(rtts[i] - rtts[i - 1]);
    }
    jitterMs = Number((diffSum / (rtts.length - 1)).toFixed(1));
  }
  const lossPct = Number(((failed / totalProbes) * 100).toFixed(1));

  // 2. Bajada (10 MB en streaming hacia memoria)
  notify('download', 'Midiendo velocidad de bajada (10 MB)…');
  let downloadMbps;
  try {
    const tDl0 = performance.now();
    const resp = await fetch(`https://speed.cloudflare.com/__down?bytes=10000000&t=${randomNonce()}`, {
      cache: 'no-store',
      signal,
    });
    let totalBytes = 0;
    if (resp.body && typeof resp.body.getReader === 'function') {
      const reader = resp.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value?.byteLength || 0;
      }
    } else {
      const buf = await resp.arrayBuffer();
      totalBytes = buf.byteLength;
    }
    const elapsedSec = Math.max(0.01, (performance.now() - tDl0) / 1000);
    downloadMbps = Number(((totalBytes * 8) / (elapsedSec * 1_000_000)).toFixed(2));
  } catch (err) {
    if (err?.name === 'AbortError') return { ok: false, aborted: true };
    return { ok: false, error: 'No se pudo completar la prueba de bajada.' };
  }

  // 3. Subida (3 MB desde memoria)
  notify('upload', 'Midiendo velocidad de subida (3 MB)…');
  let uploadMbps;
  try {
    const payload = new Uint8Array(3 * 1024 * 1024);
    for (let i = 0; i < payload.length; i += 4096) {
      payload[i] = (i * 31) & 255;
    }
    const tUp0 = performance.now();
    const resp = await fetch(`https://speed.cloudflare.com/__up?t=${randomNonce()}`, {
      method: 'POST',
      body: payload,
      cache: 'no-store',
      signal,
    });
    await resp.text().catch(() => '');
    const elapsedSec = Math.max(0.01, (performance.now() - tUp0) / 1000);
    uploadMbps = Number(((payload.byteLength * 8) / (elapsedSec * 1_000_000)).toFixed(2));
  } catch (err) {
    if (err?.name === 'AbortError') return { ok: false, aborted: true };
    uploadMbps = 0;
  }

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
  };
}
