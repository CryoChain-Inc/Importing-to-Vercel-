-- Weekly market-price refresh. The price-sync Edge Function asks Gemini (with Google Search) for current Ghana retail
-- prices and writes them to product_prices; every product it looked at is logged here so ops can see what changed and why not.
create table public.price_sync_log (
  id uuid primary key default gen_random_uuid(),
  run_at timestamptz not null default now(),
  trigger text not null check (trigger in ('cron', 'manual')),
  product_id uuid not null references public.products (id) on delete cascade,
  old_price numeric(10, 2),
  new_price numeric(10, 2),
  outcome text not null check (outcome in ('applied', 'unchanged', 'skipped')),
  note text,
  sources text[] not null default '{}'
);
create index price_sync_log_run_idx on public.price_sync_log (run_at desc);

alter table public.price_sync_log enable row level security;
revoke all on table public.price_sync_log from anon, authenticated;
grant select on table public.price_sync_log to authenticated;
create policy price_sync_log_ops_read on public.price_sync_log for select to authenticated
  using ((select private.is_ops()));

-- Mondays 05:00 (Accra = UTC). Needs two Vault secrets, created once per project:
--   select vault.create_secret('https://<ref>.supabase.co', 'project_url');
--   select vault.create_secret('<same value as the PRICE_SYNC_SECRET function secret>', 'price_sync_secret');
do $$
begin
  create extension if not exists pg_cron;
  create extension if not exists pg_net;
  perform cron.schedule('weekly-price-sync', '0 5 * * 1', $job$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/price-sync',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'price_sync_secret')),
      body := '{}'::jsonb,
      timeout_milliseconds := 150000);
  $job$);
exception when others then
  raise notice 'pg_cron not scheduled: %', sqlerrm;
end $$;
