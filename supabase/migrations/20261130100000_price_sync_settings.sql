-- Which AI provider/model the price sync uses, set by ops. The API key lives in Vault and is write-only:
-- no client role can read it back; only the price-sync Edge Function (service role) can fetch it.
create table public.price_sync_settings (
  singleton boolean primary key default true check (singleton),
  provider text not null default 'gemini' check (provider in ('gemini', 'openai', 'anthropic')),
  model text not null default 'gemini-2.5-flash' check (char_length(btrim(model)) between 2 and 80),
  key_secret_id uuid
);
insert into public.price_sync_settings default values;
alter table public.price_sync_settings enable row level security;
revoke all on table public.price_sync_settings from anon, authenticated;

create function public.get_price_sync_settings()
returns table (provider text, model text, key_set boolean)
language sql stable security definer set search_path = ''
as $$
  select s.provider, s.model, s.key_secret_id is not null
    from public.price_sync_settings s
   where (select private.is_ops());
$$;

-- A blank p_key keeps the stored key.
create function public.set_price_sync_settings(p_provider text, p_model text, p_key text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not (select private.is_ops()) then
    raise exception 'Ops only.' using errcode = '42501';
  end if;
  select key_secret_id into v_id from public.price_sync_settings;
  if nullif(btrim(p_key), '') is not null then
    if v_id is null then
      v_id := vault.create_secret(btrim(p_key), 'price_sync_api_key', 'AI provider key for the weekly price sync');
    else
      perform vault.update_secret(v_id, btrim(p_key));
    end if;
  end if;
  update public.price_sync_settings
     set provider = p_provider, model = btrim(p_model), key_secret_id = v_id;
end;
$$;

-- Service role only: the one place the key is ever read.
create function public.price_sync_config()
returns table (provider text, model text, api_key text)
language sql stable security definer set search_path = ''
as $$
  select s.provider, s.model, (select d.decrypted_secret from vault.decrypted_secrets d where d.id = s.key_secret_id)
    from public.price_sync_settings s;
$$;

revoke all on function public.get_price_sync_settings(), public.price_sync_config() from public, anon, authenticated;
revoke all on function public.set_price_sync_settings(text, text, text) from public, anon, authenticated;
grant execute on function public.get_price_sync_settings(), public.set_price_sync_settings(text, text, text) to authenticated;
grant execute on function public.price_sync_config() to service_role;
