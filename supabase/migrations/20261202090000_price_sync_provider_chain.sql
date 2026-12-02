-- Price sync AI as an ordered chain: the first enabled provider runs; if it fails, the next one takes over.
-- Keys stay in Vault and are write-only; the app only ever sees the last 4 characters so ops can tell keys apart.
-- Each row also remembers the last time it worked or failed, so Settings can show what is really running.
create table public.price_sync_providers (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('gemini', 'openai', 'anthropic', 'groq', 'openrouter')),
  model text not null check (char_length(btrim(model)) between 2 and 80),
  key_secret_id uuid not null,
  position int not null,
  enabled boolean not null default true,
  last_ok_at timestamptz,
  last_error text,
  last_error_at timestamptz
);
alter table public.price_sync_providers enable row level security;
revoke all on table public.price_sync_providers from anon, authenticated;

-- Carry over the single provider that was configured before.
insert into public.price_sync_providers (provider, model, key_secret_id, position)
select provider, model, key_secret_id, 0 from public.price_sync_settings where key_secret_id is not null;

drop function public.get_price_sync_settings(), public.price_sync_config();
drop function public.set_price_sync_settings(text, text, text);
drop table public.price_sync_settings;

create function public.get_price_sync_chain()
returns table (
  id uuid, provider text, model text, enabled boolean, key_hint text,
  last_ok_at timestamptz, last_error text, last_error_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.provider, p.model, p.enabled,
         (select right(d.decrypted_secret, 4) from vault.decrypted_secrets d where d.id = p.key_secret_id),
         p.last_ok_at, p.last_error, p.last_error_at
    from public.price_sync_providers p
   where (select private.is_ops())
   order by p.position;
$$;

-- p_id null adds a provider at the end of the chain (key required). A blank p_key keeps the stored key.
create function public.save_price_sync_provider(
  p_id uuid, p_provider text, p_model text, p_key text, p_enabled boolean
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_secret uuid;
  v_key text := nullif(btrim(p_key), '');
begin
  if not (select private.is_ops()) then
    raise exception 'Ops only.' using errcode = '42501';
  end if;
  if p_id is null then
    if v_key is null then
      raise exception 'An API key is required.';
    end if;
    v_secret := vault.create_secret(v_key, 'price_sync_' || gen_random_uuid(), 'AI provider key for the price sync');
    insert into public.price_sync_providers (provider, model, key_secret_id, position, enabled)
    values (p_provider, btrim(p_model), v_secret,
            coalesce((select max(position) from public.price_sync_providers), -1) + 1, p_enabled);
  else
    select key_secret_id into v_secret from public.price_sync_providers where id = p_id;
    if not found then
      raise exception 'Provider not found.';
    end if;
    if v_key is not null then
      perform vault.update_secret(v_secret, v_key);
    end if;
    -- Saving clears the old failure so the row shows fresh status after the next run.
    update public.price_sync_providers
       set provider = p_provider, model = btrim(p_model), enabled = p_enabled,
           last_error = null, last_error_at = null
     where id = p_id;
  end if;
end;
$$;

create function public.remove_price_sync_provider(p_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_secret uuid;
begin
  if not (select private.is_ops()) then
    raise exception 'Ops only.' using errcode = '42501';
  end if;
  delete from public.price_sync_providers where id = p_id returning key_secret_id into v_secret;
  if v_secret is not null then
    delete from vault.secrets where id = v_secret;
  end if;
end;
$$;

-- p_ids is the full chain in its new order.
create function public.reorder_price_sync_providers(p_ids uuid[])
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not (select private.is_ops()) then
    raise exception 'Ops only.' using errcode = '42501';
  end if;
  update public.price_sync_providers p
     set position = o.i
    from unnest(p_ids) with ordinality as o(id, i)
   where p.id = o.id;
end;
$$;

-- Service role only: the one place keys are ever read. Enabled providers, in order.
create function public.price_sync_chain()
returns table (id uuid, provider text, model text, api_key text)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.provider, p.model, d.decrypted_secret
    from public.price_sync_providers p
    join vault.decrypted_secrets d on d.id = p.key_secret_id
   where p.enabled
   order by p.position;
$$;

revoke all on function public.get_price_sync_chain(), public.price_sync_chain() from public, anon, authenticated;
revoke all on function public.save_price_sync_provider(uuid, text, text, text, boolean) from public, anon, authenticated;
revoke all on function public.remove_price_sync_provider(uuid) from public, anon, authenticated;
revoke all on function public.reorder_price_sync_providers(uuid[]) from public, anon, authenticated;
grant execute on function public.get_price_sync_chain(), public.remove_price_sync_provider(uuid),
  public.reorder_price_sync_providers(uuid[]), public.save_price_sync_provider(uuid, text, text, text, boolean)
  to authenticated;
grant execute on function public.price_sync_chain() to service_role;
