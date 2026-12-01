-- =============================================================================
-- INDISERV ANALYTICA — AUDITORÍA RONDA 6: TABLA DEDICADA DE ALERTAS Y PURGA
-- Cierra:
--   1. Separación de alertas Honeytoken fuera de sugerencias_locales (anti log-flooding)
--   2. Purga automática de alertas > 90 días dentro de purgar_registros_expirados()
--   3. Compatibilidad retroactiva al listar alertas históricas HONEY-%
-- Ejecutar en: Supabase Dashboard -> SQL Editor -> New Query -> Run
-- =============================================================================

BEGIN;

-- 1. TABLA DEDICADA DE ALERTAS DE SEGURIDAD (SOLO SERVICE_ROLE)
CREATE TABLE IF NOT EXISTS public.security_alerts (
    id_ticket text PRIMARY KEY,
    tipo text NOT NULL,
    sugerencia text NOT NULL,
    ip_origen text,
    creado_en timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_security_alerts_creado_en
    ON public.security_alerts (creado_en DESC);

ALTER TABLE public.security_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.security_alerts FROM PUBLIC, anon, authenticated;

-- 2. LISTAR ALERTAS HONEYTOKEN DESDE security_alerts (+ LEGADO HONEY-% EN sugerencias_locales)
CREATE OR REPLACE FUNCTION public.listar_alertas_honeytoken_seguro(
    p_dni text,
    p_limite integer DEFAULT 15,
    p_allow_env_admin boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clean_dni text := btrim(COALESCE(p_dni, ''));
    v_lim integer := GREATEST(1, LEAST(50, COALESCE(p_limite, 15)));
    v_is_admin boolean := false;
    v_rows jsonb := '[]'::jsonb;
BEGIN
    IF v_clean_dni = '' THEN
        RETURN jsonb_build_object('ok', false, 'forbidden', true, 'error', 'No autorizado.');
    END IF;

    IF p_allow_env_admin THEN
        v_is_admin := true;
    ELSE
        SELECT EXISTS (
            SELECT 1
              FROM public.usuarios_app
             WHERE btrim(dni) = v_clean_dni
               AND rol = 'admin'
        ) INTO v_is_admin;
    END IF;

    IF NOT v_is_admin THEN
        RETURN jsonb_build_object(
            'ok', false,
            'forbidden', true,
            'error', 'Acceso exclusivo para administradores de seguridad.'
        );
    END IF;

    SELECT COALESCE(jsonb_agg(jsonb_build_object('id_ticket', t.id_ticket, 'sugerencia', t.sugerencia)), '[]'::jsonb)
      INTO v_rows
      FROM (
          SELECT id_ticket, sugerencia, creado_en AS sort_ts
            FROM public.security_alerts
          UNION ALL
          SELECT id_ticket, sugerencia, now() - interval '365 days' AS sort_ts
            FROM public.sugerencias_locales
           WHERE id_ticket LIKE 'HONEY-%'
           ORDER BY sort_ts DESC, id_ticket DESC
           LIMIT v_lim
      ) t;

    RETURN jsonb_build_object('ok', true, 'alerts', v_rows);
END;
$$;

-- 3. ACTUALIZAR purgar_registros_expirados PARA PURGAR TAMBIÉN security_alerts (> 90 DÍAS)
CREATE OR REPLACE FUNCTION public.purgar_registros_expirados()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_otp integer := 0;
    v_sess integer := 0;
    v_rl integer := 0;
    v_alerts integer := 0;
BEGIN
    DELETE FROM public.codigos_otp
     WHERE expira_en < now() - interval '1 day'
        OR (usado = true AND creado_en < now() - interval '1 day');
    GET DIAGNOSTICS v_otp = ROW_COUNT;

    DELETE FROM public.sesiones_activas
     WHERE expira_en < now() - interval '1 day'
        OR (revocada = true AND creada_en < now() - interval '1 day');
    GET DIAGNOSTICS v_sess = ROW_COUNT;

    DELETE FROM public.rate_limits
     WHERE window_start < now() - interval '24 hours'
       AND (locked_until IS NULL OR locked_until < now());
    GET DIAGNOSTICS v_rl = ROW_COUNT;

    DELETE FROM public.security_alerts
     WHERE creado_en < now() - interval '90 days';
    GET DIAGNOSTICS v_alerts = ROW_COUNT;

    RETURN jsonb_build_object(
        'ok', true,
        'otp_deleted', v_otp,
        'sessions_deleted', v_sess,
        'rate_limits_deleted', v_rl,
        'alerts_deleted', v_alerts
    );
END;
$$;

-- 4. RESTRINGIR EJECUCIÓN EXCLUSIVAMENTE A SERVICE_ROLE
REVOKE ALL ON FUNCTION public.listar_alertas_honeytoken_seguro(text, integer, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.purgar_registros_expirados() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.listar_alertas_honeytoken_seguro(text, integer, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.purgar_registros_expirados() TO service_role;

COMMIT;
