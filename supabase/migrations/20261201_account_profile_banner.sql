-- =============================================================================
-- INDISERV ANALYTICA — BANNER PERSONALIZABLE DE CUENTA (TIPO PORTADA 3:1)
-- Ejecutar en: Supabase Dashboard -> SQL Editor -> New Query -> Run
-- =============================================================================

BEGIN;

-- 1. COLUMNA DE BANNER COMPACTO (DATA URI WEBP/JPEG <= 180 KB)
ALTER TABLE public.usuarios_app
    ADD COLUMN IF NOT EXISTS banner_data text;

-- 2. ACTUALIZAR obtener_perfil_cuenta PARA DEVOLVER TAMBIÉN banner_data (PRESERVANDO rol)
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
BEGIN
    SELECT btrim(dni) AS dni,
           btrim(correo) AS correo,
           COALESCE(nickname, 'Operador') AS nickname,
           avatar_data,
           banner_data,
           COALESCE(rol, 'operator') AS rol
      INTO v_user
      FROM public.usuarios_app
     WHERE btrim(dni) = btrim(p_dni)
     LIMIT 1;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Cuenta no encontrada.');
    END IF;

    SELECT count(*)::integer
      INTO v_devices
      FROM public.dispositivos_confiables
     WHERE btrim(dni) = v_user.dni
       AND revocado = false;

    SELECT count(*)::integer
      INTO v_tickets
      FROM public.reportes_diagnostico
     WHERE specs_json->>'owner_dni' = v_user.dni;

    RETURN jsonb_build_object(
        'ok', true,
        'dni', v_user.dni,
        'correo', v_user.correo,
        'nickname', v_user.nickname,
        'avatar_data', v_user.avatar_data,
        'banner_data', v_user.banner_data,
        'rol', v_user.rol,
        'dispositivos_confiables', v_devices,
        'tickets_count', v_tickets
    );
END;
$$;

-- 3. ACTUALIZAR O ELIMINAR BANNER DE PERFIL (SOLO SERVICE_ROLE)
CREATE OR REPLACE FUNCTION public.actualizar_banner_usuario(
    p_dni text,
    p_banner_data text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clean text := NULLIF(btrim(COALESCE(p_banner_data, '')), '');
BEGIN
    UPDATE public.usuarios_app
       SET banner_data = v_clean
     WHERE btrim(dni) = btrim(p_dni);

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Cuenta no encontrada.');
    END IF;

    RETURN jsonb_build_object(
        'ok', true,
        'banner_data', v_clean
    );
END;
$$;

-- 4. RESTRINGIR EJECUCIÓN EXCLUSIVAMENTE A SERVICE_ROLE
REVOKE ALL ON FUNCTION public.obtener_perfil_cuenta(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.actualizar_banner_usuario(text, text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.obtener_perfil_cuenta(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.actualizar_banner_usuario(text, text) TO service_role;

COMMIT;
