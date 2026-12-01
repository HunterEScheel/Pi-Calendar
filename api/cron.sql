-- Optional but recommended: daily job that keeps repeating events filled in
-- ~2 years ahead. Run once in the SQL editor AFTER schema.sql and after
-- deploying the picalendar-extend-series function.
-- Replace YOUR_PROJECT_REF below. No secrets to copy: the token is generated
-- by schema.sql and read from picalendar.app_secrets at run time.

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule('picalendar-extend-series')
where exists (select 1 from cron.job where jobname = 'picalendar-extend-series');

select cron.schedule(
  'picalendar-extend-series',
  '17 9 * * *',
  $$
  select net.http_post(
    url := 'https://YOUR_PROJECT_REF.supabase.co/functions/v1/picalendar-extend-series',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-token', (select value from picalendar.app_secrets where name = 'cron_token')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);
