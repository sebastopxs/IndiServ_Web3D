/**
 * Supabase Edge Function: payment-webhook
 * ============================================================================
 * Receptor antifraude de webhooks firmados (Stripe / MercadoPago / Culqi)
 * para acreditar compras reales en public.user_entitlements de forma idempotente.
 *
 * Secretos soportados (configurar según pasarela activa en Supabase Secrets):
 *   STRIPE_WEBHOOK_SECRET        : whsec_... (firma Stripe-Signature HMAC-SHA256)
 *   MERCADOPAGO_WEBHOOK_SECRET   : secreto HMAC-SHA256 de MercadoPago (x-signature)
 *   CULQI_WEBHOOK_SECRET         : secreto HMAC-SHA256 de Culqi (x-culqi-signature)
 */

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

function timingSafeEqualHex(a: string, b: string): boolean {
  const sa = a.trim().toLowerCase();
  const sb = b.trim().toLowerCase();
  if (!sa || sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  return diff === 0;
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function verifyStripeSig(rawBody: string, header: string, secret: string): Promise<boolean> {
  const parts = Object.fromEntries(
    header.split(",").map((kv) => {
      const idx = kv.indexOf("=");
      return idx > 0 ? [kv.slice(0, idx).trim(), kv.slice(idx + 1).trim()] : ["", ""];
    })
  );
  const ts = Number(parts.t || 0);
  const v1 = parts.v1 || "";
  if (!ts || !v1 || Math.abs(Math.floor(Date.now() / 1000) - ts) > 300) return false;
  const expected = await hmacSha256Hex(secret, `${ts}.${rawBody}`);
  return timingSafeEqualHex(expected, v1);
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, error: "Método no permitido." }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  const rawBody = await req.text();
  if (rawBody.length > 64 * 1024) {
    return new Response(JSON.stringify({ ok: false, error: "Payload excede límite." }), {
      status: 413,
      headers: { "Content-Type": "application/json" },
    });
  }

  const url = new URL(req.url);
  const provider = String(url.searchParams.get("provider") || "").trim().toLowerCase();
  if (provider !== "stripe" && provider !== "mercadopago" && provider !== "culqi") {
    return new Response(JSON.stringify({ ok: false, error: "Proveedor no soportado." }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceKey) {
    return new Response(JSON.stringify({ ok: false, error: "Configuración interna incompleta." }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }

  // Verificar firma criptográfica obligatoria según proveedor
  let verified = false;
  if (provider === "stripe") {
    const secret = (Deno.env.get("STRIPE_WEBHOOK_SECRET") || "").trim();
    const sig = req.headers.get("stripe-signature") || "";
    if (secret && sig) verified = await verifyStripeSig(rawBody, sig, secret);
  } else if (provider === "mercadopago") {
    const secret = (Deno.env.get("MERCADOPAGO_WEBHOOK_SECRET") || "").trim();
    const sigHdr = req.headers.get("x-signature") || "";
    const reqId = req.headers.get("x-request-id") || "";
    const parsedHdr = Object.fromEntries(
      sigHdr.split(",").map((kv) => {
        const idx = kv.indexOf("=");
        return idx > 0 ? [kv.slice(0, idx).trim(), kv.slice(idx + 1).trim()] : ["", ""];
      })
    );
    const dataId = url.searchParams.get("data.id") || "";
    if (secret && parsedHdr.ts && parsedHdr.v1 && dataId) {
      const manifest = `id:${dataId};request-id:${reqId};ts:${parsedHdr.ts};`;
      const expected = await hmacSha256Hex(secret, manifest);
      verified = timingSafeEqualHex(expected, parsedHdr.v1);
    }
  } else if (provider === "culqi") {
    const secret = (Deno.env.get("CULQI_WEBHOOK_SECRET") || "").trim();
    const sig = req.headers.get("x-culqi-signature") || "";
    if (secret && sig) {
      const expected = await hmacSha256Hex(secret, rawBody);
      verified = timingSafeEqualHex(expected, sig);
    }
  }

  if (!verified) {
    return new Response(JSON.stringify({ ok: false, error: "Firma de webhook inválida o secreto no configurado." }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  // deno-lint-ignore no-explicit-any
  let evt: any;
  try {
    evt = JSON.parse(rawBody);
  } catch {
    return new Response(JSON.stringify({ ok: false, error: "JSON inválido." }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  // Normalizar metadatos de pago (dni, item_id, external_payment_id, amount_cents, currency)
  const obj = evt?.data?.object || evt?.data || evt || {};
  const meta = obj?.metadata || evt?.metadata || {};
  const dni = String(meta?.dni || "").trim();
  const itemId = String(meta?.item_id || "").trim();
  const externalId = String(obj?.id || evt?.id || "").trim();
  const amountCents = Number(obj?.amount_total ?? obj?.amount ?? 0);
  const currency = String(obj?.currency || "PEN").toUpperCase().slice(0, 8);

  if (!/^\d{8}$/.test(dni) || !itemId || !externalId || !Number.isFinite(amountCents) || amountCents <= 0) {
    return new Response(JSON.stringify({ ok: true, ignored: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: res, error } = await admin.rpc("otorgar_entitlement_pago", {
    p_provider: provider,
    p_external_payment_id: externalId,
    p_dni: dni,
    p_item_id: itemId,
    p_amount_cents: Math.round(amountCents),
    p_currency: currency,
  });

  if (error || !res?.ok) {
    return new Response(JSON.stringify({ ok: false, error: res?.error || "Error acreditando compra." }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  return new Response(JSON.stringify({ ok: true, granted: res }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});
