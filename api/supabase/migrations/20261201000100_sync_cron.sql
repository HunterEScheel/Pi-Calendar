-- Poll Google Calendar every 10 minutes by invoking the sync-calendars edge function.
--
-- Before this works, store two Vault secrets (SQL editor, once per project):
--   select vault.create_secret('https://<project-ref>.supabase.co', 'project_url');
--   select vault.create_secret('<same value as the SYNC_SECRET function secret>', 'sync_secret');

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule(
  'sync-google-calendars',
  '*/10 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
           || '/functions/v1/sync-calendars',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'sync_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);

-- Expire unclaimed pairing codes / abandoned unpaired devices daily.
select cron.schedule(
  'cleanup-unpaired-devices',
  '17 3 * * *',
  $$ delete from public.devices where user_id is null and created_at < now() - interval '1 day'; $$
);
