-- Correr UNA VEZ, después de instalar la función recordar-sueldos.
-- Reemplazá TU_PROJECT_REF y TU_ANON_KEY (Project Settings → API). Son los mismos valores que usaste en cron_envios.sql.
-- Manda los recordatorios de sueldos todos los días a las 8:00 (hora de Argentina). Si no hay nada por vencer, no manda nada.

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

SELECT cron.unschedule('recordar-sueldos') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'recordar-sueldos');

SELECT cron.schedule(
  'recordar-sueldos',
  '0 11 * * *',
  $$
  SELECT net.http_post(
    url := 'https://TU_PROJECT_REF.supabase.co/functions/v1/recordar-sueldos',
    headers := '{"Content-Type": "application/json", "Authorization": "Bearer TU_ANON_KEY"}'::jsonb,
    body := '{}'::jsonb
  );
  $$
);
