#!/usr/bin/env node
// Checks that an AI provider key + model works, the same way the price-sync Edge Function calls it.
//   node scripts/check-ai.mjs <gemini|openai|anthropic|groq|openrouter> [model] [--no-search]
// Key comes from the env (GEMINI_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY / GROQ_API_KEY / OPENROUTER_API_KEY) or AI_API_KEY. Never pass it as an argument.
// Runs a plain call first, then a web-search call (what price sync needs). --no-search skips the second.
// Tip: plain OK but search fails => the key/model works but search grounding isn't enabled on your plan.

const DEFAULT_MODEL = { gemini: 'gemini-2.5-flash', openai: 'gpt-4.1-mini', anthropic: 'claude-sonnet-5-5', groq: 'groq/compound', openrouter: 'openai/gpt-4.1-mini' };
const KEY_ENV = { gemini: 'GEMINI_API_KEY', openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY', groq: 'GROQ_API_KEY', openrouter: 'OPENROUTER_API_KEY' };

const args = process.argv.slice(2);
const noSearch = args.includes('--no-search');
const [provider, modelArg] = args.filter((a) => !a.startsWith('--'));
if (!DEFAULT_MODEL[provider]) {
  console.error('Usage: node scripts/check-ai.mjs <gemini|openai|anthropic|groq|openrouter> [model] [--no-search]');
  process.exit(2);
}
const model = modelArg ?? DEFAULT_MODEL[provider];
const key = process.env.AI_API_KEY ?? process.env[KEY_ENV[provider]];
if (!key) {
  console.error(`No key. Set ${KEY_ENV[provider]} (or AI_API_KEY).`);
  process.exit(2);
}

const PROMPT = 'Reply with the single word: pong';
const SEARCH_PROMPT = 'Search the web: what is the typical retail price of 1 kg of tomatoes in Accra, Ghana in GH₵? One line.';

const chat = (url, prompt, web) => ({
  url,
  headers: { Authorization: `Bearer ${key}` },
  body: { model, messages: [{ role: 'user', content: prompt }], ...(web && { plugins: [{ id: 'web' }] }) },
  text: (b) => b.choices?.[0]?.message?.content ?? '',
});

const calls = {
  gemini: (prompt, search) => ({
    url: `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    headers: { 'x-goog-api-key': key },
    body: { contents: [{ parts: [{ text: prompt }] }], ...(search && { tools: [{ google_search: {} }] }) },
    text: (b) => (b.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join(''),
  }),
  openai: (prompt, search) => ({
    url: 'https://api.openai.com/v1/responses',
    headers: { Authorization: `Bearer ${key}` },
    body: { model, input: prompt, ...(search && { tools: [{ type: 'web_search' }] }) },
    text: (b) => (b.output ?? []).flatMap((o) => o.content ?? []).map((c) => c.text ?? '').join(''),
  }),
  // Groq compound models search on their own; OpenRouter needs the web plugin.
  groq: (prompt) => chat('https://api.groq.com/openai/v1/chat/completions', prompt, false),
  openrouter: (prompt, search) => chat('https://openrouter.ai/api/v1/chat/completions', prompt, search),
  anthropic: (prompt, search) => ({
    url: 'https://api.anthropic.com/v1/messages',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: {
      model,
      max_tokens: 512,
      messages: [{ role: 'user', content: prompt }],
      ...(search && { tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 2 }] }),
    },
    text: (b) => (b.content ?? []).map((c) => (c.type === 'text' ? c.text : '')).join(''),
  }),
};

async function attempt(label, prompt, search) {
  const c = calls[provider](prompt, search);
  const t0 = Date.now();
  try {
    const res = await fetch(c.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...c.headers },
      body: JSON.stringify(c.body),
    });
    const raw = await res.text();
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    if (!res.ok) {
      let msg = raw;
      try { msg = JSON.parse(raw)?.error?.message ?? raw; } catch { /* not JSON */ }
      console.log(`✗ ${label}: HTTP ${res.status} (${secs}s)\n  ${msg.split(key).join('***').replace(/\s+/g, ' ').slice(0, 400)}`);
      return false;
    }
    const out = c.text(JSON.parse(raw)).trim().replace(/\s+/g, ' ');
    console.log(`✓ ${label}: HTTP ${res.status} (${secs}s)\n  ${out.slice(0, 200) || '(empty reply)'}`);
    return true;
  } catch (e) {
    console.log(`✗ ${label}: ${String(e.message).split(key).join('***')}`);
    return false;
  }
}

console.log(`${provider} / ${model}`);
const plain = await attempt('plain call', PROMPT, false);
const search = plain && !noSearch ? await attempt('web-search call', SEARCH_PROMPT, true) : true;
process.exit(plain && search ? 0 : 1);
