/**
 * Supabase Edge Function: auth-otp
 * ============================================================================
 * Orquestador único de autenticación y cuenta segura de IndiServ Analytica:
 *  - register_init          : Valida padrón UNMSM + envía OTP 6 dígitos vía Brevo
 *  - register_verify        : Consumo atómico FOR UPDATE + crea cuenta + dispositivo + sesión 15m
 *  - login_init             : Valida credenciales; si dispositivo confiable -> sesión 15m;
 *                             si dispositivo nuevo -> envía OTP al correo registrado
 *  - login_verify_otp       : Verifica OTP atómico + registra dispositivo confiable + sesión 15m
 *  - session_validate       : Valida token opaco 256-bit ligado a device_hash (reloj PostgreSQL)
 *  - session_logout         : Revoca sesión inmediatamente en PostgreSQL
 *  - profile_get            : Consulta perfil activo (avatar, banner, dispositivos, tickets)
 *  - profile_update_avatar  : Valida magic bytes (PNG/JPEG/WebP <= 75 KB) y guarda avatar
 *  - profile_update_banner  : Valida magic bytes (PNG/JPEG/WebP <= 180 KB) y guarda banner 3:1
 *  - password_change_init   : Valida contraseña actual en sesión + envía OTP Brevo
 *  - password_change_verify : Consume OTP + actualiza contraseña + revoca otras sesiones + alerta
 *  - password_reset_init    : Recuperación desde Login (DNI + correo + anti-enumeración + OTP Brevo)
 *  - password_reset_verify  : Consume OTP + nueva clave + revoca 100% sesiones y dispositivos + alerta
 *  - account_delete_init    : Valida clave actual + confirmación + envía OTP de borrado total
 *  - account_delete_verify  : Consume OTP + borrado atómico en cascada (cuenta + tickets + sesiones)
 *
 * Secretos requeridos en Supabase Edge Functions -> Secrets:
 *   BREVO_API_KEY       : API Key v3 de Brevo (plan gratuito 300/día, 300/hora)
 *   BREVO_SENDER_EMAIL  : Correo remitente verificado en Brevo
 *   OTP_PEPPER          : Clave secreta larga para firmar HMAC-SHA256 de OTPs
 * (SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY son inyectados automáticamente por Supabase).
 */

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const PROD_ORIGINS = [
  "https://indiserv-web3d.vercel.app",
  "https://localhost",
  "capacitor://localhost",
];
const DEV_ORIGINS = [
  "http://localhost",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:4173",
];
const ALLOWED_ORIGINS = new Set(
  Deno.env.get("ALLOW_DEV_CORS") === "true"
    ? [...PROD_ORIGINS, ...DEV_ORIGINS]
    : PROD_ORIGINS
);

function getEnvAdminDnis(): Set<string> {
  const raw = Deno.env.get("ADMIN_DNIS") || "";
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length >= 6)
  );
}

const MAX_REQ_PER_IP_MIN = 45;
const MAX_OTP_PER_HOUR_DNI = 5;
const OTP_RESEND_COOLDOWN_SEC = 60;
const MAX_BODY_BYTES = 8 * 1024;
const MAX_TICKET_BODY_BYTES = 64 * 1024;
const MAX_AVATAR_BODY_BYTES = 120 * 1024;
const MAX_AVATAR_DECODED_BYTES = 75_000;
const MAX_BANNER_BODY_BYTES = 280 * 1024;
const MAX_BANNER_DECODED_BYTES = 180_000;
const PBKDF2_ITERATIONS = 210_000;
const LEGACY_SALT_NAMESPACE = "INDISERV_SALT_2026";
const DUMMY_PBKDF2_HASH =
  "indiserv_pbkdf2$210000$00112233445566778899aabbccddeeff$0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

const HONEY_DNIS = new Set(["00000000", "99999999", "12345678", "87654321", "11111111", "admin", "root"]);
const HONEY_EMAILS = new Set([
  "admin@indiserv.pe",
  "root@indiserv.pe",
  "soporte@indiserv.pe",
  "security@indiserv.pe",
  "administrator@indiserv.pe",
  "admin@unmsm.edu.pe",
]);

function isOriginAllowed(origin: string | null): boolean {
  if (!origin) return true; // Desktop Python / Android nativo sin cabecera Origin
  return ALLOWED_ORIGINS.has(origin.trim());
}

function getCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin");
  const allowedOrigin =
    origin && isOriginAllowed(origin) ? origin : "https://indiserv-web3d.vercel.app";
  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function getClientIp(req: Request): string {
  // Si viene del proxy Vercel autenticado por secreto compartido en tiempo constante, usar la IP real del visitante
  const expectedProxySecret = (Deno.env.get("VERCEL_PROXY_SECRET") || "").trim();
  const providedProxySecret = (req.headers.get("x-proxy-secret") || "").trim();
  const forwardedClientIp = (req.headers.get("x-indiserv-client-ip") || "").trim();
  if (
    expectedProxySecret.length >= 16 &&
    providedProxySecret.length === expectedProxySecret.length &&
    timingSafeEqualStr(providedProxySecret, expectedProxySecret) &&
    /^[0-9a-fA-F:.]{3,64}$/.test(forwardedClientIp)
  ) {
    return forwardedClientIp;
  }
  // Prioriza cabeceras inyectadas por el proxy de borde (sin aceptar x-real-ip manipulable por cliente)
  const cfIp = req.headers.get("cf-connecting-ip")?.trim() || "";
  if (/^[0-9a-fA-F:.]{3,64}$/.test(cfIp)) return cfIp;

  const xff = (req.headers.get("x-forwarded-for") || "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^[0-9a-fA-F:.]{3,64}$/.test(s));
  if (xff.length > 0) return xff[xff.length - 1];

  return "edge-anon";
}

async function ensureMinElapsedMs(startedMs: number, minMs: number, jitterMs = 60): Promise<void> {
  const buf = new Uint16Array(1);
  crypto.getRandomValues(buf);
  const target = minMs + (buf[0] % Math.max(1, jitterMs));
  const wait = Math.max(0, Math.round(target - (performance.now() - startedMs)));
  if (wait > 0) {
    await new Promise((r) => setTimeout(r, wait));
  }
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

const WEAK_PASSWORDS = new Set([
  "12345678",
  "123456789",
  "1234567890",
  "00000000",
  "11111111",
  "12341234",
  "password",
  "password1",
  "password123",
  "qwerty123",
  "qwertyui",
  "admin123",
  "admin1234",
  "indiserv",
  "indiserv1",
  "indiserv123",
  "indiserv2026",
  "abcd1234",
  "abc12345",
  "letmein1",
  "welcome1",
  "unmsm123",
  "unmsm2026",
]);

function validateStrongPassword(pwd: string, dni?: string): string | null {
  const clean = String(pwd || "").trim();
  if (clean.length < 8 || clean.length > 128) {
    return "La contraseña debe tener entre 8 y 128 caracteres.";
  }
  if (
    clean.startsWith("indiserv_v1$") ||
    clean.startsWith("indiserv_pbkdf2$") ||
    clean.startsWith("!oauth_only$")
  ) {
    return "Formato de contraseña no permitido.";
  }
  if (!/[A-Za-z]/.test(clean) || !/\d/.test(clean)) {
    return "La contraseña debe combinar al menos una letra y un número.";
  }
  const lower = clean.toLowerCase();
  if (WEAK_PASSWORDS.has(lower)) {
    return "La contraseña elegida es demasiado común. Usa una combinación más segura.";
  }
  const cleanDni = String(dni || "").trim();
  if (cleanDni.length >= 8 && lower.includes(cleanDni.toLowerCase())) {
    return "La contraseña no debe contener tu número de DNI.";
  }
  return null;
}

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function computeLegacyV1Hash(dni: string, plainPassword: string): Promise<string> {
  const raw = `${LEGACY_SALT_NAMESPACE}::${dni.trim()}::${plainPassword}`;
  return `indiserv_v1$${await sha256Hex(raw)}`;
}

async function hashPasswordPbkdf2(
  secretInput: string,
  pepper: string,
  prefix: "indiserv_pbkdf2" | "indiserv_pbkdf2_v1" = "indiserv_pbkdf2"
): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const keyMat = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(`${pepper}::${secretInput}`),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    keyMat,
    256
  );
  return `${prefix}$${PBKDF2_ITERATIONS}$${toHex(salt)}$${toHex(bits)}`;
}

async function verifyPasswordPbkdf2(secretInput: string, stored: string, pepper: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 4 || (parts[0] !== "indiserv_pbkdf2" && parts[0] !== "indiserv_pbkdf2_v1")) return false;
  const iterations = Number(parts[1]);
  const saltHex = parts[2];
  const expectedHex = parts[3];
  if (!Number.isFinite(iterations) || iterations < 50_000 || iterations > 1_000_000) return false;
  if (!/^[a-f0-9]{16,64}$/i.test(saltHex) || !/^[a-f0-9]{64}$/i.test(expectedHex)) return false;

  const keyMat = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(`${pepper}::${secretInput}`),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: fromHex(saltHex), iterations, hash: "SHA-256" },
    keyMat,
    256
  );
  return timingSafeEqualStr(toHex(bits), expectedHex.toLowerCase());
}

/**
 * Verifica credenciales contra usuarios_app exigiendo contraseña en texto plano (sobre TLS)
 * hacia PBKDF2-210k en servidor, igualando el tiempo de cómputo ante cuentas inexistentes
 * (anti timing-oracle) y evitando doble pasada PBKDF2 en cuentas modernas.
 */
async function verifyUserCredentialsAndMigrate(
  // deno-lint-ignore no-explicit-any
  admin: any,
  dni: string,
  correo: string,
  plainPassword: string,
  pepper: string
): Promise<
  | { ok: true; dni: string; correo: string; nickname: string; avatar_data: string | null; rol: "admin" | "operator" }
  | { ok: false }
> {
  const cleanDni = dni.trim();
  const cleanCorreo = correo.trim().toLowerCase();
  if (!plainPassword || plainPassword.startsWith("indiserv_v1$")) return { ok: false };

  const { data: user, error } = await admin
    .from("usuarios_app")
    .select("dni, correo, nickname, password_hash, avatar_data, rol")
    .eq("dni", cleanDni)
    .maybeSingle();

  if (error || !user || String(user.correo || "").trim().toLowerCase() !== cleanCorreo) {
    // Igualar latencia de CPU (210k iteraciones PBKDF2) para evitar enumeración por tiempo
    await verifyPasswordPbkdf2(plainPassword, DUMMY_PBKDF2_HASH, pepper || "dummy_pepper");
    return { ok: false };
  }

  const stored = String(user.password_hash || "").trim();
  let matched = false;
  let needsUpgrade = false;

  if (stored.startsWith("indiserv_pbkdf2$")) {
    // Una única pasada PBKDF2-210k (sin amplificación de CPU ante contraseña errónea)
    matched = await verifyPasswordPbkdf2(plainPassword, stored, pepper);
  } else if (stored.startsWith("indiserv_pbkdf2_v1$")) {
    // Cuenta migrada en lote desde indiserv_v1$ -> validar legacy wrapped y actualizar a formato limpio
    const legacyCompat = await computeLegacyV1Hash(cleanDni, plainPassword);
    matched = await verifyPasswordPbkdf2(legacyCompat, stored, pepper);
    if (matched) {
      needsUpgrade = true;
    }
  } else if (stored.startsWith("indiserv_v1$") && Deno.env.get("DISABLE_LEGACY_V1_HASH") !== "true") {
    const candidateV1 = await computeLegacyV1Hash(cleanDni, plainPassword);
    if (timingSafeEqualStr(stored, candidateV1)) {
      matched = true;
      needsUpgrade = true;
    } else {
      await verifyPasswordPbkdf2(plainPassword, DUMMY_PBKDF2_HASH, pepper || "dummy_pepper");
    }
  } else {
    await verifyPasswordPbkdf2(plainPassword, DUMMY_PBKDF2_HASH, pepper || "dummy_pepper");
  }

  if (!matched) return { ok: false };

  if (needsUpgrade && pepper) {
    try {
      const upgradedHash = await hashPasswordPbkdf2(plainPassword, pepper);
      await admin.from("usuarios_app").update({ password_hash: upgradedHash }).eq("dni", cleanDni);
    } catch {
      // No bloquear login si falla la migración oportunista
    }
  }

  const resolvedDni = String(user.dni).trim();
  const dbRol = String(user.rol || "operator").trim().toLowerCase();
  const rol: "admin" | "operator" = dbRol === "admin" || getEnvAdminDnis().has(resolvedDni) ? "admin" : "operator";

  return {
    ok: true,
    dni: resolvedDni,
    correo: String(user.correo).trim(),
    nickname: String(user.nickname || "Operador").trim(),
    avatar_data: user.avatar_data || null,
    rol,
  };
}

function isHoney(dni: string, correo = ""): boolean {
  const d = dni.trim().toLowerCase();
  const c = correo.trim().toLowerCase();
  if (HONEY_DNIS.has(d) || HONEY_EMAILS.has(c)) return true;
  return ["canary", "honeypot", "' or ", "1=1", "union select"].some(
    (tok) => d.includes(tok) || c.includes(tok)
  );
}

function toHex(buf: ArrayBuffer | Uint8Array): string {
  const arr = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return toHex(digest);
}

export async function computeOtpHmac(
  pepper: string,
  challengeId: string,
  dni: string,
  proposito: string,
  code: string
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(pepper),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const msg = `${challengeId}:${dni.trim()}:${proposito}:${code.trim()}`;
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(msg));
  return toHex(sig);
}

export function generateOtp6(): string {
  // Rejection sampling para distribución uniforme exacta en [0, 999999]
  const limit = Math.floor(0xffffffff / 1_000_000) * 1_000_000;
  const buf = new Uint32Array(1);
  let val = 0;
  do {
    crypto.getRandomValues(buf);
    val = buf[0];
  } while (val >= limit);
  return String(val % 1_000_000).padStart(6, "0");
}

export function generateSessionToken256(): string {
  const buf = new Uint8Array(32);
  crypto.getRandomValues(buf);
  return toHex(buf);
}

export function maskEmail(email: string): string {
  const [local, domain] = String(email || "").trim().split("@");
  if (!local || !domain) return "***";
  const visible = local.length <= 2 ? local[0] : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

function sanitizePlatform(p: unknown): "desktop" | "android" | "web" {
  const s = String(p || "desktop").toLowerCase().trim();
  if (s === "android" || s === "web") return s;
  return "desktop";
}

function isValidDeviceHash(h: unknown): h is string {
  return typeof h === "string" && /^[a-fA-F0-9]{32,128}$/.test(h.trim());
}

async function logHoneyAlert(
  // deno-lint-ignore no-explicit-any
  admin: any,
  tipo: string,
  detalle: string,
  ip: string
) {
  try {
    const id = `HONEY-OTP-${generateSessionToken256().slice(0, 8).toUpperCase()}`;
    const msg = `[ALERTA-HONEYTOKEN] ${tipo} | ${detalle} | IP: ${ip}`;
    const { error } = await admin.from("security_alerts").insert({
      id_ticket: id,
      tipo,
      sugerencia: msg,
      ip_origen: ip,
    });
    if (error) {
      // Respaldo temporal si aún no se ejecuta la migración 20261201_security_audit_round6.sql
      await admin.from("sugerencias_locales").insert({
        id_ticket: id,
        sugerencia: msg,
      });
    }
  } catch {
    // Nunca interrumpir flujo principal por fallo de logging
  }
}

type OtpPurpose = "register" | "new_device" | "password_change" | "password_reset" | "account_delete";

const MAX_IMAGE_DIM_PX = 2048;
const MAX_IMAGE_TOTAL_PIXELS = 4_000_000;

function extractImageDimensions(
  bytes: Uint8Array,
  kind: "png" | "jpeg" | "webp"
): { width: number; height: number } | null {
  if (kind === "png") {
    if (bytes.length < 24) return null;
    if (bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52) {
      return null;
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: view.getUint32(16, false), height: view.getUint32(20, false) };
  }

  if (kind === "jpeg") {
    let pos = 2;
    while (pos + 4 < bytes.length) {
      while (pos < bytes.length && bytes[pos] !== 0xff) pos++;
      while (pos < bytes.length && bytes[pos] === 0xff) pos++;
      if (pos >= bytes.length) break;
      const marker = bytes[pos++];
      if (marker === 0xd9 || marker === 0xda) break; // EOI / SOS
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
      if (pos + 2 > bytes.length) break;
      const segLen = (bytes[pos] << 8) | bytes[pos + 1];
      if (segLen < 2 || pos + segLen > bytes.length) break;
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof) {
        if (segLen < 7 || pos + 7 > bytes.length) return null;
        const height = (bytes[pos + 3] << 8) | bytes[pos + 4];
        const width = (bytes[pos + 5] << 8) | bytes[pos + 6];
        return { width, height };
      }
      pos += segLen;
    }
    return null;
  }

  if (kind === "webp") {
    if (bytes.length < 30) return null;
    const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
    if (chunk === "VP8 ") {
      if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
      const width = (bytes[26] | (bytes[27] << 8)) & 0x3fff;
      const height = (bytes[28] | (bytes[29] << 8)) & 0x3fff;
      return { width, height };
    }
    if (chunk === "VP8L") {
      if (bytes[20] !== 0x2f) return null;
      const b0 = bytes[21];
      const b1 = bytes[22];
      const b2 = bytes[23];
      const b3 = bytes[24];
      const width = 1 + (b0 | ((b1 & 0x3f) << 8));
      const height = 1 + (((b1 & 0xc0) >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10));
      return { width, height };
    }
    if (chunk === "VP8X") {
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      return { width, height };
    }
    return null;
  }

  return null;
}

function validateImageDataUri(
  raw: unknown,
  maxDecodedBytes: number,
  maxLabelKb: number
): { ok: boolean; value?: string | null; error?: string } {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  const str = String(raw).trim();
  if (!str) return { ok: true, value: null };

  const match = /^data:image\/(webp|jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(str);
  if (!match) {
    return { ok: false, error: "Formato de imagen no permitido. Use PNG, JPEG o WebP." };
  }
  const kind = match[1] as "webp" | "jpeg" | "png";
  const b64 = match[2];
  const approxBytes = Math.floor((b64.length * 3) / 4);
  if (approxBytes <= 0 || approxBytes > maxDecodedBytes) {
    return { ok: false, error: `La imagen supera el límite seguro de ${maxLabelKb} KB tras compresión.` };
  }

  let bytes: Uint8Array;
  try {
    const bin = atob(b64);
    if (bin.length < 12 || bin.length > maxDecodedBytes) {
      return { ok: false, error: "Tamaño de imagen fuera de rango permitido." };
    }
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } catch {
    return { ok: false, error: "Base64 de imagen inválido." };
  }

  const isPng =
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isWebp =
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;

  if (
    (kind === "png" && !isPng) ||
    (kind === "jpeg" && !isJpeg) ||
    (kind === "webp" && !isWebp)
  ) {
    return { ok: false, error: "La firma binaria (magic bytes) no coincide con una imagen válida." };
  }

  const dims = extractImageDimensions(bytes, kind);
  if (
    !dims ||
    dims.width < 1 ||
    dims.height < 1 ||
    dims.width > MAX_IMAGE_DIM_PX ||
    dims.height > MAX_IMAGE_DIM_PX ||
    dims.width * dims.height > MAX_IMAGE_TOTAL_PIXELS
  ) {
    return { ok: false, error: "Las dimensiones de la imagen exceden el límite seguro permitido (máx. 2048 px)." };
  }

  return { ok: true, value: str };
}

function validateAvatarDataUri(raw: unknown): { ok: boolean; value?: string | null; error?: string } {
  return validateImageDataUri(raw, MAX_AVATAR_DECODED_BYTES, 75);
}

function validateBannerDataUri(raw: unknown): { ok: boolean; value?: string | null; error?: string } {
  return validateImageDataUri(raw, MAX_BANNER_DECODED_BYTES, 180);
}

async function requireActiveSession(
  // deno-lint-ignore no-explicit-any
  admin: any,
  // deno-lint-ignore no-explicit-any
  body: any
): Promise<
  | {
      ok: true;
      dni: string;
      correo: string;
      nickname: string;
      avatar_data: string | null;
      rol: "admin" | "operator";
      tokenHash: string;
      deviceHash: string;
    }
  | { ok: false }
> {
  const token = String(body?.session_token || "").trim();
  const deviceHash = String(body?.device_hash || "").trim();
  if (!token || !isValidDeviceHash(deviceHash)) return { ok: false };
  const tokenHash = await sha256Hex(token);
  const { data, error } = await admin.rpc("validar_sesion_15m", {
    p_token_hash: tokenHash,
    p_device_hash: deviceHash,
  });
  if (error || !data?.ok) return { ok: false };
  const resolvedDni = String(data.dni).trim();
  const dbRol = String(data.rol || "operator").trim().toLowerCase();
  const rol: "admin" | "operator" = dbRol === "admin" || getEnvAdminDnis().has(resolvedDni) ? "admin" : "operator";
  return {
    ok: true,
    dni: resolvedDni,
    correo: String(data.correo).trim(),
    nickname: String(data.nickname || "Operador").trim(),
    avatar_data: data.avatar_data || null,
    rol,
    tokenHash,
    deviceHash,
  };
}

async function sendBrevoHtmlEmail(params: {
  toEmail: string;
  subject: string;
  htmlContent: string;
}): Promise<{ ok: boolean; error?: string }> {
  const apiKey = Deno.env.get("BREVO_API_KEY")?.trim();
  const senderEmail = Deno.env.get("BREVO_SENDER_EMAIL")?.trim();
  if (!apiKey || !senderEmail) {
    return {
      ok: false,
      error: "Servicio de correo no configurado en el servidor (BREVO_API_KEY / BREVO_SENDER_EMAIL).",
    };
  }
  try {
    const resp = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "accept": "application/json",
        "content-type": "application/json",
        "api-key": apiKey,
      },
      body: JSON.stringify({
        sender: { name: "IndiServ Analytica", email: senderEmail },
        to: [{ email: params.toEmail }],
        subject: params.subject,
        htmlContent: params.htmlContent,
      }),
    });

    if (!resp.ok) {
      const errTxt = await resp.text().catch(() => "");
      console.error("[auth-otp] Brevo error:", resp.status, errTxt.slice(0, 200));
      return { ok: false, error: `Error al enviar correo (HTTP ${resp.status}).` };
    }
    return { ok: true };
  } catch (err) {
    console.error("[auth-otp] Brevo fetch exception:", err);
    return { ok: false, error: "Error de red al contactar el servicio de correo." };
  }
}

async function sendBrevoOtpEmail(params: {
  toEmail: string;
  code: string;
  proposito: OtpPurpose;
  deviceLabel: string;
}): Promise<{ ok: boolean; error?: string }> {
  const safeDev = params.deviceLabel.replace(/[<>&]/g, "");
  const copyMap: Record<OtpPurpose, { subject: string; heading: string; intro: string; accent: string }> = {
    register: {
      subject: `IndiServ Analytica — Código de verificación de registro: ${params.code}`,
      heading: "Confirma tu registro en IndiServ Analytica",
      intro: "Ingresa este código de 6 dígitos para verificar tu correo y activar tu cuenta:",
      accent: "#34d399",
    },
    new_device: {
      subject: `IndiServ Analytica — Código de acceso en nuevo dispositivo: ${params.code}`,
      heading: "Nuevo inicio de sesión detectado",
      intro: `Detectamos un intento de inicio de sesión desde un dispositivo nuevo (<strong>${safeDev}</strong>). Si fuiste tú, ingresa este código para marcarlo como confiable:`,
      accent: "#22d3ee",
    },
    password_change: {
      subject: `IndiServ Analytica — Código para cambiar tu contraseña: ${params.code}`,
      heading: "Confirmación de cambio de contraseña",
      intro: `Solicitaste cambiar la contraseña de tu cuenta desde <strong>${safeDev}</strong>. Ingresa este código de 6 dígitos para confirmar el cambio:`,
      accent: "#34d399",
    },
    password_reset: {
      subject: `IndiServ Analytica — Código de recuperación de contraseña: ${params.code}`,
      heading: "Recuperación de contraseña solicitada",
      intro: `Recibimos una solicitud para restablecer tu contraseña desde <strong>${safeDev}</strong>. Si fuiste tú, ingresa este código para definir una nueva contraseña:`,
      accent: "#f59e0b",
    },
    account_delete: {
      subject: `IndiServ Analytica — Código IRREVERSIBLE de eliminación de cuenta: ${params.code}`,
      heading: "⚠️ Confirmación de eliminación permanente de cuenta",
      intro: `Solicitaste <strong>eliminar permanentemente</strong> tu cuenta, tu perfil y <strong>todos tus tickets de diagnóstico</strong> desde <strong>${safeDev}</strong>. Esta acción no se puede deshacer:`,
      accent: "#ef4444",
    },
  };

  const c = copyMap[params.proposito];
  const htmlContent = `
    <div style="font-family:Segoe UI,Arial,sans-serif;background:#090c12;color:#e2e8f0;padding:28px;border-radius:12px;max-width:520px;margin:0 auto;">
      <p style="color:${c.accent};font-size:12px;letter-spacing:1.5px;text-transform:uppercase;margin:0 0 8px 0;">INDISERV ANALYTICA · SEGURIDAD</p>
      <h2 style="color:#ffffff;margin:0 0 12px 0;font-size:20px;">${c.heading}</h2>
      <p style="color:#cbd5e1;font-size:14px;line-height:1.5;margin:0 0 20px 0;">${c.intro}</p>
      <div style="background:#101521;border:1px solid ${c.accent}55;border-radius:10px;padding:18px;text-align:center;margin-bottom:20px;">
        <span style="font-family:Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:8px;color:${c.accent};">${params.code}</span>
      </div>
      <p style="color:#94a3b8;font-size:12px;line-height:1.5;margin:0;">
        Este código expira en <strong>10 minutos</strong> y permite un máximo de <strong>5 intentos</strong>.
        Nunca compartas este código. Si no realizaste esta solicitud, ignora este mensaje y revisa la seguridad de tu cuenta.
      </p>
    </div>
  `;

  return sendBrevoHtmlEmail({ toEmail: params.toEmail, subject: c.subject, htmlContent });
}

async function sendBrevoSecurityNotice(params: {
  toEmail: string;
  titulo: string;
  detalle: string;
  accent?: string;
}): Promise<void> {
  const accent = params.accent || "#22d3ee";
  const htmlContent = `
    <div style="font-family:Segoe UI,Arial,sans-serif;background:#090c12;color:#e2e8f0;padding:28px;border-radius:12px;max-width:520px;margin:0 auto;">
      <p style="color:${accent};font-size:12px;letter-spacing:1.5px;text-transform:uppercase;margin:0 0 8px 0;">INDISERV ANALYTICA · ALERTA DE SEGURIDAD</p>
      <h2 style="color:#ffffff;margin:0 0 12px 0;font-size:20px;">${params.titulo}</h2>
      <p style="color:#cbd5e1;font-size:14px;line-height:1.5;margin:0 0 16px 0;">${params.detalle}</p>
      <p style="color:#94a3b8;font-size:12px;line-height:1.5;margin:0;">
        Fecha UTC: ${new Date().toISOString().replace("T", " ").slice(0, 19)} UTC.
      </p>
    </div>
  `;
  await sendBrevoHtmlEmail({
    toEmail: params.toEmail,
    subject: `IndiServ Analytica — ${params.titulo}`,
    htmlContent,
  }).catch(() => {});
}

async function checkDniOtpLimits(
  // deno-lint-ignore no-explicit-any
  admin: any,
  dni: string
): Promise<{ allowed: boolean; waitSec?: number; error?: string }> {
  const oneHourAgo = new Date(Date.now() - 3600_000).toISOString();
  const { data: recent, error } = await admin
    .from("codigos_otp")
    .select("creado_en")
    .eq("dni", dni)
    .gte("creado_en", oneHourAgo)
    .order("creado_en", { ascending: false });

  if (error) return { allowed: true };
  const rows = recent || [];
  if (rows.length >= MAX_OTP_PER_HOUR_DNI) {
    return {
      allowed: false,
      error: "Límite de códigos por hora alcanzado (máx. 5/h). Intenta más tarde.",
    };
  }
  if (rows.length > 0) {
    const lastMs = new Date(rows[0].creado_en).getTime();
    const diffSec = Math.floor((Date.now() - lastMs) / 1000);
    if (diffSec < OTP_RESEND_COOLDOWN_SEC) {
      return {
        allowed: false,
        waitSec: OTP_RESEND_COOLDOWN_SEC - diffSec,
        error: `Espera ${OTP_RESEND_COOLDOWN_SEC - diffSec} s antes de solicitar otro código.`,
      };
    }
  }
  return { allowed: true };
}

Deno.serve(async (req: Request) => {
  const cors = getCorsHeaders(req);

  if (req.method === "OPTIONS") {
    if (!isOriginAllowed(req.headers.get("origin"))) {
      return new Response("Forbidden", { status: 403 });
    }
    return new Response("ok", { headers: cors });
  }

  if (!isOriginAllowed(req.headers.get("origin"))) {
    return new Response(JSON.stringify({ ok: false, error: "Origen no autorizado." }), {
      status: 403,
      headers: { ...cors, "Content-Type": "application/json" },
    });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, error: "Método no permitido." }), {
      status: 405,
      headers: { ...cors, "Content-Type": "application/json" },
    });
  }

  const ip = getClientIp(req);

  const rawText = await req.text();
  if (rawText.length > MAX_BANNER_BODY_BYTES) {
    return new Response(JSON.stringify({ ok: false, error: "Payload demasiado grande." }), {
      status: 413,
      headers: { ...cors, "Content-Type": "application/json" },
    });
  }

  // deno-lint-ignore no-explicit-any
  let body: any;
  try {
    body = JSON.parse(rawText);
  } catch {
    return new Response(JSON.stringify({ ok: false, error: "JSON inválido." }), {
      status: 400,
      headers: { ...cors, "Content-Type": "application/json" },
    });
  }

  const action = String(body?.action || "").trim();
  const maxAllowedBytes =
    action === "profile_update_banner"
      ? MAX_BANNER_BODY_BYTES
      : action === "profile_update_avatar"
      ? MAX_AVATAR_BODY_BYTES
      : action === "tickets_upsert" || action === "suggestion_save"
      ? MAX_TICKET_BODY_BYTES
      : MAX_BODY_BYTES;
  if (rawText.length > maxAllowedBytes) {
    return new Response(JSON.stringify({ ok: false, error: "Payload demasiado grande." }), {
      status: 413,
      headers: { ...cors, "Content-Type": "application/json" },
    });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const otpPepper = Deno.env.get("OTP_PEPPER")?.trim();

  if (!supabaseUrl || !serviceKey) {
    return new Response(
      JSON.stringify({ ok: false, error: "Configuración interna de Supabase incompleta." }),
      { status: 500, headers: { ...cors, "Content-Type": "application/json" } }
    );
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { ...cors, "Content-Type": "application/json" },
    });

  // Rate-limit persistente en PostgreSQL (inmune a cold starts)
  const { data: rlIp } = await admin.rpc("consumir_rate_limit", {
    p_key: `ip:${ip}`,
    p_window_sec: 60,
    p_max_hits: MAX_REQ_PER_IP_MIN,
  });
  if (rlIp && rlIp.allowed === false) {
    return json({ ok: false, error: `Demasiadas solicitudes. Espera ${rlIp.wait_sec || 60} s.` }, 429);
  }

  try {
    // -------------------------------------------------------------------------
    // 1. SESSION VALIDATE (15 min en reloj PostgreSQL + device_hash)
    // -------------------------------------------------------------------------
    if (action === "session_validate") {
      const token = String(body?.session_token || "").trim();
      const deviceHash = String(body?.device_hash || "").trim();
      if (!token || !isValidDeviceHash(deviceHash)) {
        return json({ ok: false });
      }
      const tokenHash = await sha256Hex(token);
      const { data, error } = await admin.rpc("validar_sesion_15m", {
        p_token_hash: tokenHash,
        p_device_hash: deviceHash,
      });
      if (error || !data?.ok) return json({ ok: false });
      const resolvedDni = String(data.dni).trim();
      const dbRol = String(data.rol || "operator").trim().toLowerCase();
      const rol = dbRol === "admin" || getEnvAdminDnis().has(resolvedDni) ? "admin" : "operator";
      return json({
        ok: true,
        user: {
          dni: resolvedDni,
          correo: data.correo,
          nickname: data.nickname,
          avatar_data: data.avatar_data || null,
          rol,
        },
        expires_at: data.expira_en,
        remaining_sec: data.remaining_sec,
      });
    }

    // -------------------------------------------------------------------------
    // 2. SESSION LOGOUT (Revocación inmediata en BD)
    // -------------------------------------------------------------------------
    if (action === "session_logout") {
      const token = String(body?.session_token || "").trim();
      const deviceHash = String(body?.device_hash || "").trim();
      if (token && isValidDeviceHash(deviceHash)) {
        const tokenHash = await sha256Hex(token);
        await admin.rpc("revocar_sesion_15m", {
          p_token_hash: tokenHash,
          p_device_hash: deviceHash,
        });
      }
      // Purga oportunista (~1 de cada 20 cierres de sesión) de registros vencidos en PostgreSQL
      const rbuf = new Uint8Array(1);
      crypto.getRandomValues(rbuf);
      if (rbuf[0] < 13) {
        admin.rpc("purgar_registros_expirados").catch(() => {});
      }
      return json({ ok: true });
    }

    // -------------------------------------------------------------------------
    // 2B. PROFILE GET (Consulta perfil, avatar y conteo de dispositivos/tickets)
    // -------------------------------------------------------------------------
    if (action === "profile_get") {
      const sess = await requireActiveSession(admin, body);
      if (!sess.ok) {
        return json({ ok: false, session_expired: true, error: "Sesión expirada. Vuelva a iniciar sesión." }, 401);
      }
      const { data: prof, error: profErr } = await admin.rpc("obtener_perfil_cuenta", {
        p_dni: sess.dni,
      });
      if (profErr || !prof?.ok) {
        return json({ ok: false, error: prof?.error || "No se pudo cargar el perfil." }, 500);
      }
      const profRol =
        String(prof.rol || "operator").trim().toLowerCase() === "admin" || getEnvAdminDnis().has(sess.dni)
          ? "admin"
          : "operator";
      return json({
        ok: true,
        user: {
          dni: prof.dni,
          correo: prof.correo,
          nickname: prof.nickname,
          avatar_data: prof.avatar_data || null,
          banner_data: prof.banner_data || null,
          rol: profRol,
          bio: prof.bio || "",
          operator_status: prof.operator_status || "online",
          public_profile_enabled: Boolean(prof.public_profile_enabled),
          public_slug: prof.public_slug || null,
          equipped_frame: prof.equipped_frame || "frame_none",
          equipped_overlay: prof.equipped_overlay || "overlay_none",
          equipped_theme: prof.equipped_theme || "theme_emerald",
          equipped_badge: prof.equipped_badge || "badge_none",
          plan_tier: prof.plan_tier || "free",
          owned_items: Array.isArray(prof.owned_items) ? prof.owned_items : [],
          dispositivos_confiables: prof.dispositivos_confiables ?? 0,
          tickets_count: prof.tickets_count ?? 0,
        },
      });
    }

    // -------------------------------------------------------------------------
    // 2C. PROFILE UPDATE AVATAR (Valida magic bytes PNG/JPEG/WebP <= 75 KB)
    // -------------------------------------------------------------------------
    if (action === "profile_update_avatar") {
      const sess = await requireActiveSession(admin, body);
      if (!sess.ok) {
        return json({ ok: false, session_expired: true, error: "Sesión expirada. Vuelva a iniciar sesión." }, 401);
      }
      const { data: rlMedia } = await admin.rpc("consumir_rate_limit", {
        p_key: `profile_media:${sess.dni}`,
        p_window_sec: 600,
        p_max_hits: 10,
      });
      if (rlMedia && rlMedia.allowed === false) {
        return json({ ok: false, error: `Demasiados cambios de imagen. Espera ${rlMedia.wait_sec || 60} s.` }, 429);
      }
      const check = validateAvatarDataUri(body?.avatar_data);
      if (!check.ok) {
        return json({ ok: false, error: check.error }, 400);
      }
      const { data: upd, error: updErr } = await admin.rpc("actualizar_avatar_usuario", {
        p_dni: sess.dni,
        p_avatar_data: check.value ?? null,
      });
      if (updErr || !upd?.ok) {
        return json({ ok: false, error: upd?.error || "No se pudo actualizar la foto de perfil." }, 500);
      }
      return json({ ok: true, avatar_data: upd.avatar_data || null });
    }

    // -------------------------------------------------------------------------
    // 2C-2. PROFILE UPDATE BANNER (Valida magic bytes PNG/JPEG/WebP <= 180 KB)
    // -------------------------------------------------------------------------
    if (action === "profile_update_banner") {
      const sess = await requireActiveSession(admin, body);
      if (!sess.ok) {
        return json({ ok: false, session_expired: true, error: "Sesión expirada. Vuelva a iniciar sesión." }, 401);
      }
      const { data: rlMedia } = await admin.rpc("consumir_rate_limit", {
        p_key: `profile_media:${sess.dni}`,
        p_window_sec: 600,
        p_max_hits: 10,
      });
      if (rlMedia && rlMedia.allowed === false) {
        return json({ ok: false, error: `Demasiados cambios de imagen. Espera ${rlMedia.wait_sec || 60} s.` }, 429);
      }
      const check = validateBannerDataUri(body?.banner_data);
      if (!check.ok) {
        return json({ ok: false, error: check.error }, 400);
      }
      const { data: upd, error: updErr } = await admin.rpc("actualizar_banner_usuario", {
        p_dni: sess.dni,
        p_banner_data: check.value ?? null,
      });
      if (updErr || !upd?.ok) {
        return json({ ok: false, error: upd?.error || "No se pudo actualizar el banner de perfil." }, 500);
      }
      return json({ ok: true, banner_data: upd.banner_data || null });
    }

    // -------------------------------------------------------------------------
    // 2C-3. PROFILE UPDATE LIVE & COSMETICS (Valida propiedad en user_entitlements)
    // -------------------------------------------------------------------------
    if (action === "profile_update_live") {
      const sess = await requireActiveSession(admin, body);
      if (!sess.ok) {
        return json({ ok: false, session_expired: true, error: "Sesión expirada. Vuelva a iniciar sesión." }, 401);
      }
      const { data: rlLive } = await admin.rpc("consumir_rate_limit", {
        p_key: `profile_live:${sess.dni}`,
        p_window_sec: 300,
        p_max_hits: 20,
      });
      if (rlLive && rlLive.allowed === false) {
        return json({ ok: false, error: `Demasiados cambios de perfil. Espera ${rlLive.wait_sec || 60} s.` }, 429);
      }

      const rpcArgs: Record<string, unknown> = {
        p_dni: sess.dni,
        p_nickname: body?.nickname !== undefined ? String(body.nickname).trim().slice(0, 40) : null,
        p_bio: body?.bio !== undefined ? String(body.bio).trim().slice(0, 160) : null,
        p_operator_status: body?.operator_status !== undefined ? String(body.operator_status).trim().toLowerCase() : null,
        p_public_profile_enabled:
          typeof body?.public_profile_enabled === "boolean" ? body.public_profile_enabled : null,
        p_public_slug: body?.public_slug !== undefined ? String(body.public_slug || "").trim().toLowerCase() : null,
        p_equipped_frame: body?.equipped_frame !== undefined ? String(body.equipped_frame).trim() : null,
        p_equipped_overlay: body?.equipped_overlay !== undefined ? String(body.equipped_overlay).trim() : null,
        p_equipped_theme: body?.equipped_theme !== undefined ? String(body.equipped_theme).trim() : null,
        p_equipped_badge: body?.equipped_badge !== undefined ? String(body.equipped_badge).trim() : null,
      };
      const { data: upd, error: updErr } = await admin.rpc("actualizar_perfil_vivo", rpcArgs);
      if (updErr || !upd?.ok) {
        const status = upd?.forbidden ? 403 : upd?.conflict ? 409 : 400;
        return json({ ok: false, forbidden: Boolean(upd?.forbidden), error: upd?.error || "No se pudo actualizar el perfil." }, status);
      }
      return json({ ok: true, profile: upd.profile });
    }

    // -------------------------------------------------------------------------
    // 2C-4. STORE CATALOG, VOUCHER REDEMPTION & ADMIN VOUCHER ISSUER (ANTIFRAUDE)
    // -------------------------------------------------------------------------
    if (action === "store_get_catalog") {
      const sess = await requireActiveSession(admin, body);
      if (!sess.ok) {
        return json({ ok: false, session_expired: true, error: "Sesión expirada. Vuelva a iniciar sesión." }, 401);
      }
      const { data: st, error: stErr } = await admin.rpc("listar_catalogo_y_inventario", {
        p_dni: sess.dni,
      });
      if (stErr || !st?.ok) {
        return json({ ok: false, error: "No se pudo cargar el catálogo cosmético." }, 500);
      }
      return json({
        ok: true,
        catalog: st.catalog || [],
        owned_items: st.owned_items || [],
        plan_tier: st.plan_tier || "free",
      });
    }

    if (action === "store_create_checkout") {
      const sess = await requireActiveSession(admin, body);
      if (!sess.ok) {
        return json({ ok: false, session_expired: true, error: "Sesión expirada. Vuelva a iniciar sesión." }, 401);
      }
      const { data: rlPay } = await admin.rpc("consumir_rate_limit", {
        p_key: `checkout:${sess.dni}`,
        p_window_sec: 600,
        p_max_hits: 10,
      });
      if (rlPay && rlPay.allowed === false) {
        return json({ ok: false, error: `Demasiados intentos de pago. Espera ${rlPay.wait_sec || 60} s.` }, 429);
      }

      const mpToken = (Deno.env.get("MERCADOPAGO_ACCESS_TOKEN") || "").trim();
      if (!mpToken) {
        return json(
          {
            ok: false,
            gateway_unconfigured: true,
            error: "Pagos automáticos aún no activados: falta configurar MERCADOPAGO_ACCESS_TOKEN en Supabase Secrets.",
          },
          503
        );
      }

      const itemId = String(body?.item_id || "").trim();
      if (!/^[a-z0-9_]{3,60}$/.test(itemId)) {
        return json({ ok: false, error: "Artículo inválido." }, 400);
      }

      const { data: itemRow, error: itemErr } = await admin
        .from("cosmetic_catalog")
        .select("item_id, category, nombre, descripcion, price_cents, currency, active")
        .eq("item_id", itemId)
        .eq("active", true)
        .maybeSingle();

      if (itemErr || !itemRow || Number(itemRow.price_cents || 0) <= 0) {
        return json({ ok: false, error: "Artículo no disponible para compra." }, 404);
      }

      const { data: alreadyOwned } = await admin
        .from("user_entitlements")
        .select("item_id")
        .eq("dni", sess.dni)
        .eq("item_id", itemId)
        .maybeSingle();

      if (alreadyOwned) {
        return json({ ok: false, already_owned: true, error: "Ya posees este artículo en tu inventario." }, 409);
      }

      const appBaseUrl = (Deno.env.get("APP_PUBLIC_URL") || "https://indiserv-web3d.vercel.app").replace(/\/$/, "");
      const webhookUrl = `${supabaseUrl.replace(/\/$/, "")}/functions/v1/payment-webhook?provider=mercadopago`;
      const unitPrice = Number((Number(itemRow.price_cents) / 100).toFixed(2));
      const currencyId = String(itemRow.currency || "PEN").toUpperCase();

      const prefPayload = {
        items: [
          {
            id: itemRow.item_id,
            title: `IndiServ Analytica — ${itemRow.nombre}`,
            description: String(itemRow.descripcion || "").slice(0, 200),
            quantity: 1,
            currency_id: currencyId,
            unit_price: unitPrice,
          },
        ],
        payer: {
          email: sess.correo,
        },
        external_reference: `${sess.dni}:${itemRow.item_id}`,
        metadata: {
          dni: sess.dni,
          item_id: itemRow.item_id,
        },
        notification_url: webhookUrl,
        back_urls: {
          success: `${appBaseUrl}/?pago=ok&item=${encodeURIComponent(itemRow.item_id)}`,
          failure: `${appBaseUrl}/?pago=error&item=${encodeURIComponent(itemRow.item_id)}`,
          pending: `${appBaseUrl}/?pago=pendiente&item=${encodeURIComponent(itemRow.item_id)}`,
        },
        auto_return: "approved",
        statement_descriptor: "INDISERV",
      };

      let mpResp: Response;
      try {
        mpResp = await fetch("https://api.mercadopago.com/checkout/preferences", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${mpToken}`,
          },
          body: JSON.stringify(prefPayload),
        });
      } catch {
        return json({ ok: false, error: "No se pudo conectar con Mercado Pago. Intente nuevamente." }, 502);
      }

      const mpData = await mpResp.json().catch(() => null);
      const isSandbox = Deno.env.get("MERCADOPAGO_SANDBOX") === "true" || mpToken.startsWith("TEST-");
      const checkoutUrl = isSandbox
        ? String(mpData?.sandbox_init_point || mpData?.init_point || "")
        : String(mpData?.init_point || "");

      if (!mpResp.ok || !checkoutUrl) {
        console.error("[auth-otp] MercadoPago preference error:", mpResp.status, mpData?.message || mpData?.error);
        return json(
          { ok: false, error: "Mercado Pago rechazó la creación del pago. Verifica tu Access Token." },
          502
        );
      }

      return json({
        ok: true,
        checkout_url: checkoutUrl,
        preference_id: String(mpData?.id || ""),
        sandbox: isSandbox,
        item_id: itemRow.item_id,
        nombre: itemRow.nombre,
        amount_cents: Number(itemRow.price_cents),
        currency: currencyId,
      });
    }

    if (action === "store_redeem_voucher") {
      const sess = await requireActiveSession(admin, body);
      if (!sess.ok) {
        return json({ ok: false, session_expired: true, error: "Sesión expirada. Vuelva a iniciar sesión." }, 401);
      }
      if (!otpPepper || otpPepper.length < 16) {
        return json({ ok: false, error: "Configuración criptográfica incompleta en servidor." }, 500);
      }
      const { data: rlVouch } = await admin.rpc("consumir_rate_limit", {
        p_key: `voucher_redeem:${sess.dni}`,
        p_window_sec: 900,
        p_max_hits: 5,
      });
      if (rlVouch && rlVouch.allowed === false) {
        return json({ ok: false, error: `Demasiados intentos de canje. Espera ${rlVouch.wait_sec || 60} s.` }, 429);
      }
      const rawCode = String(body?.code || "").trim().toUpperCase().replace(/\s+/g, "");
      if (!/^[A-Z0-9-]{8,48}$/.test(rawCode)) {
        return json({ ok: false, error: "Formato de código inválido." }, 400);
      }
      const voucherHash = await computeOtpHmac(otpPepper, "voucher_v1", "store", "redeem", rawCode);
      const { data: red, error: redErr } = await admin.rpc("canjear_voucher_cosmetico", {
        p_dni: sess.dni,
        p_voucher_hash: voucherHash,
      });
      if (redErr || !red?.ok) {
        return json({ ok: false, error: red?.error || "Código inválido, expirado o ya utilizado." }, 400);
      }
      return json({
        ok: true,
        item_id: red.item_id,
        nombre: red.nombre,
        category: red.category,
        plan_tier: red.plan_tier || null,
      });
    }

    if (action === "admin_issue_voucher") {
      const sess = await requireActiveSession(admin, body);
      if (!sess.ok) {
        return json({ ok: false, session_expired: true, error: "Sesión expirada. Vuelva a iniciar sesión." }, 401);
      }
      const isEnvAdmin = getEnvAdminDnis().has(sess.dni);
      if (sess.rol !== "admin" && !isEnvAdmin) {
        return json({ ok: false, forbidden: true, error: "Solo administradores pueden emitir códigos." }, 403);
      }
      if (!otpPepper || otpPepper.length < 16) {
        return json({ ok: false, error: "Configuración criptográfica incompleta en servidor." }, 500);
      }
      const itemId = String(body?.item_id || "").trim();
      const expiresDays = Math.max(1, Math.min(365, Number(body?.expires_days || 30)));
      const note = String(body?.note || "").trim().slice(0, 160);
      const rand = generateSessionToken256().slice(0, 16).toUpperCase();
      const plainCode = `IND-${rand.slice(0, 4)}-${rand.slice(4, 8)}-${rand.slice(8, 12)}-${rand.slice(12, 16)}`;
      const voucherHash = await computeOtpHmac(otpPepper, "voucher_v1", "store", "redeem", plainCode);
      const { data: issued, error: issErr } = await admin.rpc("emitir_voucher_cosmetico", {
        p_admin_dni: sess.dni,
        p_item_id: itemId,
        p_voucher_hash: voucherHash,
        p_expires_days: expiresDays,
        p_note: note,
        p_allow_env_admin: isEnvAdmin,
      });
      if (issErr || !issued?.ok) {
        return json({ ok: false, error: issued?.error || "No se pudo emitir el código." }, issued?.forbidden ? 403 : 400);
      }
      return json({
        ok: true,
        code: plainCode,
        item_id: issued.item_id,
        nombre: issued.nombre,
        category: issued.category,
        expires_days: issued.expires_days,
      });
    }

    // -------------------------------------------------------------------------
    // 2C-4B. ADMIN MIGRATE LEGACY HASHES (Envuelve en lote indiserv_v1$ -> PBKDF2-210k)
    // -------------------------------------------------------------------------
    if (action === "admin_migrate_legacy_hashes") {
      const sess = await requireActiveSession(admin, body);
      if (!sess.ok) {
        return json({ ok: false, session_expired: true, error: "Sesión expirada. Vuelva a iniciar sesión." }, 401);
      }
      const isEnvAdmin = getEnvAdminDnis().has(sess.dni);
      if (sess.rol !== "admin" && !isEnvAdmin) {
        return json({ ok: false, forbidden: true, error: "Solo administradores pueden migrar hashes legacy." }, 403);
      }
      if (!otpPepper || otpPepper.length < 16) {
        return json({ ok: false, error: "Secreto OTP_PEPPER requerido para migrar hashes." }, 500);
      }
      const { data: rlMig } = await admin.rpc("consumir_rate_limit", {
        p_key: `admin_mig:${sess.dni}`,
        p_window_sec: 300,
        p_max_hits: 5,
      });
      if (rlMig && rlMig.allowed === false) {
        return json({ ok: false, error: `Demasiadas solicitudes de migración. Espera ${rlMig.wait_sec || 60} s.` }, 429);
      }

      const batchLimit = Math.max(1, Math.min(40, Number(body?.limit || 20)));
      const { data: legacyRows, error: legErr } = await admin
        .from("usuarios_app")
        .select("dni, password_hash")
        .like("password_hash", "indiserv_v1$%")
        .limit(batchLimit);

      if (legErr) {
        return json({ ok: false, error: "No se pudieron consultar cuentas heredadas." }, 500);
      }

      let migrated = 0;
      for (const row of legacyRows || []) {
        const oldHash = String(row.password_hash || "").trim();
        const rowDni = String(row.dni || "").trim();
        if (!rowDni || !oldHash.startsWith("indiserv_v1$")) continue;
        const wrappedHash = await hashPasswordPbkdf2(oldHash, otpPepper, "indiserv_pbkdf2_v1");
        const { error: updErr } = await admin
          .from("usuarios_app")
          .update({ password_hash: wrappedHash })
          .eq("dni", rowDni)
          .eq("password_hash", oldHash);
        if (!updErr) migrated += 1;
      }

      const { count: remainingCount } = await admin
        .from("usuarios_app")
        .select("dni", { count: "exact", head: true })
        .like("password_hash", "indiserv_v1$%");

      return json({
        ok: true,
        migrated,
        remaining: typeof remainingCount === "number" ? remainingCount : 0,
      });
    }

    // -------------------------------------------------------------------------
    // 2C-5. PUBLIC OPERATOR CARD (Solo identidad visual opcional; CERO DNI/correo/3D)
    // -------------------------------------------------------------------------
    if (action === "public_profile_get") {
      const { data: rlPubProf } = await admin.rpc("consumir_rate_limit", {
        p_key: `pub_prof:${ip}`,
        p_window_sec: 60,
        p_max_hits: 20,
      });
      if (rlPubProf && rlPubProf.allowed === false) {
        return json({ ok: false, error: `Demasiadas consultas. Espera ${rlPubProf.wait_sec || 60} s.` }, 429);
      }
      const slug = String(body?.slug || "").trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9_-]{2,27}$/.test(slug)) {
        return json({ ok: false, error: "Perfil público no encontrado." }, 404);
      }
      const { data: pubRes, error: pubErr } = await admin.rpc("consultar_perfil_publico", {
        p_slug: slug,
      });
      if (pubErr || !pubRes?.ok) {
        return json({ ok: false, error: pubRes?.error || "Perfil público no disponible." }, 404);
      }
      return json({ ok: true, profile: pubRes.profile });
    }

    // -------------------------------------------------------------------------
    // 2D. DEVICES LIST (Lista equipos confiables activos sin exponer device_hash)
    // -------------------------------------------------------------------------
    if (action === "devices_list") {
      const sess = await requireActiveSession(admin, body);
      if (!sess.ok) {
        return json({ ok: false, session_expired: true, error: "Sesión expirada. Vuelva a iniciar sesión." }, 401);
      }
      const { data: devRes, error: devErr } = await admin.rpc("listar_dispositivos_confiables", {
        p_dni: sess.dni,
      });
      if (devErr || !devRes?.ok) {
        return json({ ok: false, error: devRes?.error || "No se pudieron consultar los equipos confiables." }, 500);
      }
      // deno-lint-ignore no-explicit-any
      const rawList = Array.isArray(devRes.devices) ? devRes.devices : [];
      // deno-lint-ignore no-explicit-any
      const devices = rawList.map((d: any) => ({
        id: String(d.id || ""),
        device_label: String(d.device_label || "Dispositivo"),
        plataforma: String(d.plataforma || "desktop"),
        verificado_en: d.verificado_en || null,
        ultimo_uso: d.ultimo_uso || null,
        sesion_activa: Boolean(d.sesion_activa),
        is_current: String(d.device_hash || "") === sess.deviceHash,
      }));
      return json({ ok: true, devices });
    }

    // -------------------------------------------------------------------------
    // 2E. DEVICE REVOKE (Revoca equipo confiable y cierra sus sesiones activas)
    // -------------------------------------------------------------------------
    if (action === "device_revoke") {
      const sess = await requireActiveSession(admin, body);
      if (!sess.ok) {
        return json({ ok: false, session_expired: true, error: "Sesión expirada. Vuelva a iniciar sesión." }, 401);
      }
      const deviceId = String(body?.device_id || "").trim();
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(deviceId)) {
        return json({ ok: false, error: "Identificador de dispositivo inválido." }, 400);
      }
      const { data: revRes, error: revErr } = await admin.rpc("revocar_dispositivo_confiable", {
        p_dni: sess.dni,
        p_device_id: deviceId,
      });
      if (revErr || !revRes?.ok) {
        return json({ ok: false, error: revRes?.error || "No se pudo revocar el dispositivo." }, 400);
      }
      const revokedCurrent = String(revRes.revoked_device_hash || "") === sess.deviceHash;
      const devLabel = String(revRes.device_label || "Dispositivo");
      await sendBrevoSecurityNotice({
        toEmail: sess.correo,
        titulo: "Equipo confiable revocado",
        detalle: `Se revocó el acceso del equipo <strong>${devLabel.replace(/[<>&]/g, "")}</strong> y se cerraron sus sesiones activas. Si vuelve a iniciar sesión desde ese equipo se solicitará un nuevo código OTP.`,
        accent: "#f59e0b",
      });
      return json({
        ok: true,
        revoked_current: revokedCurrent,
        device_label: devLabel,
      });
    }

    // -------------------------------------------------------------------------
    // 2F. TICKETS UPSERT / LIST / PUBLIC GET / SUGGESTIONS / HONEYTOKENS (BOLA-FREE)
    // -------------------------------------------------------------------------
    if (action === "tickets_upsert") {
      const sess = await requireActiveSession(admin, body);
      if (!sess.ok) {
        return json({ ok: false, session_expired: true, error: "Sesión expirada. Vuelva a iniciar sesión." }, 401);
      }
      const payload = body?.ticket;
      if (!payload || typeof payload !== "object") {
        return json({ ok: false, error: "Payload de ticket inválido." }, 400);
      }
      const { data: res, error } = await admin.rpc("guardar_ticket_seguro", {
        p_dni: sess.dni,
        p_payload: payload,
      });
      if (error || !res?.ok) {
        return json({ ok: false, error: res?.error || "No se pudo guardar el ticket." }, 400);
      }
      return json({
        ok: true,
        id_ticket: res.id_ticket,
        share_token: res.share_token || null,
        share_token_expira_en: res.share_token_expira_en || null,
      });
    }

    if (action === "ticket_rotate_share_token") {
      const sess = await requireActiveSession(admin, body);
      if (!sess.ok) {
        return json({ ok: false, session_expired: true, error: "Sesión expirada. Vuelva a iniciar sesión." }, 401);
      }
      const ticketId = String(body?.ticket_id || "").trim();
      const ttlHours = Math.max(1, Math.min(168, Number(body?.ttl_hours || 72)));
      if (!/^[A-Za-z0-9_-]{6,48}$/.test(ticketId)) {
        return json({ ok: false, error: "ID de ticket inválido." }, 400);
      }
      const { data: res, error } = await admin.rpc("rotar_share_token_seguro", {
        p_dni: sess.dni,
        p_ticket_id: ticketId,
        p_ttl_hours: ttlHours,
      });
      if (error || !res?.ok) {
        return json(
          { ok: false, forbidden: Boolean(res?.forbidden), error: res?.error || "No se pudo rotar el enlace." },
          res?.forbidden ? 403 : 400
        );
      }
      return json({
        ok: true,
        id_ticket: res.id_ticket,
        share_token: res.share_token,
        share_token_expira_en: res.share_token_expira_en || null,
      });
    }

    if (action === "tickets_list") {
      const sess = await requireActiveSession(admin, body);
      if (!sess.ok) {
        return json({ ok: false, session_expired: true, error: "Sesión expirada. Vuelva a iniciar sesión." }, 401);
      }
      const limite = Math.max(1, Math.min(200, Number(body?.limit || 120)));
      const { data: res, error } = await admin.rpc("listar_tickets_seguro", {
        p_dni: sess.dni,
        p_limite: limite,
      });
      if (error || !res?.ok) {
        return json({ ok: false, error: "No se pudieron consultar tus tickets." }, 500);
      }
      return json({ ok: true, tickets: res.tickets || [] });
    }

    if (action === "ticket_get_public") {
      const { data: rlPub } = await admin.rpc("consumir_rate_limit", {
        p_key: `pub_tkt:${ip}`,
        p_window_sec: 60,
        p_max_hits: 15,
      });
      if (rlPub && rlPub.allowed === false) {
        return json({ ok: false, error: `Demasiadas consultas. Espera ${rlPub.wait_sec || 60} s.` }, 429);
      }
      const ticketId = String(body?.ticket_id || "").trim();
      const shareToken = String(body?.share_token || "").trim();
      if (!/^[A-Za-z0-9_-]{6,48}$/.test(ticketId)) {
        return json({ ok: false, error: "ID de ticket inválido." }, 400);
      }
      if (shareToken && !/^[a-fA-F0-9]{16,64}$/.test(shareToken)) {
        return json({ ok: false, error: "Token de enlace inválido." }, 400);
      }

      let viewerDni: string | null = null;
      if (body?.session_token && body?.device_hash) {
        const sess = await requireActiveSession(admin, body);
        if (sess.ok) viewerDni = sess.dni;
      }

      const { data: res, error } = await admin.rpc("consultar_ticket_publico", {
        p_ticket_id: ticketId,
        p_share_token: shareToken || null,
        p_viewer_dni: viewerDni,
      });
      if (error || !res?.ok) {
        return json({ ok: false, error: res?.error || "Ticket no encontrado o no autorizado." }, 403);
      }
      return json({ ok: true, ticket: res.ticket });
    }

    if (action === "suggestion_save") {
      const sess = await requireActiveSession(admin, body);
      if (!sess.ok) {
        return json({ ok: false, session_expired: true, error: "Sesión expirada." }, 401);
      }
      const idTicket = String(body?.id_ticket || "").trim();
      const sugerencia = String(body?.sugerencia || "").trim();
      if (idTicket.length < 6 || !sugerencia) {
        return json({ ok: false, error: "Sugerencia inválida." }, 400);
      }
      if (idTicket.toUpperCase().startsWith("HONEY-")) {
        return json({ ok: false, forbidden: true, error: "Identificador reservado del sistema." }, 403);
      }
      const { data: res, error } = await admin.rpc("guardar_sugerencia_segura", {
        p_dni: sess.dni,
        p_id_ticket: idTicket,
        p_sugerencia: sugerencia,
      });
      if (error || !res?.ok) {
        const status = res?.forbidden ? 403 : 400;
        return json({ ok: false, forbidden: Boolean(res?.forbidden), error: res?.error || "No se pudo guardar la sugerencia." }, status);
      }
      return json({ ok: true });
    }

    if (action === "honeytokens_list") {
      const sess = await requireActiveSession(admin, body);
      if (!sess.ok) {
        return json({ ok: false, session_expired: true, error: "Sesión expirada." }, 401);
      }
      const isEnvAdmin = getEnvAdminDnis().has(sess.dni);
      if (sess.rol !== "admin" && !isEnvAdmin) {
        return json(
          {
            ok: false,
            forbidden: true,
            alerts: [],
            error: "Acceso restringido: solo administradores de seguridad pueden consultar alertas Honeytoken.",
          },
          403
        );
      }
      const limite = Math.max(1, Math.min(50, Number(body?.limit || 15)));
      const { data: res, error } = await admin.rpc("listar_alertas_honeytoken_seguro", {
        p_dni: sess.dni,
        p_limite: limite,
        p_allow_env_admin: isEnvAdmin,
      });
      if (error || !res?.ok) {
        return json(
          {
            ok: false,
            forbidden: Boolean(res?.forbidden),
            alerts: [],
            error: res?.error || "No autorizado para consultar alertas Honeytoken.",
          },
          res?.forbidden ? 403 : 500
        );
      }
      return json({ ok: true, alerts: res.alerts || [] });
    }

    if (action === "honey_alert") {
      const tipo = String(body?.tipo || "").trim().toUpperCase().slice(0, 80);
      const allowedClientAlert = /^(DEVTOOLS_|CREDENCIAL_SENUELO_|FUERZA_BRUTA_|LLAVE_ENV_CANARIO_|TICKET_SENUELO_)[A-Z0-9_]+$/.test(
        tipo
      );
      if (!allowedClientAlert) {
        return json({ ok: true }); // Silencioso ante tipos arbitrarios para impedir log flooding
      }
      // Rate-limit exclusivamente por IP (sin techo global único que permita silenciar alertas reales de otros usuarios)
      const { data: rlHoneyIp } = await admin.rpc("consumir_rate_limit", {
        p_key: `honey:${ip}`,
        p_window_sec: 300,
        p_max_hits: 3,
      });
      if (rlHoneyIp && rlHoneyIp.allowed === false) {
        return json({ ok: true }); // Silencioso para no informar al atacante
      }
      const detalle = String(body?.detalle || "").trim().slice(0, 240);
      await logHoneyAlert(admin, tipo, detalle, ip);
      return json({ ok: true });
    }

    // -------------------------------------------------------------------------
    // 2G. BIOMETRIC ENROLL & ROTATING TOKEN LOGIN (CERO PASS-THE-HASH)
    // -------------------------------------------------------------------------
    if (action === "biometric_enroll") {
      const sess = await requireActiveSession(admin, body);
      if (!sess.ok) {
        return json({ ok: false, session_expired: true, error: "Sesión expirada." }, 401);
      }
      const bioToken = generateSessionToken256();
      const bioHash = await sha256Hex(bioToken);
      const { data: res, error } = await admin.rpc("emitir_token_biometrico", {
        p_dni: sess.dni,
        p_device_hash: sess.deviceHash,
        p_bio_token_hash: bioHash,
      });
      if (error || !res?.ok) {
        return json({ ok: false, error: res?.error || "No se pudo emitir el token biométrico." }, 400);
      }
      return json({ ok: true, biometric_token: bioToken });
    }

    if (action === "biometric_login") {
      const dni = String(body?.dni || "").trim();
      const bioToken = String(body?.biometric_token || "").trim();
      const deviceHash = String(body?.device_hash || "").trim();
      if (dni.length < 8 || !/^[a-fA-F0-9]{64}$/.test(bioToken) || !isValidDeviceHash(deviceHash)) {
        return json({ ok: false, error: "Token biométrico inválido." }, 400);
      }
      const oldHash = await sha256Hex(bioToken);
      const nextBioToken = generateSessionToken256();
      const nextBioHash = await sha256Hex(nextBioToken);

      const { data: res, error } = await admin.rpc("consumir_y_rotar_token_biometrico", {
        p_dni: dni,
        p_device_hash: deviceHash,
        p_old_bio_hash: oldHash,
        p_new_bio_hash: nextBioHash,
      });
      if (error || !res?.ok) {
        return json({
          ok: false,
          revoked: true,
          error: "El acceso biométrico fue revocado o expiró. Inicia sesión con tu contraseña.",
        }, 401);
      }

      const sessionToken = generateSessionToken256();
      const tokenHash = await sha256Hex(sessionToken);
      const { data: sess } = await admin.rpc("emitir_sesion_15m", {
        p_dni: res.dni,
        p_device_hash: deviceHash,
        p_token_hash: tokenHash,
      });
      const bioDni = String(res.dni || "").trim();
      const bioRol =
        String(res.rol || "operator").trim().toLowerCase() === "admin" || getEnvAdminDnis().has(bioDni)
          ? "admin"
          : "operator";
      return json({
        ok: true,
        session_token: sessionToken,
        new_biometric_token: nextBioToken,
        expires_at: sess?.expira_en,
        user: {
          dni: bioDni,
          correo: res.correo,
          nickname: res.nickname || "Operador",
          avatar_data: res.avatar_data || null,
          rol: bioRol,
        },
      });
    }

    // -------------------------------------------------------------------------
    // 2H. OAUTH 2.0 SOCIAL (GOOGLE / GITHUB) — CENTRALIZADO CON RATE-LIMIT Y RBAC
    // -------------------------------------------------------------------------
    if (action === "oauth_check_dni") {
      const chkStartedMs = performance.now();
      const { data: rlIp } = await admin.rpc("consumir_rate_limit", {
        p_key: `oauth_dni_ip:${ip}`,
        p_window_sec: 60,
        p_max_hits: 5,
      });
      if (rlIp && rlIp.allowed === false) {
        return json(
          { ok: false, error: `Demasiadas verificaciones de DNI. Espere ${rlIp.wait_sec || 60} s.` },
          429
        );
      }

      const dni = String(body?.dni || "").trim();
      if (!/^\d{8}$/.test(dni)) {
        return json({ ok: false, existe: false, error: "El DNI debe contener exactamente 8 dígitos numéricos." }, 400);
      }

      const { data: rlDni } = await admin.rpc("consumir_rate_limit", {
        p_key: `oauth_dni_val:${dni}`,
        p_window_sec: 300,
        p_max_hits: 4,
      });
      if (rlDni && rlDni.allowed === false) {
        return json(
          { ok: false, error: `Demasiadas consultas para este DNI. Espere ${rlDni.wait_sec || 60} s.` },
          429
        );
      }

      if (isHoney(dni, "")) {
        await logHoneyAlert(admin, "CREDENCIAL_SENUELO_PRE_OAUTH_EDGE", `DNI='${dni}'`, ip);
        await ensureMinElapsedMs(chkStartedMs, 180, 70);
        return json({ ok: true, existe: false });
      }

      const { data: padron } = await admin.rpc("verificar_padron_dni", { p_dni: dni });
      const existe = Boolean(padron?.existe || padron?.ya_registrado);
      await ensureMinElapsedMs(chkStartedMs, 180, 70);
      // Respuesta mínima con latencia igualada (sin exponer si ya tiene cuenta)
      return json({ ok: true, existe });
    }

    if (action === "oauth_login" || action === "oauth_register_dni" || action === "oauth_sync") {
      const { data: rlOauthIp } = await admin.rpc("consumir_rate_limit", {
        p_key: `oauth_sync_ip:${ip}`,
        p_window_sec: 60,
        p_max_hits: 12,
      });
      if (rlOauthIp && rlOauthIp.allowed === false) {
        return json(
          { ok: false, error: `Demasiados intentos OAuth. Espere ${rlOauthIp.wait_sec || 60} s.` },
          429
        );
      }

      const oauthToken = String(body?.oauth_access_token || "").trim();
      const rawDni = String(body?.dni ?? body?.p_dni ?? "").trim();
      const rawNick = String(body?.nickname ?? body?.p_nickname ?? "").trim().slice(0, 40);
      const deviceHash = String(body?.device_hash ?? body?.p_device_hash ?? "").trim();
      const deviceLabel = String(body?.device_label ?? body?.p_device_label ?? "Dispositivo OAuth").trim().slice(0, 80);
      const platRaw = String(body?.plataforma || "desktop").trim().toLowerCase();
      const plataforma = platRaw === "android" || platRaw === "web" || platRaw === "desktop" ? platRaw : "desktop";

      if (oauthToken.length < 20 || !isValidDeviceHash(deviceHash)) {
        return json({ ok: false, error: "Token OAuth o huella de dispositivo inválidos." }, 400);
      }

      // Verificar criptográficamente el JWT de Google/GitHub contra Supabase Auth
      const { data: authData, error: authErr } = await admin.auth.getUser(oauthToken);
      const authUser = authData?.user;
      if (authErr || !authUser) {
        return json({ ok: false, error: "Sesión OAuth inválida o expirada. Inicie sesión nuevamente." }, 401);
      }

      const provider = String(
        authUser.app_metadata?.provider ||
          (Array.isArray(authUser.identities) && authUser.identities[0]?.provider) ||
          ""
      )
        .trim()
        .toLowerCase();
      if (provider !== "google" && provider !== "github") {
        return json({ ok: false, error: "Proveedor OAuth no autorizado." }, 403);
      }

      const verifiedEmail = String(authUser.email || "").trim().toLowerCase();
      const emailConfirmed = Boolean(
        authUser.email_confirmed_at ||
          authUser.confirmed_at ||
          authUser.user_metadata?.email_verified === true
      );
      if (!verifiedEmail || !verifiedEmail.includes("@") || !emailConfirmed) {
        return json(
          { ok: false, error: "Su cuenta social debe tener un correo electrónico verificado." },
          403
        );
      }

      if (isHoney(rawDni, verifiedEmail)) {
        await logHoneyAlert(
          admin,
          "CREDENCIAL_SENUELO_OAUTH_EDGE",
          `OAuth (${provider}) DNI='${rawDni}' correo='${verifiedEmail}'`,
          ip
        );
        return json({ ok: false, error: "Cuenta no autorizada en el sistema." }, 403);
      }

      const cleanNick = rawNick || verifiedEmail.split("@")[0].slice(0, 40) || "Operador";
      // deno-lint-ignore no-explicit-any
      let userRow: any = null;

      if (rawDni) {
        if (!/^\d{8}$/.test(rawDni)) {
          return json({ ok: false, error: "El DNI debe contener exactamente 8 dígitos numéricos." }, 400);
        }
        const { data: rlOauthDni } = await admin.rpc("consumir_rate_limit", {
          p_key: `oauth_sync_dni:${rawDni}`,
          p_window_sec: 300,
          p_max_hits: 8,
        });
        if (rlOauthDni && rlOauthDni.allowed === false) {
          return json(
            { ok: false, error: `Demasiados intentos para este DNI. Espere ${rlOauthDni.wait_sec || 60} s.` },
            429
          );
        }

        const { data: existingDni } = await admin
          .from("usuarios_app")
          .select("dni, correo, nickname, avatar_data, rol, password_hash")
          .eq("dni", rawDni)
          .maybeSingle();

        if (existingDni) {
          const existingMail = String(existingDni.correo || "").trim().toLowerCase();
          if (!existingMail || existingMail !== verifiedEmail) {
            return json(
              { ok: false, error: "El correo de Google/GitHub no coincide con el correo registrado para este DNI." },
              403
            );
          }
          if (!String(existingDni.nickname || "").trim()) {
            await admin.from("usuarios_app").update({ nickname: cleanNick }).eq("dni", rawDni);
            existingDni.nickname = cleanNick;
          }
          userRow = existingDni;
        } else {
          const { data: padron } = await admin.rpc("verificar_padron_dni", { p_dni: rawDni });
          if (!padron?.existe) {
            return json(
              { ok: false, error: "El DNI ingresado no figura en el padrón oficial autorizado." },
              403
            );
          }
          const { data: otherMailRows } = await admin
            .from("usuarios_app")
            .select("dni")
            .ilike("correo", verifiedEmail)
            .limit(2);
          if (Array.isArray(otherMailRows) && otherMailRows.length > 0) {
            return json(
              { ok: false, error: "Este correo social ya se encuentra vinculado a otro DNI en el sistema." },
              409
            );
          }

          const randBytes = new Uint8Array(24);
          crypto.getRandomValues(randBytes);
          const oauthPlaceholder = `!oauth_only$${Array.from(randBytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;

          const { data: inserted, error: insErr } = await admin
            .from("usuarios_app")
            .insert({
              dni: rawDni,
              nickname: cleanNick,
              correo: verifiedEmail,
              password_hash: oauthPlaceholder,
            })
            .select("dni, correo, nickname, avatar_data, rol, password_hash")
            .maybeSingle();

          if (insErr || !inserted) {
            return json({ ok: false, error: "No se pudo vincular la cuenta social con el DNI." }, 409);
          }
          userRow = inserted;

          await sendBrevoSecurityNotice({
            toEmail: verifiedEmail,
            titulo: `Cuenta vinculada con ${provider === "google" ? "Google" : "GitHub"}`,
            detalle: `Se vinculó tu acceso OAuth (${provider}) al DNI <strong>${rawDni}</strong> desde <strong>${deviceLabel.replace(/[<>&]/g, "")}</strong>. Si no reconoces esta actividad, contacta al administrador de seguridad.`,
            accent: "#22d3ee",
          });
        }
      } else {
        const { data: byMailRows, error: byMailErr } = await admin
          .from("usuarios_app")
          .select("dni, correo, nickname, avatar_data, rol, password_hash")
          .ilike("correo", verifiedEmail)
          .limit(2);

        if (byMailErr) {
          return json({ ok: false, error: "No se pudo consultar la cuenta asociada al correo." }, 500);
        }
        if (Array.isArray(byMailRows) && byMailRows.length > 1) {
          return json(
            {
              ok: false,
              error: "Conflicto de cuentas asociadas al mismo correo. Ingresa tu DNI explícitamente o contacta soporte.",
            },
            409
          );
        }
        const byMail = Array.isArray(byMailRows) && byMailRows.length === 1 ? byMailRows[0] : null;
        if (!byMail) {
          return json({
            ok: true,
            status: "needs_dni",
            requires_dni: true,
            correo: verifiedEmail,
          });
        }
        userRow = byMail;
      }

      const finalDni = String(userRow.dni || "").trim();
      const finalRol =
        String(userRow.rol || "operator").trim().toLowerCase() === "admin" || getEnvAdminDnis().has(finalDni)
          ? "admin"
          : "operator";

      // Registrar auth_user_id para purga ARCO O(1) (compatible si aún no se aplica Round 7 SQL)
      if (authUser.id) {
        try {
          await admin.from("usuarios_app").update({ auth_user_id: authUser.id }).eq("dni", finalDni);
        } catch {
          // noop
        }
      }

      // Verificar dispositivo previo: nunca reactivar silenciosamente un dispositivo revocado
      const { data: prevDev } = await admin
        .from("dispositivos_confiables")
        .select("id, revocado")
        .eq("dni", finalDni)
        .eq("device_hash", deviceHash)
        .maybeSingle();

      if (prevDev?.revocado === true) {
        await sendBrevoSecurityNotice({
          toEmail: String(userRow.correo || verifiedEmail).trim(),
          titulo: "Acceso OAuth bloqueado en dispositivo revocado",
          detalle: `Se bloqueó un intento de inicio con ${provider} desde un dispositivo previamente revocado (<strong>${deviceLabel.replace(/[<>&]/g, "")}</strong>). Para volver a autorizarlo, inicia sesión con tu contraseña y código OTP.`,
          accent: "#f59e0b",
        });
        return json(
          {
            ok: false,
            error: "Este dispositivo fue revocado. Inicia sesión con tu contraseña y código OTP para volver a autorizarlo.",
          },
          403
        );
      }

      const hasLocalPassword = !String(userRow.password_hash || "").startsWith("!oauth_only$");
      const isNewDevice = !prevDev;
      const targetCorreo = String(userRow.correo || verifiedEmail).trim();
      const finalNick = String(userRow.nickname || cleanNick).trim() || "Operador";

      if (hasLocalPassword && isNewDevice) {
        // Exigir verificación OTP de 6 dígitos en dispositivo nuevo para cuentas con contraseña local
        const lim = await checkDniOtpLimits(admin, finalDni);
        if (!lim.allowed) {
          return json({ ok: false, error: lim.error, wait_sec: lim.waitSec || 0 }, 429);
        }

        await admin
          .from("codigos_otp")
          .update({ usado: true })
          .eq("dni", finalDni)
          .eq("proposito", "new_device")
          .eq("usado", false);

        const challengeId = crypto.randomUUID();
        const code = generateOtp6();
        const codeHmac = await computeOtpHmac(otpPepper, challengeId, finalDni, "new_device", code);

        const { error: insOtpErr } = await admin.from("codigos_otp").insert({
          id: challengeId,
          dni: finalDni,
          correo: targetCorreo,
          proposito: "new_device",
          device_hash: deviceHash,
          code_hmac: codeHmac,
          payload_pendiente: { nickname: finalNick, oauth_provider: provider },
          ip_origen: ip,
        });
        if (insOtpErr) {
          return json({ ok: false, error: "Error interno creando verificación OTP de dispositivo nuevo." }, 500);
        }

        const mail = await sendBrevoOtpEmail({
          toEmail: targetCorreo,
          code,
          proposito: "new_device",
          deviceLabel: `${deviceLabel} (${provider === "google" ? "Google" : "GitHub"})`,
        });
        if (!mail.ok) {
          await admin.from("codigos_otp").delete().eq("id", challengeId);
          return json({ ok: false, error: mail.error || "No se pudo enviar el código de verificación al correo." }, 502);
        }

        return json({
          ok: true,
          status: "requires_otp",
          requires_otp: true,
          challenge_id: challengeId,
          masked_email: maskEmail(targetCorreo),
          expires_in_sec: 600,
          resend_cooldown_sec: OTP_RESEND_COOLDOWN_SEC,
        });
      }

      await admin.from("dispositivos_confiables").upsert(
        {
          dni: finalDni,
          device_hash: deviceHash,
          device_label: deviceLabel,
          plataforma,
          revocado: false,
          ultimo_uso: new Date().toISOString(),
        },
        { onConflict: "dni,device_hash" }
      );

      const sessionToken = generateSessionToken256();
      const tokenHash = await sha256Hex(sessionToken);
      const { data: sess, error: sessErr } = await admin.rpc("emitir_sesion_15m", {
        p_dni: finalDni,
        p_device_hash: deviceHash,
        p_token_hash: tokenHash,
      });
      if (sessErr || !sess?.ok) {
        return json({ ok: false, error: "No se pudo emitir la sesión segura." }, 500);
      }

      return json({
        ok: true,
        status: "authenticated",
        session_token: sessionToken,
        expires_at: sess?.expira_en,
        user: {
          dni: finalDni,
          correo: String(userRow.correo || verifiedEmail).trim(),
          nickname: String(userRow.nickname || cleanNick).trim() || "Operador",
          avatar_data: userRow.avatar_data || null,
          rol: finalRol,
        },
      });
    }

    if (!otpPepper || otpPepper.length < 16) {
      return json(
        { ok: false, error: "Secreto OTP_PEPPER no configurado en Supabase Secrets." },
        500
      );
    }

    // -------------------------------------------------------------------------
    // 3. REGISTER INIT (Valida padrón + envía OTP 6 dígitos al correo)
    // -------------------------------------------------------------------------
    if (action === "register_init") {
      const regStartedMs = performance.now();
      const { data: rlRegIp } = await admin.rpc("consumir_rate_limit", {
        p_key: `reg_init_ip:${ip}`,
        p_window_sec: 300,
        p_max_hits: 6,
      });
      if (rlRegIp && rlRegIp.allowed === false) {
        return json(
          { ok: false, error: `Demasiados intentos de registro. Espere ${rlRegIp.wait_sec || 60} s.` },
          429
        );
      }

      const dni = String(body?.dni || "").trim();
      const nickname = String(body?.nickname || "").trim();
      const correo = String(body?.correo || "").trim().toLowerCase();
      const plainPassword = String(body?.password || "").trim();
      const deviceHash = String(body?.device_hash || "").trim();
      const deviceLabel = String(body?.device_label || "Dispositivo").trim().slice(0, 80);

      if (
        dni.length < 8 ||
        !nickname ||
        !correo.includes("@") ||
        !isValidDeviceHash(deviceHash)
      ) {
        return json({ ok: false, error: "Datos de registro inválidos." }, 400);
      }
      const pwdErr = validateStrongPassword(plainPassword, dni);
      if (pwdErr) {
        return json({ ok: false, error: pwdErr }, 400);
      }

      const { data: rlRegDni } = await admin.rpc("consumir_rate_limit", {
        p_key: `reg_init_dni:${dni}`,
        p_window_sec: 900,
        p_max_hits: 4,
      });
      if (rlRegDni && rlRegDni.allowed === false) {
        return json(
          { ok: false, error: `Demasiados intentos para este DNI. Espere ${rlRegDni.wait_sec || 60} s.` },
          429
        );
      }

      const neutralRegisterError =
        "No fue posible iniciar el registro con los datos ingresados. Verifica que tu DNI figure en el padrón habilitado y que el DNI o correo no tengan ya una cuenta activa.";

      const passwordHash = await hashPasswordPbkdf2(plainPassword, otpPepper);

      if (isHoney(dni, correo)) {
        await logHoneyAlert(admin, "CREDENCIAL_SENUELO_REGISTRO_OTP", `DNI='${dni}' correo='${correo}'`, ip);
        await ensureMinElapsedMs(regStartedMs, 350, 90);
        return json({ ok: false, error: neutralRegisterError });
      }

      const [{ data: padron }, { data: emailRows }] = await Promise.all([
        admin.rpc("verificar_padron_dni", { p_dni: dni }),
        admin.from("usuarios_app").select("dni").ilike("correo", correo).limit(1),
      ]);
      const emailInUse = Array.isArray(emailRows) && emailRows.length > 0;
      if (!padron?.existe || padron?.ya_registrado || emailInUse) {
        await ensureMinElapsedMs(regStartedMs, 350, 90);
        return json({ ok: false, error: neutralRegisterError });
      }

      const lim = await checkDniOtpLimits(admin, dni);
      if (!lim.allowed) {
        return json({ ok: false, error: lim.error, wait_sec: lim.waitSec || 0 }, 429);
      }

      // Invalidar desafíos previos de registro sin usar
      await admin
        .from("codigos_otp")
        .update({ usado: true })
        .eq("dni", dni)
        .eq("proposito", "register")
        .eq("usado", false);

      const challengeId = crypto.randomUUID();
      const code = generateOtp6();
      const codeHmac = await computeOtpHmac(otpPepper, challengeId, dni, "register", code);

      const { error: insErr } = await admin.from("codigos_otp").insert({
        id: challengeId,
        dni,
        correo,
        proposito: "register",
        device_hash: deviceHash,
        code_hmac: codeHmac,
        payload_pendiente: { nickname, password_hash: passwordHash },
        ip_origen: ip,
      });
      if (insErr) {
        console.error("[auth-otp] insert register otp:", insErr);
        return json({ ok: false, error: "Error interno creando desafío OTP." }, 500);
      }

      const mail = await sendBrevoOtpEmail({
        toEmail: correo,
        code,
        proposito: "register",
        deviceLabel,
      });
      if (!mail.ok) {
        // Rollback del desafío para no quemar cooldown ni dejar fila colgando
        await admin.from("codigos_otp").delete().eq("id", challengeId);
        return json({ ok: false, error: mail.error || "No se pudo enviar el correo." }, 502);
      }

      return json({
        ok: true,
        challenge_id: challengeId,
        masked_email: maskEmail(correo),
        expires_in_sec: 600,
        resend_cooldown_sec: OTP_RESEND_COOLDOWN_SEC,
      });
    }

    // -------------------------------------------------------------------------
    // 4. REGISTER VERIFY (Consumo atómico + crea usuario + dispositivo + sesión 15m)
    // -------------------------------------------------------------------------
    if (action === "register_verify") {
      const challengeId = String(body?.challenge_id || "").trim();
      const code = String(body?.code || "").trim();
      const deviceHash = String(body?.device_hash || "").trim();
      const deviceLabel = String(body?.device_label || "Dispositivo").trim().slice(0, 80);
      const plataforma = sanitizePlatform(body?.plataforma);

      if (!challengeId || !/^\d{6}$/.test(code) || !isValidDeviceHash(deviceHash)) {
        return json({ ok: false, error: "Ingrese un código válido de 6 dígitos." }, 400);
      }

      const { data: meta } = await admin
        .from("codigos_otp")
        .select("dni, proposito")
        .eq("id", challengeId)
        .maybeSingle();

      if (!meta || meta.proposito !== "register") {
        return json({ ok: false, error: "Código inválido o expirado." });
      }

      const codeHmac = await computeOtpHmac(otpPepper, challengeId, meta.dni, "register", code);
      const { data: res, error: rpcErr } = await admin.rpc("consumir_otp_atomico", {
        p_challenge_id: challengeId,
        p_device_hash: deviceHash,
        p_code_hmac: codeHmac,
      });

      if (rpcErr || !res?.ok) {
        if (res?.reason === "locked") {
          await logHoneyAlert(
            admin,
            "FUERZA_BRUTA_OTP_REGISTRO",
            `5 intentos fallidos OTP registro DNI='${res.dni || meta.dni}'`,
            ip
          );
          return json({
            ok: false,
            locked: true,
            error: "Código invalidado por 5 intentos fallidos. Solicite uno nuevo.",
          });
        }
        if (res?.reason === "expired") {
          return json({ ok: false, expired: true, error: "El código expiró. Solicite uno nuevo." });
        }
        return json({
          ok: false,
          attempts_left: res?.attempts_left,
          error:
            typeof res?.attempts_left === "number"
              ? `Código incorrecto. Quedan ${res.attempts_left} intento(s).`
              : "Código inválido o ya utilizado.",
        });
      }

      const pending = res.payload_pendiente || {};
      const { data: regData, error: regErr } = await admin.rpc("registrar_usuario_seguro", {
        p_dni: res.dni,
        p_nickname: pending.nickname,
        p_correo: res.correo,
        p_password_hash: pending.password_hash,
      });

      if (regErr || !regData?.ok) {
        return json({
          ok: false,
          error: regData?.error || "No se pudo completar el registro del usuario.",
        });
      }

      await admin.from("dispositivos_confiables").upsert(
        {
          dni: res.dni,
          device_hash: deviceHash,
          device_label: deviceLabel,
          plataforma,
          revocado: false,
          ultimo_uso: new Date().toISOString(),
        },
        { onConflict: "dni,device_hash" }
      );

      const sessionToken = generateSessionToken256();
      const tokenHash = await sha256Hex(sessionToken);
      const { data: sess } = await admin.rpc("emitir_sesion_15m", {
        p_dni: res.dni,
        p_device_hash: deviceHash,
        p_token_hash: tokenHash,
      });

      return json({
        ok: true,
        session_token: sessionToken,
        expires_at: sess?.expira_en,
        user: {
          dni: res.dni,
          correo: res.correo,
          nickname: pending.nickname || "Operador",
          rol: getEnvAdminDnis().has(String(res.dni || "").trim()) ? "admin" : "operator",
        },
      });
    }

    // -------------------------------------------------------------------------
    // 5. LOGIN INIT (Dispositivo confiable -> sesión 15m; Nuevo -> OTP por correo)
    // -------------------------------------------------------------------------
    if (action === "login_init") {
      const dni = String(body?.dni || "").trim();
      const correo = String(body?.correo || "").trim().toLowerCase();
      const plainPassword = String(body?.password || "").trim();
      const deviceHash = String(body?.device_hash || "").trim();
      const deviceLabel = String(body?.device_label || "Dispositivo").trim().slice(0, 80);

      if (!dni || !correo || !plainPassword || plainPassword.startsWith("indiserv_v1$") || !isValidDeviceHash(deviceHash)) {
        return json({ ok: false, error: "Complete DNI, correo y contraseña." }, 400);
      }

      if (isHoney(dni, correo)) {
        await logHoneyAlert(admin, "CREDENCIAL_SENUELO_LOGIN_OTP", `DNI='${dni}' correo='${correo}'`, ip);
        return json({ ok: false, error: "Credenciales incorrectas o cuenta inexistente." });
      }

      // Lockout compuesto (DNI+IP) para evitar DoS contra terceros, más techo global anti-fuerza bruta distribuida
      const lockIpKey = `login_fail:${dni}:${ip}`;
      const lockGlobalKey = `login_fail_global:${dni}`;
      const [{ data: lockIp }, { data: lockGlobal }] = await Promise.all([
        admin.rpc("verificar_lockout_login", { p_key: lockIpKey }),
        admin.rpc("verificar_lockout_login", { p_key: lockGlobalKey }),
      ]);
      if (lockIp?.locked || lockGlobal?.locked) {
        const waitSec = Math.max(Number(lockIp?.wait_sec || 0), Number(lockGlobal?.wait_sec || 0), 60);
        return json(
          {
            ok: false,
            locked: true,
            wait_sec: waitSec,
            error: `Cuenta protegida por demasiados intentos fallidos. Espera ${waitSec} s.`,
          },
          429
        );
      }

      const authData = await verifyUserCredentialsAndMigrate(
        admin,
        dni,
        correo,
        plainPassword,
        otpPepper
      );

      if (!authData.ok) {
        const [{ data: failIp }, { data: failGlobal }] = await Promise.all([
          admin.rpc("registrar_fallo_login", {
            p_key: lockIpKey,
            p_max_intentos: 5,
            p_lock_sec: 120,
          }),
          admin.rpc("registrar_fallo_login", {
            p_key: lockGlobalKey,
            p_max_intentos: 20,
            p_lock_sec: 120,
          }),
        ]);
        if (failIp?.locked || failGlobal?.locked) {
          await logHoneyAlert(admin, "FUERZA_BRUTA_LOGIN_SERVER", `Fallos reiterados sobre DNI='${dni}'`, ip);
          const waitSec = Math.max(Number(failIp?.wait_sec || 0), Number(failGlobal?.wait_sec || 0), 120);
          return json(
            {
              ok: false,
              locked: true,
              wait_sec: waitSec,
              error: `Demasiados intentos fallidos. Espera ${waitSec} s.`,
            },
            429
          );
        }
        return json({ ok: false, error: "Credenciales incorrectas o cuenta inexistente." });
      }

      await admin.rpc("limpiar_fallos_login", { p_key: lockIpKey });

      const verifiedDni = authData.dni;
      const verifiedCorreo = authData.correo;
      const verifiedNick = authData.nickname;
      const verifiedRol = authData.rol;

      // Revisar si el dispositivo ya es confiable para este usuario
      const { data: trusted } = await admin
        .from("dispositivos_confiables")
        .select("id")
        .eq("dni", verifiedDni)
        .eq("device_hash", deviceHash)
        .eq("revocado", false)
        .maybeSingle();

      if (trusted?.id) {
        const sessionToken = generateSessionToken256();
        const tokenHash = await sha256Hex(sessionToken);
        const { data: sess } = await admin.rpc("emitir_sesion_15m", {
          p_dni: verifiedDni,
          p_device_hash: deviceHash,
          p_token_hash: tokenHash,
        });
        return json({
          ok: true,
          requires_otp: false,
          session_token: sessionToken,
          expires_at: sess?.expira_en,
          user: {
            dni: verifiedDni,
            correo: verifiedCorreo,
            nickname: verifiedNick,
            avatar_data: authData.avatar_data || null,
            rol: verifiedRol,
          },
        });
      }

      // Dispositivo nuevo: exigir verificación OTP al correo registrado en usuarios_app
      const lim = await checkDniOtpLimits(admin, verifiedDni);
      if (!lim.allowed) {
        return json({ ok: false, error: lim.error, wait_sec: lim.waitSec || 0 }, 429);
      }

      await admin
        .from("codigos_otp")
        .update({ usado: true })
        .eq("dni", verifiedDni)
        .eq("proposito", "new_device")
        .eq("usado", false);

      const challengeId = crypto.randomUUID();
      const code = generateOtp6();
      const codeHmac = await computeOtpHmac(otpPepper, challengeId, verifiedDni, "new_device", code);

      const { error: insErr } = await admin.from("codigos_otp").insert({
        id: challengeId,
        dni: verifiedDni,
        correo: verifiedCorreo,
        proposito: "new_device",
        device_hash: deviceHash,
        code_hmac: codeHmac,
        payload_pendiente: { nickname: verifiedNick },
        ip_origen: ip,
      });
      if (insErr) {
        return json({ ok: false, error: "Error interno creando verificación de dispositivo." }, 500);
      }

      const mail = await sendBrevoOtpEmail({
        toEmail: verifiedCorreo,
        code,
        proposito: "new_device",
        deviceLabel,
      });
      if (!mail.ok) {
        await admin.from("codigos_otp").delete().eq("id", challengeId);
        return json({ ok: false, error: mail.error || "No se pudo enviar el código al correo." }, 502);
      }

      return json({
        ok: true,
        requires_otp: true,
        challenge_id: challengeId,
        masked_email: maskEmail(verifiedCorreo),
        expires_in_sec: 600,
        resend_cooldown_sec: OTP_RESEND_COOLDOWN_SEC,
      });
    }

    // -------------------------------------------------------------------------
    // 6. LOGIN VERIFY OTP (Valida OTP + registra dispositivo confiable + sesión 15m)
    // -------------------------------------------------------------------------
    if (action === "login_verify_otp") {
      const challengeId = String(body?.challenge_id || "").trim();
      const code = String(body?.code || "").trim();
      const deviceHash = String(body?.device_hash || "").trim();
      const deviceLabel = String(body?.device_label || "Dispositivo").trim().slice(0, 80);
      const plataforma = sanitizePlatform(body?.plataforma);

      if (!challengeId || !/^\d{6}$/.test(code) || !isValidDeviceHash(deviceHash)) {
        return json({ ok: false, error: "Ingrese un código válido de 6 dígitos." }, 400);
      }

      const { data: meta } = await admin
        .from("codigos_otp")
        .select("dni, proposito")
        .eq("id", challengeId)
        .maybeSingle();

      if (!meta || meta.proposito !== "new_device") {
        return json({ ok: false, error: "Código inválido o expirado." });
      }

      const codeHmac = await computeOtpHmac(otpPepper, challengeId, meta.dni, "new_device", code);
      const { data: res, error: rpcErr } = await admin.rpc("consumir_otp_atomico", {
        p_challenge_id: challengeId,
        p_device_hash: deviceHash,
        p_code_hmac: codeHmac,
      });

      if (rpcErr || !res?.ok) {
        if (res?.reason === "locked") {
          await logHoneyAlert(
            admin,
            "FUERZA_BRUTA_OTP_DISPOSITIVO",
            `5 intentos fallidos OTP nuevo dispositivo DNI='${res.dni || meta.dni}'`,
            ip
          );
          return json({
            ok: false,
            locked: true,
            error: "Código invalidado por 5 intentos fallidos. Vuelva a iniciar sesión.",
          });
        }
        if (res?.reason === "expired") {
          return json({ ok: false, expired: true, error: "El código expiró. Vuelva a iniciar sesión." });
        }
        return json({
          ok: false,
          attempts_left: res?.attempts_left,
          error:
            typeof res?.attempts_left === "number"
              ? `Código incorrecto. Quedan ${res.attempts_left} intento(s).`
              : "Código inválido o ya utilizado.",
        });
      }

      await admin.from("dispositivos_confiables").upsert(
        {
          dni: res.dni,
          device_hash: deviceHash,
          device_label: deviceLabel,
          plataforma,
          revocado: false,
          ultimo_uso: new Date().toISOString(),
        },
        { onConflict: "dni,device_hash" }
      );

      const sessionToken = generateSessionToken256();
      const tokenHash = await sha256Hex(sessionToken);
      const { data: sess } = await admin.rpc("emitir_sesion_15m", {
        p_dni: res.dni,
        p_device_hash: deviceHash,
        p_token_hash: tokenHash,
      });
      const { data: avRow } = await admin
        .from("usuarios_app")
        .select("avatar_data, rol")
        .eq("dni", res.dni)
        .maybeSingle();
      const loginOtpDni = String(res.dni || "").trim();
      const loginOtpRol =
        String(avRow?.rol || "operator").trim().toLowerCase() === "admin" || getEnvAdminDnis().has(loginOtpDni)
          ? "admin"
          : "operator";

      return json({
        ok: true,
        session_token: sessionToken,
        expires_at: sess?.expira_en,
        user: {
          dni: loginOtpDni,
          correo: res.correo,
          nickname: res.payload_pendiente?.nickname || "Operador",
          avatar_data: avRow?.avatar_data || null,
          rol: loginOtpRol,
        },
      });
    }

    // -------------------------------------------------------------------------
    // 7. PASSWORD CHANGE INIT (Dentro de Mi Cuenta: clave actual + OTP Brevo)
    // -------------------------------------------------------------------------
    if (action === "password_change_init") {
      const sess = await requireActiveSession(admin, body);
      if (!sess.ok) {
        return json({ ok: false, session_expired: true, error: "Sesión expirada. Vuelva a iniciar sesión." }, 401);
      }
      const curPlain = String(body?.current_password || "").trim();
      const newPlain = String(body?.new_password || "").trim();
      const deviceLabel = String(body?.device_label || "Dispositivo").trim().slice(0, 80);

      if (!curPlain || curPlain.startsWith("indiserv_v1$")) {
        return json({ ok: false, error: "Complete su contraseña actual." }, 400);
      }
      const pwdErr = validateStrongPassword(newPlain, sess.dni);
      if (pwdErr) {
        return json({ ok: false, error: pwdErr }, 400);
      }
      if (curPlain === newPlain) {
        return json({ ok: false, error: "La nueva contraseña debe ser diferente a la actual." }, 400);
      }

      const authCheck = await verifyUserCredentialsAndMigrate(
        admin,
        sess.dni,
        sess.correo,
        curPlain,
        otpPepper
      );
      if (!authCheck.ok) {
        return json({ ok: false, error: "La contraseña actual es incorrecta." });
      }
      const newHash = await hashPasswordPbkdf2(newPlain, otpPepper);

      const lim = await checkDniOtpLimits(admin, sess.dni);
      if (!lim.allowed) {
        return json({ ok: false, error: lim.error, wait_sec: lim.waitSec || 0 }, 429);
      }

      await admin
        .from("codigos_otp")
        .update({ usado: true })
        .eq("dni", sess.dni)
        .eq("proposito", "password_change")
        .eq("usado", false);

      const challengeId = crypto.randomUUID();
      const code = generateOtp6();
      const codeHmac = await computeOtpHmac(otpPepper, challengeId, sess.dni, "password_change", code);

      const { error: insErr } = await admin.from("codigos_otp").insert({
        id: challengeId,
        dni: sess.dni,
        correo: sess.correo,
        proposito: "password_change",
        device_hash: sess.deviceHash,
        code_hmac: codeHmac,
        payload_pendiente: { new_password_hash: newHash },
        ip_origen: ip,
      });
      if (insErr) {
        return json({ ok: false, error: "Error interno creando verificación OTP." }, 500);
      }

      const mail = await sendBrevoOtpEmail({
        toEmail: sess.correo,
        code,
        proposito: "password_change",
        deviceLabel,
      });
      if (!mail.ok) {
        await admin.from("codigos_otp").delete().eq("id", challengeId);
        return json({ ok: false, error: mail.error || "No se pudo enviar el código OTP." }, 502);
      }

      return json({
        ok: true,
        challenge_id: challengeId,
        masked_email: maskEmail(sess.correo),
        expires_in_sec: 600,
        resend_cooldown_sec: OTP_RESEND_COOLDOWN_SEC,
      });
    }

    // -------------------------------------------------------------------------
    // 8. PASSWORD CHANGE VERIFY (Consume OTP + actualiza + revoca otras sesiones)
    // -------------------------------------------------------------------------
    if (action === "password_change_verify") {
      const sess = await requireActiveSession(admin, body);
      if (!sess.ok) {
        return json({ ok: false, session_expired: true, error: "Sesión expirada. Vuelva a iniciar sesión." }, 401);
      }
      const challengeId = String(body?.challenge_id || "").trim();
      const code = String(body?.code || "").trim();
      if (!challengeId || !/^\d{6}$/.test(code)) {
        return json({ ok: false, error: "Ingrese un código válido de 6 dígitos." }, 400);
      }

      const { data: meta } = await admin
        .from("codigos_otp")
        .select("dni, proposito")
        .eq("id", challengeId)
        .maybeSingle();

      if (!meta || meta.proposito !== "password_change" || String(meta.dni).trim() !== sess.dni) {
        return json({ ok: false, error: "Código inválido o expirado." });
      }

      const codeHmac = await computeOtpHmac(otpPepper, challengeId, sess.dni, "password_change", code);
      const { data: res, error: rpcErr } = await admin.rpc("consumir_otp_atomico", {
        p_challenge_id: challengeId,
        p_device_hash: sess.deviceHash,
        p_code_hmac: codeHmac,
      });
      if (rpcErr || !res?.ok) {
        if (res?.reason === "locked") {
          await logHoneyAlert(admin, "FUERZA_BRUTA_OTP_CAMBIO_CLAVE", `5 intentos fallidos DNI='${sess.dni}'`, ip);
          return json({ ok: false, locked: true, error: "Código bloqueado por 5 intentos fallidos. Solicite uno nuevo." });
        }
        if (res?.reason === "expired") {
          return json({ ok: false, expired: true, error: "El código expiró. Solicite uno nuevo." });
        }
        return json({
          ok: false,
          attempts_left: res?.attempts_left,
          error:
            typeof res?.attempts_left === "number"
              ? `Código incorrecto. Quedan ${res.attempts_left} intento(s).`
              : "Código inválido o ya utilizado.",
        });
      }

      const newHash = String(res.payload_pendiente?.new_password_hash || "").trim();
      const { data: upd, error: updErr } = await admin.rpc("actualizar_password_seguro", {
        p_dni: sess.dni,
        p_new_password_hash: newHash,
        p_keep_token_hash: sess.tokenHash,
        p_revocar_dispositivos: false,
      });
      if (updErr || !upd?.ok) {
        return json({ ok: false, error: upd?.error || "No se pudo actualizar la contraseña." }, 500);
      }

      await sendBrevoSecurityNotice({
        toEmail: sess.correo,
        titulo: "Tu contraseña ha sido actualizada",
        detalle:
          "Tu contraseña de IndiServ Analytica se actualizó correctamente y se cerraron todas las demás sesiones activas. Si no realizaste este cambio, utiliza '¿Olvidaste tu contraseña?' de inmediato.",
        accent: "#34d399",
      });

      return json({ ok: true });
    }

    // -------------------------------------------------------------------------
    // 9. PASSWORD RESET INIT (Desde Login: DNI + correo + anti-enumeración + OTP)
    // -------------------------------------------------------------------------
    if (action === "password_reset_init") {
      const startedMs = performance.now();
      const dni = String(body?.dni || "").trim();
      const correo = String(body?.correo || "").trim().toLowerCase();
      const deviceHash = String(body?.device_hash || "").trim();
      const deviceLabel = String(body?.device_label || "Dispositivo").trim().slice(0, 80);

      if (dni.length < 8 || !correo.includes("@") || !isValidDeviceHash(deviceHash)) {
        return json({ ok: false, error: "Ingrese su DNI (8 dígitos) y correo registrado." }, 400);
      }

      const neutralReply = {
        ok: true,
        challenge_id: crypto.randomUUID(),
        masked_email: maskEmail(correo),
        expires_in_sec: 600,
        resend_cooldown_sec: OTP_RESEND_COOLDOWN_SEC,
        neutral: true,
      };

      if (isHoney(dni, correo)) {
        await logHoneyAlert(admin, "CREDENCIAL_SENUELO_RESET_CLAVE", `DNI='${dni}' correo='${correo}'`, ip);
        await ensureMinElapsedMs(startedMs, 340, 80);
        return json(neutralReply);
      }

      // Límite por IP antes de consultar usuario (evita oráculo de enumeración por DNI)
      const { data: rlResetIp } = await admin.rpc("consumir_rate_limit", {
        p_key: `pwd_reset_ip:${ip}`,
        p_window_sec: 3600,
        p_max_hits: 8,
      });
      if (rlResetIp && rlResetIp.allowed === false) {
        return json(
          { ok: false, error: `Demasiadas solicitudes desde tu conexión. Espera ${rlResetIp.wait_sec || 60} s.`, wait_sec: rlResetIp.wait_sec || 60 },
          429
        );
      }

      const { data: foundUser } = await admin
        .from("usuarios_app")
        .select("dni, correo")
        .eq("dni", dni)
        .maybeSingle();

      if (!foundUser || String(foundUser.correo || "").trim().toLowerCase() !== correo) {
        // Respuesta neutra anti-enumeración con igualación temporal frente al envío Brevo
        await ensureMinElapsedMs(startedMs, 340, 80);
        return json(neutralReply);
      }

      // Límite por DNI evaluado SOLO tras coincidir usuario+correo y respondido en forma neutra (cero oráculo)
      const lim = await checkDniOtpLimits(admin, dni);
      if (!lim.allowed) {
        await ensureMinElapsedMs(startedMs, 340, 80);
        return json(neutralReply);
      }

      await admin
        .from("codigos_otp")
        .update({ usado: true })
        .eq("dni", dni)
        .eq("proposito", "password_reset")
        .eq("usado", false);

      const challengeId = crypto.randomUUID();
      const code = generateOtp6();
      const codeHmac = await computeOtpHmac(otpPepper, challengeId, dni, "password_reset", code);

      const { error: insErr } = await admin.from("codigos_otp").insert({
        id: challengeId,
        dni,
        correo: String(foundUser.correo).trim(),
        proposito: "password_reset",
        device_hash: deviceHash,
        code_hmac: codeHmac,
        payload_pendiente: { reset_from: deviceLabel },
        ip_origen: ip,
      });
      if (insErr) {
        return json({ ok: false, error: "Error interno iniciando recuperación." }, 500);
      }

      const mail = await sendBrevoOtpEmail({
        toEmail: String(foundUser.correo).trim(),
        code,
        proposito: "password_reset",
        deviceLabel,
      });
      if (!mail.ok) {
        await admin.from("codigos_otp").delete().eq("id", challengeId);
        return json({ ok: false, error: mail.error || "No se pudo enviar el correo de recuperación." }, 502);
      }

      await ensureMinElapsedMs(startedMs, 340, 80);
      return json({
        ok: true,
        challenge_id: challengeId,
        masked_email: maskEmail(String(foundUser.correo).trim()),
        expires_in_sec: 600,
        resend_cooldown_sec: OTP_RESEND_COOLDOWN_SEC,
        neutral: true,
      });
    }

    // -------------------------------------------------------------------------
    // 10. PASSWORD RESET VERIFY (OTP + nueva clave + revoca 100% sesiones/equipos)
    // -------------------------------------------------------------------------
    if (action === "password_reset_verify") {
      const challengeId = String(body?.challenge_id || "").trim();
      const code = String(body?.code || "").trim();
      const newPlain = String(body?.new_password || "").trim();
      const deviceHash = String(body?.device_hash || "").trim();

      if (
        !challengeId ||
        !/^\d{6}$/.test(code) ||
        !isValidDeviceHash(deviceHash)
      ) {
        return json({ ok: false, error: "Ingrese un código válido de 6 dígitos." }, 400);
      }

      const { data: meta } = await admin
        .from("codigos_otp")
        .select("dni, proposito")
        .eq("id", challengeId)
        .maybeSingle();

      if (!meta || meta.proposito !== "password_reset") {
        return json({ ok: false, error: "Código incorrecto o expirado." });
      }
      const resetPwdErr = validateStrongPassword(newPlain, meta.dni);
      if (resetPwdErr) {
        return json({ ok: false, error: resetPwdErr }, 400);
      }
      const newPasswordHash = await hashPasswordPbkdf2(newPlain, otpPepper);

      const codeHmac = await computeOtpHmac(otpPepper, challengeId, meta.dni, "password_reset", code);
      const { data: res, error: rpcErr } = await admin.rpc("consumir_otp_atomico", {
        p_challenge_id: challengeId,
        p_device_hash: deviceHash,
        p_code_hmac: codeHmac,
      });
      if (rpcErr || !res?.ok) {
        if (res?.reason === "locked") {
          await logHoneyAlert(admin, "FUERZA_BRUTA_OTP_RESET", `5 intentos fallidos DNI='${res.dni || meta.dni}'`, ip);
          return json({ ok: false, locked: true, error: "Código bloqueado por 5 intentos fallidos. Solicite uno nuevo." });
        }
        if (res?.reason === "expired") {
          return json({ ok: false, expired: true, error: "El código expiró. Solicite uno nuevo." });
        }
        return json({
          ok: false,
          attempts_left: res?.attempts_left,
          error:
            typeof res?.attempts_left === "number"
              ? `Código incorrecto. Quedan ${res.attempts_left} intento(s).`
              : "Código inválido o ya utilizado.",
        });
      }

      const { data: upd, error: updErr } = await admin.rpc("actualizar_password_seguro", {
        p_dni: res.dni,
        p_new_password_hash: newPasswordHash,
        p_keep_token_hash: null,
        p_revocar_dispositivos: true,
      });
      if (updErr || !upd?.ok) {
        return json({ ok: false, error: upd?.error || "No se pudo restablecer la contraseña." }, 500);
      }

      await sendBrevoSecurityNotice({
        toEmail: res.correo,
        titulo: "Tu contraseña fue restablecida",
        detalle:
          "Se restableció la contraseña de tu cuenta de IndiServ Analytica mediante recuperación por correo. Por seguridad, todas las sesiones activas y dispositivos de confianza previos fueron revocados.",
        accent: "#f59e0b",
      });

      return json({ ok: true });
    }

    // -------------------------------------------------------------------------
    // 11. ACCOUNT DELETE INIT (Clave actual + frase ELIMINAR + OTP Brevo)
    // -------------------------------------------------------------------------
    if (action === "account_delete_init") {
      const sess = await requireActiveSession(admin, body);
      if (!sess.ok) {
        return json({ ok: false, session_expired: true, error: "Sesión expirada. Vuelva a iniciar sesión." }, 401);
      }
      const curPlain = String(body?.current_password || "").trim();
      const confirmText = String(body?.confirm_text || "").trim().toUpperCase();
      const deviceLabel = String(body?.device_label || "Dispositivo").trim().slice(0, 80);

      if (!curPlain || curPlain.startsWith("indiserv_v1$")) {
        return json({ ok: false, error: "Ingrese su contraseña actual para confirmar." }, 400);
      }
      if (!["ELIMINAR", "ELIMINAR MI CUENTA", sess.dni.toUpperCase()].includes(confirmText)) {
        return json({ ok: false, error: "Escriba ELIMINAR para confirmar la eliminación permanente." }, 400);
      }

      const authCheck = await verifyUserCredentialsAndMigrate(
        admin,
        sess.dni,
        sess.correo,
        curPlain,
        otpPepper
      );
      if (!authCheck.ok) {
        return json({ ok: false, error: "La contraseña actual es incorrecta." });
      }

      const lim = await checkDniOtpLimits(admin, sess.dni);
      if (!lim.allowed) {
        return json({ ok: false, error: lim.error, wait_sec: lim.waitSec || 0 }, 429);
      }

      await admin
        .from("codigos_otp")
        .update({ usado: true })
        .eq("dni", sess.dni)
        .eq("proposito", "account_delete")
        .eq("usado", false);

      const challengeId = crypto.randomUUID();
      const code = generateOtp6();
      const codeHmac = await computeOtpHmac(otpPepper, challengeId, sess.dni, "account_delete", code);

      const { error: insErr } = await admin.from("codigos_otp").insert({
        id: challengeId,
        dni: sess.dni,
        correo: sess.correo,
        proposito: "account_delete",
        device_hash: sess.deviceHash,
        code_hmac: codeHmac,
        payload_pendiente: { confirmed: true },
        ip_origen: ip,
      });
      if (insErr) {
        return json({ ok: false, error: "Error interno creando verificación de borrado." }, 500);
      }

      const mail = await sendBrevoOtpEmail({
        toEmail: sess.correo,
        code,
        proposito: "account_delete",
        deviceLabel,
      });
      if (!mail.ok) {
        await admin.from("codigos_otp").delete().eq("id", challengeId);
        return json({ ok: false, error: mail.error || "No se pudo enviar el código de confirmación." }, 502);
      }

      return json({
        ok: true,
        challenge_id: challengeId,
        masked_email: maskEmail(sess.correo),
        expires_in_sec: 600,
        resend_cooldown_sec: OTP_RESEND_COOLDOWN_SEC,
      });
    }

    // -------------------------------------------------------------------------
    // 12. ACCOUNT DELETE VERIFY (Consume OTP + borrado total en cascada)
    // -------------------------------------------------------------------------
    if (action === "account_delete_verify") {
      const sess = await requireActiveSession(admin, body);
      if (!sess.ok) {
        return json({ ok: false, session_expired: true, error: "Sesión expirada. Vuelva a iniciar sesión." }, 401);
      }
      const challengeId = String(body?.challenge_id || "").trim();
      const code = String(body?.code || "").trim();
      if (!challengeId || !/^\d{6}$/.test(code)) {
        return json({ ok: false, error: "Ingrese un código válido de 6 dígitos." }, 400);
      }

      const { data: meta } = await admin
        .from("codigos_otp")
        .select("dni, proposito")
        .eq("id", challengeId)
        .maybeSingle();

      if (!meta || meta.proposito !== "account_delete" || String(meta.dni).trim() !== sess.dni) {
        return json({ ok: false, error: "Código inválido o expirado." });
      }

      const codeHmac = await computeOtpHmac(otpPepper, challengeId, sess.dni, "account_delete", code);
      const { data: res, error: rpcErr } = await admin.rpc("consumir_otp_atomico", {
        p_challenge_id: challengeId,
        p_device_hash: sess.deviceHash,
        p_code_hmac: codeHmac,
      });
      if (rpcErr || !res?.ok) {
        if (res?.reason === "locked") {
          await logHoneyAlert(admin, "FUERZA_BRUTA_OTP_ELIMINAR", `5 intentos fallidos DNI='${sess.dni}'`, ip);
          return json({ ok: false, locked: true, error: "Código bloqueado por 5 intentos fallidos." });
        }
        if (res?.reason === "expired") {
          return json({ ok: false, expired: true, error: "El código expiró. Solicite uno nuevo." });
        }
        return json({
          ok: false,
          attempts_left: res?.attempts_left,
          error:
            typeof res?.attempts_left === "number"
              ? `Código incorrecto. Quedan ${res.attempts_left} intento(s).`
              : "Código inválido o ya utilizado.",
        });
      }

      // Capturar auth_user_id antes del borrado en cascada para eliminación O(1) en Supabase Auth
      let storedAuthUserId = "";
      try {
        const { data: authLinkRow } = await admin
          .from("usuarios_app")
          .select("auth_user_id")
          .eq("dni", sess.dni)
          .maybeSingle();
        storedAuthUserId = String(authLinkRow?.auth_user_id || "").trim();
      } catch {
        // Columna opcional antes de ejecutar Round 7 SQL
      }

      const { data: delRes, error: delErr } = await admin.rpc("eliminar_cuenta_completa", {
        p_dni: sess.dni,
      });
      if (delErr || !delRes?.ok) {
        return json({ ok: false, error: delRes?.error || "No se pudo completar la eliminación de cuenta." }, 500);
      }

      // Purgar también identidad OAuth en auth.users: O(1) por auth_user_id, con respaldo paginado legacy
      try {
        if (storedAuthUserId) {
          await admin.auth.admin.deleteUser(storedAuthUserId);
        } else {
          const targetEmail = String(sess.correo || "").trim().toLowerCase();
          if (targetEmail) {
            let page = 1;
            while (page <= 10) {
              const { data: listData, error: listErr } = await admin.auth.admin.listUsers({
                page,
                perPage: 100,
              });
              if (listErr || !listData?.users?.length) break;
              const match = listData.users.find(
                (u: { id?: string; email?: string | null }) =>
                  String(u.email || "").trim().toLowerCase() === targetEmail
              );
              if (match?.id) {
                await admin.auth.admin.deleteUser(match.id);
                break;
              }
              if (listData.users.length < 100) break;
              page += 1;
            }
          }
        }
      } catch {
        // No bloquear respuesta si no existía identidad OAuth en auth.users
      }

      await sendBrevoSecurityNotice({
        toEmail: sess.correo,
        titulo: "Tu cuenta ha sido eliminada permanentemente",
        detalle: `Conforme a tu derecho de cancelación (Ley N.° 29733), tu cuenta DNI ${sess.dni}, tus dispositivos de confianza, sesiones activas y ${delRes.tickets_eliminados ?? 0} ticket(s) de diagnóstico fueron eliminados permanentemente de IndiServ Analytica.`,
        accent: "#ef4444",
      });

      return json({
        ok: true,
        tickets_eliminados: delRes.tickets_eliminados ?? 0,
      });
    }

    return json({ ok: false, error: `Acción no soportada: ${action}` }, 400);
  } catch (err) {
    console.error("[auth-otp] unhandled error:", err);
    return json({ ok: false, error: "Error interno en el servicio de autenticación." }, 500);
  }
});
