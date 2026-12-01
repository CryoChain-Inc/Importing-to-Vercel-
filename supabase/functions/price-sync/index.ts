// Weekly Ghana market-price refresh for every active product.
//   Cron (pg_cron + pg_net) sends x-cron-secret = PRICE_SYNC_SECRET; ops can also run it from the Prices screen.
// Gemini searches the web (Google Search grounding) and returns a retail price per product unit with the sources it used.
// A price is only written when it has 2+ sources and moves by no more than MAX_MOVE; everything else is logged and left alone.
import { admin, asCaller, cors, json } from '../_shared/paystack.ts';

const db = admin();
const BATCH = 12;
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

type Cfg = { provider: string; model: string; api_key: string };

const DEFAULT_MODEL: Record<string, string> = {
  gemini: 'gemini-3.8-flash',
  openai: 'gpt-4.1-mini',
  anthropic: 'claude-sonnet-5-5',
  groq: 'groq/compound',
  openrouter: 'openai/gpt-4.1-mini',
};

/** Provider, model and key from ops Settings; falls back to the GEMINI_API_KEY secret. The key is never returned or logged. */
async function config(): Promise<Cfg | null> {
  const { data } = await db.rpc('price_sync_config').single();
  const c = data as { provider: string; model: string; api_key: string | null } | null;
  if (c?.api_key) return { provider: c.provider, model: c.model, api_key: c.api_key };
  const env = Deno.env.get('GEMINI_API_KEY');
  return env
    ? { provider: 'gemini', model: Deno.env.get('GEMINI_MODEL') ?? DEFAULT_MODEL.gemini, api_key: env }
    : null;
}

/** One web-search-grounded completion; returns the model's text. */
async function complete(cfg: Cfg, prompt: string): Promise<string> {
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
    return (b.output ?? [])
      .flatMap((o: any) => o.content ?? [])
      .map((c: any) => c.text ?? '')
      .join('');
  }
  if (cfg.provider === 'groq' || cfg.provider === 'openrouter') {
    // Both speak OpenAI chat completions. Groq's compound models search the web by themselves;
    // OpenRouter needs its web plugin.
    const groq = cfg.provider === 'groq';
    const b = await post(
      groq ? 'https://api.groq.com/openai/v1/chat/completions' : 'https://openrouter.ai/api/v1/chat/completions',
      { Authorization: `Bearer ${cfg.api_key}` },
      {
        model: cfg.model,
        messages: [{ role: 'user', content: prompt }],
        ...(groq ? {} : { plugins: [{ id: 'web' }] }),
      },
    );
    return b.choices?.[0]?.message?.content ?? '';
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
    return (b.content ?? []).map((c: any) => (c.type === 'text' ? c.text : '')).join('');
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
  return (b.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? '').join('');
}

async function ask(cfg: Cfg, items: Item[]): Promise<Quote[]> {
  const list = items
    .map(
      (i) =>
        `- id ${i.id}: ${i.name} (${i.category}), price per ${i.unit}` +
        (i.price ? `, our current price GH₵${i.price}` : ''),
    )
    .join('\n');
  const prompt = `Find the current typical retail market price in Ghana (Accra and Kumasi markets, in GH₵) for each product below, for the exact unit given.
Search the web and prefer recent (last 2 months) figures from: ${SOURCES}. Use several sources and take the typical (median) value.
Our current price is only a sanity check for the unit; do not copy it unless the sources agree.
If you cannot find a trustworthy price for a product, return null for it.

${list}

Reply with ONLY a JSON array, no prose, no code fence:
[{"id":"<id>","price":<number GH₵ per unit or null>,"sources":["<site or page you used>", ...]}]`;
  const match = (await complete(cfg, prompt)).match(/\[[\s\S]*\]/);
  if (!match) throw new Error('The model returned no price list.');
  return JSON.parse(match[0]);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const trigger = await authorised(req);
  if (!trigger) return json({ error: 'Ops only.' }, 403);
  const cfg = await config();
  if (!cfg) return json({ error: 'No AI key set. Add one in Settings → Price sync.' }, 503);

  const { data: products, error } = await db
    .from('products')
    .select('id, name, unit, categories(name), product_prices(price)')
    .eq('active', true);
  if (error) return json({ error: error.message }, 500);
  const items: Item[] = (products ?? []).map((p: any) => ({
    id: p.id,
    name: p.name,
    unit: p.unit,
    category: p.categories?.name ?? '',
    price: p.product_prices?.price == null ? null : Number(p.product_prices.price),
  }));

  const counts = { applied: 0, unchanged: 0, skipped: 0 };
  const log: Record<string, unknown>[] = [];
  for (let i = 0; i < items.length; i += BATCH) {
    const batch = items.slice(i, i + BATCH);
    let quotes: Quote[] = [];
    let failure: string | null = null;
    try {
      quotes = await ask(cfg, batch);
    } catch (e) {
      failure = e instanceof Error ? e.message : 'Lookup failed.';
    }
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
          else outcome = 'applied';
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
  }
  if (log.length) await db.from('price_sync_log').insert(log);
  // Why items were skipped, most common first, so the Prices screen can show it instead of a bare count.
  const why: Record<string, number> = {};
  for (const l of log) if (l.note) why[String(l.note)] = (why[String(l.note)] ?? 0) + 1;
  const reasons = Object.entries(why)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([note, n]) => `${note} (${n})`);
  return json({ ...counts, total: items.length, reasons });
});
