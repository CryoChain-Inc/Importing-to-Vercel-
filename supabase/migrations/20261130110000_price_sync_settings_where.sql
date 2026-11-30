-- The project rejects an UPDATE without WHERE (safeupdate), so saving price sync settings failed.
create or replace function public.set_price_sync_settings(p_provider text, p_model text, p_key text)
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
     set provider = p_provider, model = btrim(p_model), key_secret_id = v_id
   where singleton;
end;
$$;
