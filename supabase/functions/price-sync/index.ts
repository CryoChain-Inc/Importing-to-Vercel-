// Weekly Ghana market-price refresh for every active product.
//   Cron (pg_cron + pg_net) sends x-cron-secret = PRICE_SYNC_SECRET; ops can also run it from the Prices screen.
// An AI provider with web search returns a retail price per product unit with the sources it used.
// Providers come from an ordered chain in Settings; if one fails the next takes over (see ask()).
// A price is only written when it has 2+ sources and moves by no more than MAX_MOVE; everything else is logged and left alone.
import { admin, asCaller, cors, json } from '../_shared/paystack.ts';

const db = admin();
const BATCH = 8;
const MAX_MOVE = 0.4;
const MIN_SOURCES = 2;
// Preferred sources, from the project's research sheets. Search can't be restricted to them, so they steer the prompt.
const SOURCES = [
  'accrastreetjournal.com',
  'citinewsroom.com (Channel One TV Market Price Barometer)',
  'selinawamucii.com',
  'jiji.com.gh',
  'ghfruit.com',
  'ghbasket.com',
  'gna.org.gh',
  'ghanaiantimes.com.gh',
  'ghanaweb.com',
  'FAOSTAT and Ministry of Food and Agriculture (SRID) price data',
].join(', ');

type Item = { id: string; name: string; category: string; unit: string; price: number | null };
type Quote = { id: string; price: number | null; sources?: string[] };

async function authorised(req: Request) {
  const secret = Deno.env.get('PRICE_SYNC_SECRET');
  if (secret && req.headers.get('x-cron-secret') === secret) return 'cron' as const;
  const { data: who } = await asCaller(req).auth.getUser();
  if (!who.user) return null;
  const { data: me } = await db.from('profiles').select('role').eq('id', who.user.id).single();
  return me?.role === 'ops' ? ('manual' as const) : null;
}

type Cfg = { id: string | null; provider: string; model: string; api_key: string };

const DEFAULT_MODEL: Record<string, string> = {
  gemini: 'gemini-3.8-flash',
  openai: 'gpt-4.1-mini',
  anthropic: 'claude-sonnet-5-5',
  groq: 'groq/compound',
  openrouter: 'openai/gpt-4.1-mini',
  perplexity: 'sonar',
};

/** Enabled providers from ops Settings, in order, then the GEMINI_API_KEY secret as a last resort. Keys are never returned or logged. */
async function chain(): Promise<Cfg[]> {
  const { data } = await db.rpc('price_sync_chain');
  const list = ((data ?? []) as Cfg[]).filter((c) => c.api_key);
  const env = Deno.env.get('GEMINI_API_KEY');
  if (env)
    list.push({
      id: null,
      provider: 'gemini',
      model: Deno.env.get('GEMINI_MODEL') ?? DEFAULT_MODEL.gemini,
      api_key: env,
    });
  return list;
}


const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return u.trim().toLowerCase().replace(/^www\./, '');
  }
};

/** One web-search-grounded completion: the model's text, and the sites the provider itself reports it searched.
 *  The sources a model writes in its own reply are not trusted (they can be made up); only these are. */
async function complete(cfg: Cfg, prompt: string): Promise<{ text: string; hosts: Set<string> }> {
  const hosts = new Set<string>();
  const cite = (u: unknown) => typeof u === 'string' && u && hosts.add(host(u));
  const post = async (url: string, headers: Record<string, string>, body: unknown) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = (await res.text()).split(cfg.api_key).join('***');
      // Google/OpenAI/Anthropic all put the human-readable reason in error.message; fall back to raw text.
      let msg = text;
      try {
        msg = JSON.parse(text)?.error?.message ?? text;
      } catch { /* not JSON */ }
      throw new Error(`${cfg.provider} ${cfg.model} ${res.status}: ${msg.replace(/\s+/g, ' ').slice(0, 300)}`);
    }
    return await res.json();
  };
  if (cfg.provider === 'openai') {
    const b = await post(
      'https://api.openai.com/v1/responses',
      { Authorization: `Bearer ${cfg.api_key}` },
      { model: cfg.model, input: prompt, tools: [{ type: 'web_search' }] },
    );
    const parts = (b.output ?? []).flatMap((o: any) => o.content ?? []);
    for (const c of parts) for (const a of c.annotations ?? []) if (a.type === 'url_citation') cite(a.url);
    return { text: parts.map((c: any) => c.text ?? '').join(''), hosts };
  }
  if (cfg.provider === 'perplexity') {
    // Sonar models search on every request and return the pages they used.
    const b = await post(
      'https://api.perplexity.ai/chat/completions',
      { Authorization: `Bearer ${cfg.api_key}` },
      { model: cfg.model, messages: [{ role: 'user', content: prompt }], temperature: 0.1 },
    );
    for (const u of b.citations ?? []) cite(u);
    for (const r of b.search_results ?? []) cite(r.url);
    return { text: b.choices?.[0]?.message?.content ?? '', hosts };
  }
  if (cfg.provider === 'groq' || cfg.provider === 'openrouter') {
    // Both speak OpenAI chat completions. Groq's compound models search the web by themselves;
    // OpenRouter needs its web plugin.
    const groq = cfg.provider === 'groq';
    // Groq: compound models search by themselves; gpt-oss needs the browser_search tool (without it the model
    // tries to call it anyway and Groq answers 400). Other Groq models cannot search at all.
    if (groq && !/^groq\/compound|^openai\/gpt-oss/.test(cfg.model))
      throw new Error(`groq ${cfg.model}: this model cannot search the web. Use groq/compound or openai/gpt-oss-120b.`);
    const tools = groq && cfg.model.startsWith('openai/') ? { tools: [{ type: 'browser_search' }] } : {};
    const b = await post(
      groq ? 'https://api.groq.com/openai/v1/chat/completions' : 'https://openrouter.ai/api/v1/chat/completions',
      { Authorization: `Bearer ${cfg.api_key}` },
      {
        model: cfg.model,
        messages: [{ role: 'user', content: prompt }],
        ...(groq ? tools : { plugins: [{ id: 'web' }] }),
      },
    );
    const m = b.choices?.[0]?.message;
    for (const a of m?.annotations ?? []) cite(a.url_citation?.url); // OpenRouter web plugin
    for (const t of m?.executed_tools ?? []) for (const r of t.search_results?.results ?? []) cite(r.url); // Groq compound
    return { text: m?.content ?? '', hosts };
  }
  if (cfg.provider === 'anthropic') {
    const b = await post(
      'https://api.anthropic.com/v1/messages',
      { 'x-api-key': cfg.api_key, 'anthropic-version': '2023-06-01' },
      {
        model: cfg.model,
        max_tokens: 4096,
        messages: [{ role: 'user', content: prompt }],
        tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }],
      },
    );
    for (const c of b.content ?? [])
      if (c.type === 'web_search_tool_result' && Array.isArray(c.content)) for (const r of c.content) cite(r.url);
    return { text: (b.content ?? []).map((c: any) => (c.type === 'text' ? c.text : '')).join(''), hosts };
  }
  const b = await post(
    `https://generativelanguage.googleapis.com/v1beta/models/${cfg.model}:generateContent`,
    { 'x-goog-api-key': cfg.api_key },
    {
      contents: [{ parts: [{ text: prompt }] }],
      tools: [{ google_search: {} }],
      generationConfig: { temperature: 0.1 },
    },
  );
  const cand = b.candidates?.[0];
  // Gemini's uri is a redirect; its title is the site's domain.
  for (const g of cand?.groundingMetadata?.groundingChunks ?? []) cite(g.web?.title || g.web?.uri);
  return { text: (cand?.content?.parts ?? []).map((p: any) => p.text ?? '').join(''), hosts };
}

/** Asks the first working provider; on any failure (HTTP error, quota, bad reply) the next one takes over.
 *  Each outcome is saved straight away so Settings shows it even if the run is cut off later. */
async function ask(cfgs: Cfg[], items: Item[]): Promise<{ quotes: Quote[]; cfg: Cfg }> {
  const errors: string[] = [];
  for (const cfg of cfgs) {
    for (let attempt = 0; ; attempt++) {
      try {
        const quotes = await askOne(cfg, items);
        await record(cfg, null);
        return { quotes, cfg };
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Lookup failed.';
        // Per-minute rate limit (e.g. Groq free tier, which the cron's back-to-back batches hit): wait it out once
        // before giving up on this provider. Providers say "try again in 21.66s".
        const wait = / 429: /.test(msg) ? Number(msg.match(/try again in ([\d.]+)s/)?.[1]) : NaN;
        if (attempt === 0 && wait > 0 && wait <= 30) {
          await new Promise((r) => setTimeout(r, (wait + 1) * 1000));
          continue;
        }
        await record(cfg, msg);
        errors.push(msg);
        break;
      }
    }
  }
  throw new Error(errors.join(' → ').slice(0, 600));
}

/** Remembers what a provider last did. The env-secret fallback has no row. */
async function record(cfg: Cfg, error: string | null) {
  if (!cfg.id) return;
  const now = new Date().toISOString();
  await db
    .from('price_sync_providers')
    .update(error ? { last_error: error.slice(0, 300), last_error_at: now } : { last_ok_at: now, last_error: null, last_error_at: null })
    .eq('id', cfg.id);
}

async function askOne(cfg: Cfg, items: Item[]): Promise<Quote[]> {
  const today = new Date().toISOString().slice(0, 10);
  const list = items
    .map(
      (i) =>
        `- id ${i.id}: ${i.name} (${i.category}), price per ${i.unit}` +
        (i.price ? `, our current price GH₵${i.price}` : ''),
    )
    .join('\n');
  const prompt = `Today is ${today}. Find the current typical retail market price in Ghana (Accra and Kumasi markets, in GH₵) for each product below, for the exact unit given.
Search the web and use only figures published in the last 2 months before ${today} (ignore older years), preferably from: ${SOURCES}. Use several sources and take the typical (median) value.
Our current price is only a sanity check for the unit; do not copy it unless the sources agree.
If you cannot find a trustworthy price for a product, return null for it.

${list}

Reply with ONLY a JSON array, no prose, no code fence:
[{"id":"<id>","price":<number GH₵ per unit or null>,"sources":["<site or page you used>", ...]}]`;
  const { text, hosts } = await complete(cfg, prompt);
  // No reported searches means the model answered from memory: refuse, so the next provider gets a turn.
  if (!hosts.size) throw new Error(`${cfg.provider} ${cfg.model}: the web search did not run (no pages reported).`);
  const match = text.match(/\[[\s\S]*\]/);
  if (!match) throw new Error('The model returned no price list.');
  const quotes: Quote[] = JSON.parse(match[0]);
  // Keep only the sites the provider really searched, as bare domains.
  for (const q of quotes) q.sources = [...new Set((q.sources ?? []).map((x) => host(String(x))))].filter((h) => hosts.has(h));
  return quotes;
}

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

// One call = one batch of products, so no single request runs long enough to hit the compute limit.
//   { offset }  prices for products [offset, offset + BATCH); the app calls again with `next` until `done`.
//   { test }    checks one provider (id) with a small search and records the result.
//   {}          the weekly cron: does the first batch, then calls itself for the rest.
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const trigger = await authorised(req);
  if (!trigger) return json({ error: 'Ops only.' }, 403);
  const cfgs = await chain();
  if (!cfgs.length) return json({ error: 'No AI key set. Add one in AI models.' }, 503);
  const body = await req.json().catch(() => ({}));

  if (body?.test) {
    const cfg = cfgs.find((c) => c.id === body.test);
    if (!cfg) return json({ error: 'Turn this provider on to test it.' }, 404);
    const t0 = Date.now();
    try {
      const { text } = await complete(cfg, 'Search the web and answer in one short line: the typical price of 1 kg of tomatoes in Accra, Ghana, in GH₵.');
      if (!text.trim()) throw new Error(`${cfg.provider} ${cfg.model}: empty reply`);
      await record(cfg, null);
      return json({ ok: true, ms: Date.now() - t0 });
    } catch (e) {
      const error = e instanceof Error ? e.message : 'Test failed.';
      await record(cfg, error);
      return json({ ok: false, ms: Date.now() - t0, error });
    }
  }

  const offset = Math.max(0, Math.floor(Number(body?.offset)) || 0);
  const { data: products, error } = await db
    .from('products')
    .select('id, name, unit, categories(name), product_prices(price)')
    .eq('active', true)
    .order('id');
  if (error) return json({ error: error.message }, 500);
  const items: Item[] = (products ?? []).map((p: any) => ({
    id: p.id,
    name: p.name,
    unit: p.unit,
    category: p.categories?.name ?? '',
    price: p.product_prices?.price == null ? null : Number(p.product_prices.price),
  }));
  const batch = items.slice(offset, offset + BATCH);
  const next = offset + batch.length;
  const done = next >= items.length;

  let quotes: Quote[] = [];
  let used: Cfg | null = null;
  let failure: string | null = null;
  try {
    ({ quotes, cfg: used } = await ask(cfgs, batch));
  } catch (e) {
    failure = e instanceof Error ? e.message : 'Lookup failed.';
  }

  const counts = { applied: 0, unchanged: 0, skipped: 0 };
  const log: Record<string, unknown>[] = [];
  const changes: { name: string; old: number | null; new: number }[] = [];
  for (const item of batch) {
    const q = quotes.find((x) => x.id === item.id);
    const price = q?.price == null ? null : Math.round(Number(q.price) * 100) / 100;
    const sources = (q?.sources ?? []).map(String).slice(0, 6);
    let outcome: 'applied' | 'unchanged' | 'skipped' = 'skipped';
    let note: string | null = failure;
    if (!failure) {
      if (!price || !(price > 0 && price <= 100000)) note = 'No trustworthy price found.';
      else if (sources.length < MIN_SOURCES) note = `Only ${sources.length} source found.`;
      else if (item.price && Math.abs(price - item.price) / item.price > MAX_MOVE)
        note = `Moves more than ${MAX_MOVE * 100}% (found GH₵${price}); set it by hand if right.`;
      else if (price === item.price) outcome = 'unchanged';
      else {
        const { error: e } = await db
          .from('product_prices')
          .upsert({ product_id: item.id, price }, { onConflict: 'product_id' });
        if (e) note = e.message;
        else {
          outcome = 'applied';
          changes.push({ name: item.name, old: item.price, new: price });
        }
      }
    }
    counts[outcome]++;
    log.push({
      trigger,
      product_id: item.id,
      old_price: item.price,
      new_price: outcome === 'applied' ? price : null,
      outcome,
      note,
      sources,
    });
  }
  if (log.length) await db.from('price_sync_log').insert(log);

  // The cron has no app to drive it: hand the next batch to a fresh invocation.
  if (trigger === 'cron' && !done) {
    EdgeRuntime.waitUntil(
      fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/price-sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-cron-secret': Deno.env.get('PRICE_SYNC_SECRET')! },
        body: JSON.stringify({ offset: next }),
      }).catch(() => undefined),
    );
  }
  const why: Record<string, number> = {};
  for (const l of log) if (l.note) why[String(l.note)] = (why[String(l.note)] ?? 0) + 1;
  return json({
    ...counts,
    total: items.length,
    next,
    done,
    provider: used?.provider ?? null,
    model: used?.model ?? null,
    failure,
    changes,
    reasons: Object.entries(why).map(([note, n]) => `${note} (${n})`),
  });
});
