-- =============================================================================
-- INDISERV ANALYTICA — AUDITORÍA RONDA 7: ENDURECIMIENTO DE PAGOS Y ARCO OAUTH
-- Cierra:
--   1. Validación estricta de moneda (p_currency = v_item.currency) en otorgar_entitlement_pago
--   2. Columna auth_user_id en usuarios_app para purga O(1) en auth.users sin límite de 1,000 cuentas
-- Ejecutar en: Supabase Dashboard -> SQL Editor -> New Query -> Run
-- =============================================================================

BEGIN;

-- 1. ALMACENAR auth_user_id (UUID de Supabase Auth) PARA BORRADO ARCO EXACTO O(1)
ALTER TABLE public.usuarios_app
    ADD COLUMN IF NOT EXISTS auth_user_id uuid;

CREATE INDEX IF NOT EXISTS idx_usuarios_app_auth_user_id
    ON public.usuarios_app (auth_user_id)
    WHERE auth_user_id IS NOT NULL;

-- 2. ENDURECER otorgar_entitlement_pago EXIGIENDO COINCIDENCIA EXACTA DE MONEDA Y MONTO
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
    v_curr text := upper(btrim(COALESCE(p_currency, '')));
BEGIN
    IF v_prov NOT IN ('stripe', 'mercadopago', 'culqi') OR v_ext = '' OR v_dni = '' OR v_curr = '' THEN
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

    IF v_curr <> upper(btrim(COALESCE(v_item.currency, 'PEN'))) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'La moneda del pago no coincide con la moneda del catálogo.');
    END IF;

    IF COALESCE(p_amount_cents, 0) < v_item.price_cents THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Monto pagado insuficiente frente al catálogo.');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.usuarios_app WHERE btrim(dni) = v_dni) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Cuenta destino inexistente.');
    END IF;

    INSERT INTO public.payment_orders (provider, external_payment_id, dni, item_id, amount_cents, currency, status)
    VALUES (v_prov, v_ext, v_dni, v_item.item_id, p_amount_cents, v_curr, 'paid');

    INSERT INTO public.user_entitlements (dni, item_id, source, order_ref)
    VALUES (v_dni, v_item.item_id, v_prov, v_ext)
    ON CONFLICT (dni, item_id) DO NOTHING;

    IF v_item.category = 'pro_pass' THEN
        UPDATE public.usuarios_app SET plan_tier = 'pro' WHERE btrim(dni) = v_dni;
    END IF;

    RETURN jsonb_build_object('ok', true, 'item_id', v_item.item_id, 'category', v_item.category);
END;
$$;

REVOKE ALL ON FUNCTION public.otorgar_entitlement_pago(text, text, text, text, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.otorgar_entitlement_pago(text, text, text, text, integer, text) TO service_role;

COMMIT;
