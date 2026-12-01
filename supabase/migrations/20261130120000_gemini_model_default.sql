-- gemini-2.5-flash is retired for new users; move the default and any saved row to gemini-3.8-flash.
alter table public.price_sync_settings alter column model set default 'gemini-3.8-flash';
update public.price_sync_settings set model = 'gemini-3.8-flash' where model = 'gemini-2.5-flash';
