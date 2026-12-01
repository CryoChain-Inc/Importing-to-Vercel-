-- Allow Groq and OpenRouter as price-sync providers (both OpenAI-compatible chat completions).
alter table public.price_sync_settings drop constraint price_sync_settings_provider_check;
alter table public.price_sync_settings add constraint price_sync_settings_provider_check
  check (provider in ('gemini', 'openai', 'anthropic', 'groq', 'openrouter'));
