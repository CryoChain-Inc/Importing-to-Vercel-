-- Allow Perplexity (Sonar models search the web natively) as a price-sync provider.
alter table public.price_sync_providers drop constraint price_sync_providers_provider_check;
alter table public.price_sync_providers add constraint price_sync_providers_provider_check
  check (provider in ('gemini', 'openai', 'anthropic', 'groq', 'openrouter', 'perplexity'));
