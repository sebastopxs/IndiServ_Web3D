-- ============================================================================
-- IndiServ Analytica — Pack de Accesorios para Foto de Perfil y Portada (S/ 5.00)
-- ============================================================================
-- 100% independiente de los modelados 2D/3D y del motor de diagnóstico.
-- Todos los accesorios nuevos tienen precio fijo de S/ 5.00 (500 centavos PEN)
-- y se desbloquean únicamente mediante compra verificada o voucher único.
-- Idempotente: seguro de ejecutar múltiples veces en SQL Editor.
-- ============================================================================

INSERT INTO public.cosmetic_catalog (item_id, category, nombre, descripcion, price_cents, currency, rarity, sort_order, active) VALUES
    -- 6 Accesorios para Foto de Perfil (category = 'frame', S/ 5.00 c/u)
    ('frame_neon_cat_ears',  'frame',   'Orejas Cyber Neón',      'Orejas holográficas cian y fucsia flotando sobre tu foto de perfil.',                 500, 'PEN', 'rare', 15, true),
    ('frame_royal_crown',    'frame',   'Corona Analytica',       'Corona dorada flotante con halo sutil encima de tu avatar.',                           500, 'PEN', 'epic', 16, true),
    ('frame_pixel_visor',    'frame',   'Visor Cyber HUD',        'Marco con visor neón futurista y destello lateral en tu foto de perfil.',              500, 'PEN', 'rare', 17, true),
    ('frame_plasma_orbit',   'frame',   'Órbita Plasma',          'Anillo energético orbital con partículas luminosas girando alrededor del avatar.',     500, 'PEN', 'epic', 18, true),
    ('frame_emerald_wings',  'frame',   'Alas Tech Esmeralda',    'Alas geométricas luminosas que enmarcan tu foto de perfil.',                           500, 'PEN', 'epic', 19, true),
    ('frame_sakura_halo',    'frame',   'Halo Sakura Neón',       'Aro luminoso rosa y cian con pétalos brillantes alrededor del avatar.',                500, 'PEN', 'rare', 20, true),

    -- 6 Accesorios para Banner / Portada (category = 'overlay', S/ 5.00 c/u)
    ('overlay_cyber_rain',      'overlay', 'Lluvia Digital Matrix',   'Pulsos digitales esmeralda descendiendo suavemente sobre tu portada.',               500, 'PEN', 'rare', 14, true),
    ('overlay_aurora_waves',    'overlay', 'Ondas Aurora Boreal',     'Velos luminosos cian, violeta y esmeralda en movimiento continuo en el banner.',     500, 'PEN', 'epic', 15, true),
    ('overlay_starfield_drift', 'overlay', 'Estrellas & Nebulosa',    'Constelación animada de destellos estelares flotando sobre tu portada.',             500, 'PEN', 'rare', 16, true),
    ('overlay_circuit_corners', 'overlay', 'Esquinas Circuito HUD',   'Marcos tácticos de circuito electrónico con LEDs en las 4 esquinas del banner.',     500, 'PEN', 'rare', 17, true),
    ('overlay_sakura_petals',   'overlay', 'Pétalos Sakura',          'Pétalos rosados luminosos cayendo suavemente sobre la portada.',                     500, 'PEN', 'epic', 18, true),
    ('overlay_gold_confetti',   'overlay', 'Destellos Dorados VIP',   'Chispas y estrellas doradas animadas sobre tu banner de perfil.',                    500, 'PEN', 'epic', 19, true)
ON CONFLICT (item_id) DO UPDATE
SET nombre      = EXCLUDED.nombre,
    descripcion = EXCLUDED.descripcion,
    price_cents = EXCLUDED.price_cents,
    currency    = EXCLUDED.currency,
    rarity      = EXCLUDED.rarity,
    sort_order  = EXCLUDED.sort_order,
    active      = true;

-- Parche idempotente para listar_catalogo_y_inventario (incluye sort_order correctamente en el ORDER BY)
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

REVOKE ALL ON FUNCTION public.listar_catalogo_y_inventario(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.listar_catalogo_y_inventario(text) TO service_role;
