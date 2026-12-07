-- =============================================================================
-- INDISERV ANALYTICA — AUDITORÍA RONDA 8: UNICIDAD DE CORREO, ANTI-ORÁCULO Y
-- CONTEO DE MIGRACIÓN DE HASHES LEGACY (indiserv_v1$)
-- =============================================================================
-- Cierra en base de datos:
--   #3 Índice único parcial sobre lower(btrim(correo)) en usuarios_app + validación
--      en registrar_usuario_seguro para impedir colisiones que rompen OAuth.
--   #4 Respuesta neutra en registrar_usuario_seguro (sin oráculo de padrón/cuenta).
--   #7 RPC administrativa contar_hashes_legacy_seguro para verificar migración 100%
--      de hashes heredados indiserv_v1$ hacia PBKDF2-210k.
--
-- Nota previa: si hubiera correos duplicados previos en usuarios_app, revisar con:
--   SELECT lower(btrim(correo)), count(*), array_agg(dni)
--     FROM public.usuarios_app
--    WHERE correo IS NOT NULL AND btrim(correo) <> ''
--    GROUP BY 1 HAVING count(*) > 1;
--
-- Ejecutar en: Supabase Dashboard -> SQL Editor -> New Query -> Run
-- =============================================================================

BEGIN;

-- 1. HALLAZGO #3: UNICIDAD ESTRICTA DE CORREO (CASE-INSENSITIVE) EN usuarios_app
CREATE UNIQUE INDEX IF NOT EXISTS uq_usuarios_app_correo_lower
    ON public.usuarios_app (lower(btrim(correo)))
    WHERE correo IS NOT NULL AND btrim(correo) <> '';

-- 2. HALLAZGOS #3 Y #4: VALIDAR UNICIDAD DE CORREO Y RESPUESTA NEUTRA EN REGISTRO
CREATE OR REPLACE FUNCTION public.registrar_usuario_seguro(
    p_dni text,
    p_nickname text,
    p_correo text,
    p_password_hash text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clean_dni text := btrim(COALESCE(p_dni, ''));
    v_clean_nick text := left(btrim(COALESCE(p_nickname, '')), 40);
    v_clean_correo text := lower(btrim(COALESCE(p_correo, '')));
    v_clean_hash text := btrim(COALESCE(p_password_hash, ''));
    v_neutral_err constant text := 'No fue posible completar el registro con los datos ingresados. Verifica que tu DNI figure en el padrón habilitado y que el DNI o correo no tengan ya una cuenta activa.';
BEGIN
    IF length(v_clean_dni) < 8 OR v_clean_nick = '' OR v_clean_correo = '' OR position('@' in v_clean_correo) = 0 OR v_clean_hash = '' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Datos de registro incompletos.');
    END IF;

    IF v_clean_hash NOT LIKE 'indiserv_pbkdf2$%' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Se requiere hash PBKDF2-HMAC-SHA256 generado en servidor.');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.padron_oficial WHERE btrim(dni) = v_clean_dni) THEN
        RETURN jsonb_build_object('ok', false, 'error', v_neutral_err);
    END IF;

    IF EXISTS (SELECT 1 FROM public.usuarios_app WHERE btrim(dni) = v_clean_dni) THEN
        RETURN jsonb_build_object('ok', false, 'error', v_neutral_err);
    END IF;

    IF EXISTS (
        SELECT 1
          FROM public.usuarios_app
         WHERE lower(btrim(COALESCE(correo, ''))) = v_clean_correo
    ) THEN
        RETURN jsonb_build_object('ok', false, 'error', v_neutral_err);
    END IF;

    INSERT INTO public.usuarios_app (dni, nickname, correo, password_hash, rol)
    VALUES (v_clean_dni, v_clean_nick, v_clean_correo, v_clean_hash, 'operator');

    RETURN jsonb_build_object('ok', true);
EXCEPTION
    WHEN unique_violation THEN
        RETURN jsonb_build_object('ok', false, 'error', v_neutral_err);
END;
$$;

-- 3. HALLAZGO #7: CONTEO ADMINISTRATIVO DE HASHES HEREDADOS indiserv_v1$
CREATE OR REPLACE FUNCTION public.contar_hashes_legacy_seguro(
    p_dni text,
    p_allow_env_admin boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clean_dni text := btrim(COALESCE(p_dni, ''));
    v_is_admin boolean := false;
    v_v1_count integer := 0;
    v_wrapped_count integer := 0;
    v_pbkdf2_count integer := 0;
BEGIN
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
        RETURN jsonb_build_object('ok', false, 'forbidden', true, 'error', 'Solo administradores pueden auditar hashes.');
    END IF;

    SELECT count(*) FILTER (WHERE password_hash LIKE 'indiserv_v1$%')::integer,
           count(*) FILTER (WHERE password_hash LIKE 'indiserv_pbkdf2_v1$%')::integer,
           count(*) FILTER (WHERE password_hash LIKE 'indiserv_pbkdf2$%')::integer
      INTO v_v1_count, v_wrapped_count, v_pbkdf2_count
      FROM public.usuarios_app;

    RETURN jsonb_build_object(
        'ok', true,
        'legacy_v1_count', v_v1_count,
        'wrapped_pbkdf2_v1_count', v_wrapped_count,
        'modern_pbkdf2_count', v_pbkdf2_count
    );
END;
$$;

-- 4. RESTRINGIR EJECUCIÓN EXCLUSIVAMENTE A SERVICE_ROLE
REVOKE ALL ON FUNCTION public.registrar_usuario_seguro(text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.contar_hashes_legacy_seguro(text, boolean) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.registrar_usuario_seguro(text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.contar_hashes_legacy_seguro(text, boolean) TO service_role;

COMMIT;
