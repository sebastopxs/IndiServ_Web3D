-- =============================================================================
-- INDISERV ANALYTICA — PROGRAMACIÓN DIARIA DE PURGA DE REGISTROS EXPIRADOS
-- Si pg_cron está habilitado en el proyecto Supabase, agenda la limpieza diaria
-- (04:00 UTC) de codigos_otp, sesiones_activas, rate_limits y security_alerts (>90d).
-- Ejecutar en: Supabase Dashboard -> SQL Editor -> New Query -> Run
-- =============================================================================

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'indiserv-purge-expired') THEN
            PERFORM cron.unschedule('indiserv-purge-expired');
        END IF;
        PERFORM cron.schedule(
            'indiserv-purge-expired',
            '0 4 * * *',
            'SELECT public.purgar_registros_expirados();'
        );
    END IF;
END $$;
