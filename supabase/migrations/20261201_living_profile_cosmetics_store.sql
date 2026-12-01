-- =============================================================================
-- INDISERV ANALYTICA — FASE 1: PERFIL VIVO, TIENDA COSMÉTICA ANTIFRAUDE
-- Y TARJETA PÚBLICA OPCIONAL (100% DESACOPLADA DE MODELOS 2D/3D)
-- Ejecutar en: Supabase Dashboard -> SQL Editor -> New Query -> Run
-- =============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. EXTENDER usuarios_app CON CAMPOS DE PERFIL VIVO Y COSMÉTICOS EQUIPADOS
ALTER TABLE public.usuarios_app
    ADD COLUMN IF NOT EXISTS bio text,
    ADD COLUMN IF NOT EXISTS operator_status text NOT NULL DEFAULT 'online',
    ADD COLUMN IF NOT EXISTS public_profile_enabled boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS public_slug text,
    ADD COLUMN IF NOT EXISTS equipped_frame text NOT NULL DEFAULT 'frame_none',
    ADD COLUMN IF NOT EXISTS equipped_overlay text NOT NULL DEFAULT 'overlay_none',
    ADD COLUMN IF NOT EXISTS equipped_theme text NOT NULL DEFAULT 'theme_emerald',
    ADD COLUMN IF NOT EXISTS equipped_badge text NOT NULL DEFAULT 'badge_none',
    ADD COLUMN IF NOT EXISTS plan_tier text NOT NULL DEFAULT 'free';

CREATE UNIQUE INDEX IF NOT EXISTS idx_usuarios_app_public_slug_lower
    ON public.usuarios_app (lower(public_slug))
    WHERE public_slug IS NOT NULL;

-- 2. CATÁLOGO OFICIAL DE COSMÉTICOS DE PERFIL (SOLO SERVICE_ROLE)
CREATE TABLE IF NOT EXISTS public.cosmetic_catalog (
    item_id text PRIMARY KEY,
    category text NOT NULL CHECK (category IN ('frame', 'overlay', 'theme', 'badge', 'pro_pass')),
    nombre text NOT NULL,
    descripcion text NOT NULL,
    price_cents integer NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
    currency text NOT NULL DEFAULT 'PEN',
    rarity text NOT NULL DEFAULT 'common',
    active boolean NOT NULL DEFAULT true,
    sort_order integer NOT NULL DEFAULT 100
);

ALTER TABLE public.cosmetic_catalog ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.cosmetic_catalog FROM PUBLIC, anon, authenticated;

INSERT INTO public.cosmetic_catalog (item_id, category, nombre, descripcion, price_cents, currency, rarity, active, sort_order)
VALUES
    -- Base gratuita
    ('frame_none',            'frame',    'Sin Marco',              'Borde estándar limpio del avatar.',                                 0,    'PEN', 'common',    true, 10),
    ('overlay_none',          'overlay',  'Portada Limpia',         'Muestra tu portada 3:1 sin capa animada adicional.',                0,    'PEN', 'common',    true, 10),
    ('theme_emerald',         'theme',    'Esmeralda IndiServ',     'Paleta oficial oscura con acento esmeralda.',                       0,    'PEN', 'common',    true, 10),
    ('badge_none',            'badge',    'Sin Insignia',           'Sin insignia coleccionable activa.',                                0,    'PEN', 'common',    true, 10),
    -- Marcos de Avatar (Premium)
    ('frame_cyber_cyan',      'frame',    'Neón Cyber',             'Aro luminoso cian con destello orbital alrededor del avatar.',      700,  'PEN', 'rare',      true, 20),
    ('frame_thermal_pulse',   'frame',    'Pulso Térmico',          'Anillo degradado ámbar-carmín con pulso suave de energía.',         900,  'PEN', 'epic',      true, 30),
    ('frame_matrix_ring',     'frame',    'Anillo Matrix',          'Doble aro verde neón de precisión electrónica.',                    1000, 'PEN', 'epic',      true, 40),
    ('frame_gold_analytica',  'frame',    'Oro Analytica',          'Marco metálico dorado edición colección con brillo sutil.',         1200, 'PEN', 'legendary', true, 50),
    -- Overlays Animados sobre Portada 3:1 (Premium)
    ('overlay_telemetry_grid','overlay',  'Malla Telemetría',       'Cuadrícula técnica sutil sobre tu portada 3:1.',                    800,  'PEN', 'rare',      true, 20),
    ('overlay_laser_scan',    'overlay',  'Escáner Láser',          'Haz horizontal de escaneo continuo sobre la portada.',              1000, 'PEN', 'epic',      true, 30),
    ('overlay_holo_prism',    'overlay',  'Prisma Holográfico',     'Reflejo iridiscente dinámico en los bordes de la portada.',         1200, 'PEN', 'legendary', true, 40),
    -- Temas de Perfil (Premium)
    ('theme_cyan_quantum',    'theme',    'Cian Quantum',           'Acentos cian eléctrico y brillo frío en tu tarjeta de perfil.',     900,  'PEN', 'rare',      true, 20),
    ('theme_amber_overclock', 'theme',    'Ámbar Overclock',        'Estética industrial ámbar/naranja de alto contraste.',              900,  'PEN', 'rare',      true, 30),
    ('theme_crimson_rog',     'theme',    'Carmesí Overdrive',      'Paleta rojo carmesí con borde reactivo de alto rendimiento.',       1100, 'PEN', 'epic',      true, 40),
    ('theme_violet_lab',      'theme',    'Violeta Lab',            'Estilo laboratorio futurista con acentos violeta y fucsia.',        1100, 'PEN', 'epic',      true, 50),
    ('theme_gold_exec',       'theme',    'Oro Ejecutivo',          'Acabado dorado premium sobrio para perfiles destacados.',           1400, 'PEN', 'legendary', true, 60),
    -- Insignias Coleccionables (No farmeables)
    ('badge_founding',        'badge',    'Founding Member',        'Insignia conmemorativa de primeros miembros de IndiServ.',          800,  'PEN', 'rare',      true, 20),
    ('badge_supporter',       'badge',    'IndiServ Supporter',     'Reconocimiento oficial a quienes impulsan el proyecto.',            1000, 'PEN', 'epic',      true, 30),
    ('badge_lab_edition',     'badge',    'Lab Edition',            'Distintivo metálico edición laboratorio técnico.',                  1200, 'PEN', 'legendary', true, 40),
    -- Pase Especialista Pro
    ('pro_specialist_pass',   'pro_pass', 'Pase Especialista Pro',  'Activa plan Pro: distintivo verificado y membrete propio en PDF.',  2900, 'PEN', 'legendary', true, 90)
ON CONFLICT (item_id) DO UPDATE SET
    category = EXCLUDED.category,
    nombre = EXCLUDED.nombre,
    descripcion = EXCLUDED.descripcion,
    price_cents = EXCLUDED.price_cents,
    currency = EXCLUDED.currency,
    rarity = EXCLUDED.rarity,
    active = EXCLUDED.active,
    sort_order = EXCLUDED.sort_order;

-- 3. INVENTARIO VERIFICADO DE USUARIO (SOLO SERVICE_ROLE)
CREATE TABLE IF NOT EXISTS public.user_entitlements (
    dni text NOT NULL,
    item_id text NOT NULL REFERENCES public.cosmetic_catalog(item_id) ON DELETE RESTRICT,
    source text NOT NULL CHECK (source IN ('voucher', 'stripe', 'mercadopago', 'culqi', 'admin_grant')),
    order_ref text,
    granted_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (dni, item_id)
);

CREATE INDEX IF NOT EXISTS idx_user_entitlements_dni ON public.user_entitlements (dni);
ALTER TABLE public.user_entitlements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.user_entitlements FROM PUBLIC, anon, authenticated;

-- 4. VOUCHERS DE 1 USO ALMACENADOS COMO HMAC-SHA256 (SOLO SERVICE_ROLE)
CREATE TABLE IF NOT EXISTS public.redemption_vouchers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    voucher_hash text NOT NULL UNIQUE,
    item_id text NOT NULL REFERENCES public.cosmetic_catalog(item_id) ON DELETE RESTRICT,
    issued_by_dni text NOT NULL,
    note text,
    redeemed_by_dni text,
    redeemed_at timestamptz,
    expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 days'),
    created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.redemption_vouchers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.redemption_vouchers FROM PUBLIC, anon, authenticated;

-- 5. ÓRDENES DE PAGO IDEMPOTENTES PARA WEBHOOKS (STRIPE / MERCADOPAGO / CULQI)
CREATE TABLE IF NOT EXISTS public.payment_orders (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    provider text NOT NULL CHECK (provider IN ('stripe', 'mercadopago', 'culqi')),
    external_payment_id text NOT NULL,
    dni text NOT NULL,
    item_id text NOT NULL REFERENCES public.cosmetic_catalog(item_id) ON DELETE RESTRICT,
    amount_cents integer NOT NULL CHECK (amount_cents >= 0),
    currency text NOT NULL DEFAULT 'PEN',
    status text NOT NULL DEFAULT 'paid',
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (provider, external_payment_id)
);

ALTER TABLE public.payment_orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.payment_orders FROM PUBLIC, anon, authenticated;

-- 6. ACTUALIZAR obtener_perfil_cuenta PARA DEVOLVER PERFIL VIVO + INVENTARIO
CREATE OR REPLACE FUNCTION public.obtener_perfil_cuenta(p_dni text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user RECORD;
    v_devices integer := 0;
    v_tickets integer := 0;
    v_owned jsonb := '[]'::jsonb;
BEGIN
    SELECT btrim(dni) AS dni,
           btrim(correo) AS correo,
           COALESCE(nickname, 'Operador') AS nickname,
           avatar_data,
           banner_data,
           COALESCE(rol, 'operator') AS rol,
           COALESCE(bio, '') AS bio,
           COALESCE(operator_status, 'online') AS operator_status,
           COALESCE(public_profile_enabled, false) AS public_profile_enabled,
           public_slug,
           COALESCE(equipped_frame, 'frame_none') AS equipped_frame,
           COALESCE(equipped_overlay, 'overlay_none') AS equipped_overlay,
           COALESCE(equipped_theme, 'theme_emerald') AS equipped_theme,
           COALESCE(equipped_badge, 'badge_none') AS equipped_badge,
           COALESCE(plan_tier, 'free') AS plan_tier
      INTO v_user
      FROM public.usuarios_app
     WHERE btrim(dni) = btrim(p_dni)
     LIMIT 1;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Cuenta no encontrada.');
    END IF;

    SELECT count(*)::integer INTO v_devices
      FROM public.dispositivos_confiables
     WHERE btrim(dni) = v_user.dni AND revocado = false;

    SELECT count(*)::integer INTO v_tickets
      FROM public.reportes_diagnostico
     WHERE specs_json->>'owner_dni' = v_user.dni;

    SELECT COALESCE(jsonb_agg(item_id ORDER BY granted_at DESC), '[]'::jsonb)
      INTO v_owned
      FROM public.user_entitlements
     WHERE btrim(dni) = v_user.dni;

    RETURN jsonb_build_object(
        'ok', true,
        'dni', v_user.dni,
        'correo', v_user.correo,
        'nickname', v_user.nickname,
        'avatar_data', v_user.avatar_data,
        'banner_data', v_user.banner_data,
        'rol', v_user.rol,
        'bio', v_user.bio,
        'operator_status', v_user.operator_status,
        'public_profile_enabled', v_user.public_profile_enabled,
        'public_slug', v_user.public_slug,
        'equipped_frame', v_user.equipped_frame,
        'equipped_overlay', v_user.equipped_overlay,
        'equipped_theme', v_user.equipped_theme,
        'equipped_badge', v_user.equipped_badge,
        'plan_tier', v_user.plan_tier,
        'owned_items', v_owned,
        'dispositivos_confiables', v_devices,
        'tickets_count', v_tickets
    );
END;
$$;

-- 7. ACTUALIZAR PERFIL VIVO Y EQUIPAR COSMÉTICOS (VERIFICANDO PROPIEDAD EN SERVIDOR)
CREATE OR REPLACE FUNCTION public.actualizar_perfil_vivo(
    p_dni text,
    p_nickname text DEFAULT NULL,
    p_bio text DEFAULT NULL,
    p_operator_status text DEFAULT NULL,
    p_public_profile_enabled boolean DEFAULT NULL,
    p_public_slug text DEFAULT NULL,
    p_equipped_frame text DEFAULT NULL,
    p_equipped_overlay text DEFAULT NULL,
    p_equipped_theme text DEFAULT NULL,
    p_equipped_badge text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_dni text := btrim(COALESCE(p_dni, ''));
    v_cur RECORD;
    v_nick text;
    v_bio text;
    v_status text;
    v_pub boolean;
    v_slug text;
    v_frame text;
    v_overlay text;
    v_theme text;
    v_badge text;
    v_check_id text;
    v_check_cat text;
    v_allowed boolean;
BEGIN
    SELECT * INTO v_cur FROM public.usuarios_app WHERE btrim(dni) = v_dni LIMIT 1;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Cuenta no encontrada.');
    END IF;

    v_nick := COALESCE(NULLIF(left(btrim(COALESCE(p_nickname, '')), 40), ''), COALESCE(v_cur.nickname, 'Operador'));
    v_bio := CASE WHEN p_bio IS NULL THEN COALESCE(v_cur.bio, '') ELSE left(btrim(p_bio), 160) END;
    v_status := COALESCE(NULLIF(lower(btrim(COALESCE(p_operator_status, ''))), ''), COALESCE(v_cur.operator_status, 'online'));
    IF v_status NOT IN ('online', 'available', 'diagnosing', 'lab', 'busy') THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Estado de operador inválido.');
    END IF;

    v_pub := COALESCE(p_public_profile_enabled, COALESCE(v_cur.public_profile_enabled, false));
    IF p_public_slug IS NULL THEN
        v_slug := v_cur.public_slug;
    ELSE
        v_slug := lower(btrim(p_public_slug));
        IF v_slug = '' THEN
            v_slug := NULL;
        ELSIF v_slug !~ '^[a-z0-9][a-z0-9_-]{2,27}$' THEN
            RETURN jsonb_build_object('ok', false, 'error', 'El alias público debe tener 3–28 caracteres (letras minúsculas, números, guion o guion bajo).');
        ELSIF EXISTS (
            SELECT 1 FROM public.usuarios_app
             WHERE lower(public_slug) = v_slug AND btrim(dni) <> v_dni
        ) THEN
            RETURN jsonb_build_object('ok', false, 'conflict', true, 'error', 'Ese alias público ya está en uso.');
        END IF;
    END IF;

    IF v_pub AND (v_slug IS NULL OR v_slug = '') THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Define un alias público antes de activar tu Tarjeta Pública.');
    END IF;

    v_frame   := COALESCE(NULLIF(btrim(COALESCE(p_equipped_frame, '')), ''),   COALESCE(v_cur.equipped_frame, 'frame_none'));
    v_overlay := COALESCE(NULLIF(btrim(COALESCE(p_equipped_overlay, '')), ''), COALESCE(v_cur.equipped_overlay, 'overlay_none'));
    v_theme   := COALESCE(NULLIF(btrim(COALESCE(p_equipped_theme, '')), ''),   COALESCE(v_cur.equipped_theme, 'theme_emerald'));
    v_badge   := COALESCE(NULLIF(btrim(COALESCE(p_equipped_badge, '')), ''),   COALESCE(v_cur.equipped_badge, 'badge_none'));

    -- Verificación estricta de propiedad (antifraude) para los 4 slots cosméticos
    FOR v_check_id, v_check_cat IN
        VALUES (v_frame, 'frame'), (v_overlay, 'overlay'), (v_theme, 'theme'), (v_badge, 'badge')
    LOOP
        SELECT EXISTS (
            SELECT 1
              FROM public.cosmetic_catalog c
             WHERE c.item_id = v_check_id
               AND c.category = v_check_cat
               AND c.active = true
               AND (
                   c.price_cents = 0
                   OR EXISTS (
                       SELECT 1 FROM public.user_entitlements e
                        WHERE btrim(e.dni) = v_dni AND e.item_id = c.item_id
                   )
               )
        ) INTO v_allowed;

        IF NOT v_allowed THEN
            RETURN jsonb_build_object(
                'ok', false,
                'forbidden', true,
                'error', 'No posees el cosmético seleccionado (' || v_check_id || ') en tu inventario verificado.'
            );
        END IF;
    END LOOP;

    UPDATE public.usuarios_app
       SET nickname = v_nick,
           bio = v_bio,
           operator_status = v_status,
           public_profile_enabled = v_pub,
           public_slug = v_slug,
           equipped_frame = v_frame,
           equipped_overlay = v_overlay,
           equipped_theme = v_theme,
           equipped_badge = v_badge
     WHERE btrim(dni) = v_dni;

    RETURN jsonb_build_object(
        'ok', true,
        'profile', jsonb_build_object(
            'nickname', v_nick,
            'bio', v_bio,
            'operator_status', v_status,
            'public_profile_enabled', v_pub,
            'public_slug', v_slug,
            'equipped_frame', v_frame,
            'equipped_overlay', v_overlay,
            'equipped_theme', v_theme,
            'equipped_badge', v_badge,
            'plan_tier', COALESCE(v_cur.plan_tier, 'free')
        )
    );
END;
$$;

-- 8. LISTAR CATÁLOGO E INVENTARIO DEL USUARIO
CREATE OR REPLACE FUNCTION public.listar_catalogo_y_inventario(p_dni text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_dni text := btrim(COALESCE(p_dni, ''));
    v_cat jsonb := '[]'::jsonb;
    v_owned jsonb := '[]'::jsonb;
    v_plan text := 'free';
BEGIN
    SELECT COALESCE(plan_tier, 'free') INTO v_plan
      FROM public.usuarios_app WHERE btrim(dni) = v_dni LIMIT 1;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'item_id', item_id,
                'category', category,
                'nombre', nombre,
                'descripcion', descripcion,
                'price_cents', price_cents,
                'currency', currency,
                'rarity', rarity
            )
            ORDER BY category, sort_order, item_id
        ),
        '[]'::jsonb
    )
      INTO v_cat
      FROM public.cosmetic_catalog
     WHERE active = true;

    SELECT COALESCE(jsonb_agg(item_id ORDER BY granted_at DESC), '[]'::jsonb)
      INTO v_owned
      FROM public.user_entitlements
     WHERE btrim(dni) = v_dni;

    RETURN jsonb_build_object(
        'ok', true,
        'catalog', v_cat,
        'owned_items', v_owned,
        'plan_tier', COALESCE(v_plan, 'free')
    );
END;
$$;

-- 9. EMITIR VOUCHER DE 1 USO (SOLO ADMIN)
CREATE OR REPLACE FUNCTION public.emitir_voucher_cosmetico(
    p_admin_dni text,
    p_item_id text,
    p_voucher_hash text,
    p_expires_days integer DEFAULT 30,
    p_note text DEFAULT NULL,
    p_allow_env_admin boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_admin text := btrim(COALESCE(p_admin_dni, ''));
    v_is_admin boolean := false;
    v_item RECORD;
    v_days integer := GREATEST(1, LEAST(365, COALESCE(p_expires_days, 30)));
BEGIN
    IF p_allow_env_admin THEN
        v_is_admin := true;
    ELSE
        SELECT EXISTS (
            SELECT 1 FROM public.usuarios_app WHERE btrim(dni) = v_admin AND rol = 'admin'
        ) INTO v_is_admin;
    END IF;

    IF NOT v_is_admin THEN
        RETURN jsonb_build_object('ok', false, 'forbidden', true, 'error', 'Solo administradores pueden emitir vouchers.');
    END IF;

    SELECT item_id, nombre, category INTO v_item
      FROM public.cosmetic_catalog
     WHERE item_id = btrim(COALESCE(p_item_id, '')) AND active = true AND price_cents > 0;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Ítem de catálogo inválido o gratuito.');
    END IF;

    INSERT INTO public.redemption_vouchers (voucher_hash, item_id, issued_by_dni, note, expires_at)
    VALUES (p_voucher_hash, v_item.item_id, v_admin, left(COALESCE(p_note, ''), 160), now() + make_interval(days => v_days));

    RETURN jsonb_build_object(
        'ok', true,
        'item_id', v_item.item_id,
        'nombre', v_item.nombre,
        'category', v_item.category,
        'expires_days', v_days
    );
END;
$$;

-- 10. CANJEAR VOUCHER ATÓMICO (FOR UPDATE — CERO DOBLE CANJE)
CREATE OR REPLACE FUNCTION public.canjear_voucher_cosmetico(
    p_dni text,
    p_voucher_hash text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_dni text := btrim(COALESCE(p_dni, ''));
    v_v RECORD;
    v_item RECORD;
BEGIN
    SELECT * INTO v_v
      FROM public.redemption_vouchers
     WHERE voucher_hash = p_voucher_hash
     FOR UPDATE;

    IF NOT FOUND OR v_v.redeemed_at IS NOT NULL OR v_v.expires_at <= now() THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Código inválido, expirado o ya utilizado.');
    END IF;

    SELECT item_id, nombre, category INTO v_item
      FROM public.cosmetic_catalog
     WHERE item_id = v_v.item_id AND active = true;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'El cosmético asociado ya no está disponible.');
    END IF;

    IF EXISTS (SELECT 1 FROM public.user_entitlements WHERE btrim(dni) = v_dni AND item_id = v_item.item_id) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Ya posees este ítem en tu inventario.');
    END IF;

    UPDATE public.redemption_vouchers
       SET redeemed_by_dni = v_dni,
           redeemed_at = now()
     WHERE id = v_v.id;

    INSERT INTO public.user_entitlements (dni, item_id, source, order_ref)
    VALUES (v_dni, v_item.item_id, 'voucher', v_v.id::text)
    ON CONFLICT (dni, item_id) DO NOTHING;

    IF v_item.category = 'pro_pass' THEN
        UPDATE public.usuarios_app SET plan_tier = 'pro' WHERE btrim(dni) = v_dni;
    END IF;

    RETURN jsonb_build_object(
        'ok', true,
        'item_id', v_item.item_id,
        'nombre', v_item.nombre,
        'category', v_item.category,
        'plan_tier', CASE WHEN v_item.category = 'pro_pass' THEN 'pro' ELSE NULL END
    );
END;
$$;

-- 11. OTORGAR ENTITLEMENT POR WEBHOOK DE PAGO VERIFICADO (IDEMPOTENTE)
CREATE OR REPLACE FUNCTION public.otorgar_entitlement_pago(
    p_provider text,
    p_external_payment_id text,
    p_dni text,
    p_item_id text,
    p_amount_cents integer,
    p_currency text DEFAULT 'PEN'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_dni text := btrim(COALESCE(p_dni, ''));
    v_item RECORD;
    v_prov text := lower(btrim(COALESCE(p_provider, '')));
    v_ext text := btrim(COALESCE(p_external_payment_id, ''));
BEGIN
    IF v_prov NOT IN ('stripe', 'mercadopago', 'culqi') OR v_ext = '' OR v_dni = '' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Parámetros de pago inválidos.');
    END IF;

    IF EXISTS (SELECT 1 FROM public.payment_orders WHERE provider = v_prov AND external_payment_id = v_ext) THEN
        RETURN jsonb_build_object('ok', true, 'idempotent', true);
    END IF;

    SELECT item_id, category, price_cents, currency INTO v_item
      FROM public.cosmetic_catalog
     WHERE item_id = btrim(COALESCE(p_item_id, '')) AND active = true;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Ítem no encontrado en catálogo.');
    END IF;

    IF COALESCE(p_amount_cents, 0) < v_item.price_cents THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Monto pagado insuficiente frente al catálogo.');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.usuarios_app WHERE btrim(dni) = v_dni) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Cuenta destino inexistente.');
    END IF;

    INSERT INTO public.payment_orders (provider, external_payment_id, dni, item_id, amount_cents, currency, status)
    VALUES (v_prov, v_ext, v_dni, v_item.item_id, p_amount_cents, upper(COALESCE(p_currency, 'PEN')), 'paid');

    INSERT INTO public.user_entitlements (dni, item_id, source, order_ref)
    VALUES (v_dni, v_item.item_id, v_prov, v_ext)
    ON CONFLICT (dni, item_id) DO NOTHING;

    IF v_item.category = 'pro_pass' THEN
        UPDATE public.usuarios_app SET plan_tier = 'pro' WHERE btrim(dni) = v_dni;
    END IF;

    RETURN jsonb_build_object('ok', true, 'item_id', v_item.item_id, 'category', v_item.category);
END;
$$;

-- 12. TARJETA PÚBLICA DE OPERADOR (CERO DNI, CERO CORREO, CERO TICKETS/3D)
CREATE OR REPLACE FUNCTION public.consultar_perfil_publico(p_slug text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_slug text := lower(btrim(COALESCE(p_slug, '')));
    v_u RECORD;
BEGIN
    IF v_slug !~ '^[a-z0-9][a-z0-9_-]{2,27}$' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Perfil público no encontrado.');
    END IF;

    SELECT public_slug,
           COALESCE(nickname, 'Operador') AS nickname,
           COALESCE(bio, '') AS bio,
           COALESCE(operator_status, 'online') AS operator_status,
           avatar_data,
           banner_data,
           COALESCE(equipped_frame, 'frame_none') AS equipped_frame,
           COALESCE(equipped_overlay, 'overlay_none') AS equipped_overlay,
           COALESCE(equipped_theme, 'theme_emerald') AS equipped_theme,
           COALESCE(equipped_badge, 'badge_none') AS equipped_badge,
           COALESCE(plan_tier, 'free') AS plan_tier
      INTO v_u
      FROM public.usuarios_app
     WHERE lower(public_slug) = v_slug
       AND public_profile_enabled = true
     LIMIT 1;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Perfil público no disponible o privado.');
    END IF;

    RETURN jsonb_build_object(
        'ok', true,
        'profile', jsonb_build_object(
            'public_slug', v_u.public_slug,
            'nickname', v_u.nickname,
            'bio', v_u.bio,
            'operator_status', v_u.operator_status,
            'avatar_data', v_u.avatar_data,
            'banner_data', v_u.banner_data,
            'equipped_frame', v_u.equipped_frame,
            'equipped_overlay', v_u.equipped_overlay,
            'equipped_theme', v_u.equipped_theme,
            'equipped_badge', v_u.equipped_badge,
            'plan_tier', v_u.plan_tier
        )
    );
END;
$$;

-- 13. ACTUALIZAR eliminar_cuenta_completa PARA PURGAR TAMBIÉN user_entitlements
CREATE OR REPLACE FUNCTION public.eliminar_cuenta_completa(p_dni text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clean_dni text := btrim(p_dni);
    v_ticket_ids text[];
    v_tickets_deleted integer := 0;
BEGIN
    SELECT COALESCE(array_agg(id_ticket), ARRAY[]::text[])
      INTO v_ticket_ids
      FROM public.reportes_diagnostico
     WHERE specs_json->>'owner_dni' = v_clean_dni;

    IF array_length(v_ticket_ids, 1) IS NOT NULL THEN
        DELETE FROM public.sugerencias_locales WHERE id_ticket = ANY(v_ticket_ids);
    END IF;

    DELETE FROM public.reportes_diagnostico WHERE specs_json->>'owner_dni' = v_clean_dni;
    GET DIAGNOSTICS v_tickets_deleted = ROW_COUNT;

    DELETE FROM public.codigos_otp WHERE btrim(dni) = v_clean_dni;
    DELETE FROM public.sesiones_activas WHERE btrim(dni) = v_clean_dni;
    DELETE FROM public.dispositivos_confiables WHERE btrim(dni) = v_clean_dni;
    DELETE FROM public.user_entitlements WHERE btrim(dni) = v_clean_dni;
    DELETE FROM public.usuarios_app WHERE btrim(dni) = v_clean_dni;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Cuenta no encontrada.');
    END IF;

    RETURN jsonb_build_object('ok', true, 'tickets_eliminados', v_tickets_deleted);
END;
$$;

-- 14. RESTRINGIR TODOS LOS RPC NUEVOS/ACTUALIZADOS EXCLUSIVAMENTE A SERVICE_ROLE
REVOKE ALL ON FUNCTION public.obtener_perfil_cuenta(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.actualizar_perfil_vivo(text, text, text, text, boolean, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.listar_catalogo_y_inventario(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.emitir_voucher_cosmetico(text, text, text, integer, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.canjear_voucher_cosmetico(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.otorgar_entitlement_pago(text, text, text, text, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.consultar_perfil_publico(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.eliminar_cuenta_completa(text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.obtener_perfil_cuenta(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.actualizar_perfil_vivo(text, text, text, text, boolean, text, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.listar_catalogo_y_inventario(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.emitir_voucher_cosmetico(text, text, text, integer, text, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.canjear_voucher_cosmetico(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.otorgar_entitlement_pago(text, text, text, text, integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.consultar_perfil_publico(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.eliminar_cuenta_completa(text) TO service_role;

COMMIT;
