import { normalizePhone } from '../utils/format';
import { likeTerm, pageRange, type Paged } from './paging';
import { removeStoredImage, replaceImage, type PickedImage } from './catalogueImage';
import { supabase } from './supabase';
import { produceImageUrl } from './farmer.service';

export interface FarmerRow {
  id: string;
  name: string;
  phone: string;
  locality: string;
  address: string;
  walletReady: boolean;
  walletVerified: boolean;
  joinedAt: string;
}

export interface SupplyRow {
  id: string;
  product: string;
  weightKg: number;
  /** Still unsold after buyers' payments and declined offers. */
  remainingKg: number;
  farmer: string;
  farmerId: string;
  locality: string;
  point: string;
  pointId: string | null;
  /** Storage paths of the farmer's photos in the produce bucket. */
  imagePaths: string[];
  /** Unit the farmer listed in; weightKg and remainingKg are quantities in this unit. */
  unit: string;
  createdAt: string;
}

export interface Category {
  id: string;
  name: string;
  imagePath: string | null;
  active: boolean;
}

export interface Product {
  id: string;
  name: string;
  categoryId: string;
  category: string;
  imagePath: string | null;
  /** Extra gallery photos shown on the buyer's product page, after the cover. */
  imagePaths: string[];
  description: string;
  /** Comma-separated local or alternative names, matched by search. */
  aliases: string;
  /** The one unit this product is listed, ordered, collected and paid in. */
  unit: string;
  /** Estimated kilos in one unit, for truck capacity only. Null uses the unit's default. */
  unitWeightKg: number | null;
  /** Base price per unit; buyer and farmer prices are derived from it. Null until ops set one (not for sale until then). */
  price: number | null;
  prevPrice: number | null;
  active: boolean;
}

export interface OpsConfig {
  minTemp: string;
  maxTemp: string;
  /** Percent added to a unit's base price for buyers. */
  buyerMarkupPct: string;
  /** Percent taken off a unit's base price for farmers. */
  farmerDiscountPct: string;
  /** Percent of the order total a buyer pays to cancel a paid order before the driver reaches the farm. */
  cancelFeePct: string;
  supportPhone: string;
  supportEmail: string;
  updatedAt: string;
}

const one = (v: any) => (Array.isArray(v) ? v[0] : v) ?? null;

const fail = (msg: string) => (error: unknown) => {
  if (error) throw new Error(msg);
};

const FARMER_COLS =
  'id, address, locality, momo_number, wallet_verified_at, created_at, profiles!inner(display_name, phone)';

const toFarmer = (r: any): FarmerRow => ({
  id: r.id,
  name: r.profiles?.display_name ?? 'Unnamed farmer',
  phone: r.profiles?.phone ?? '',
  locality: r.locality ?? '',
  address: r.address ?? '',
  walletReady: Boolean(r.momo_number),
  walletVerified: Boolean(r.wallet_verified_at),
  joinedAt: r.created_at,
});

export async function fetchFarmers(): Promise<FarmerRow[]> {
  const { data, error } = await supabase
    .from('farmers')
    .select(FARMER_COLS)
    .order('created_at', { ascending: false });
  fail('Could not load farmers.')(error);
  return (data ?? []).map(toFarmer);
}

export interface FarmerListing {
  id: string;
  product: string;
  unit: string;
  weightKg: number;
}

/** One page of farmers (newest first, optionally matching a search) with everything each has listed. */
export async function fetchFarmersPage(
  page: number,
  q: string,
): Promise<Paged<FarmerRow & { listings: FarmerListing[] }>> {
  const [from, to] = pageRange(page);
  let query = supabase
    .from('farmers')
    .select(FARMER_COLS, { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(from, to);
  if (q.trim()) {
    const p = likeTerm(q);
    query = query.or(
      `locality.ilike.${p},profiles.display_name.ilike.${p},profiles.phone.ilike.${p}`,
    );
  }
  const { data, error, count } = await query;
  fail('Could not load farmers.')(error);
  const farmers = (data ?? []).map(toFarmer);
  const ids = farmers.map((f) => f.id);
  const listed = ids.length
    ? await supabase
        .from('produce_listings')
        .select('id, product, unit, weight_kg, farmer_id')
        .in('farmer_id', ids)
        .order('created_at', { ascending: false })
    : null;
  fail('Could not load farmers.')(listed?.error);
  return {
    rows: farmers.map((f) => ({
      ...f,
      listings: (listed?.data ?? [])
        .filter((l: any) => l.farmer_id === f.id)
        .map((l: any) => ({
          id: l.id,
          product: l.product,
          unit: l.unit,
          weightKg: Number(l.weight_kg),
        })),
    })),
    total: count ?? 0,
  };
}

const SUPPLY_COLS =
  'id, product, unit, weight_kg, image_paths, created_at, farmer_id, collection_point_id, farmers(locality, profiles(display_name)), collection_points(name)';

const toSupply = (r: any, left: Map<string, number>): SupplyRow => ({
  id: r.id,
  product: r.product,
  weightKg: Number(r.weight_kg),
  remainingKg: left.get(r.id) ?? Number(r.weight_kg),
  farmer: r.farmers?.profiles?.display_name ?? 'Unnamed farmer',
  farmerId: r.farmer_id,
  locality: r.farmers?.locality ?? '',
  point: r.collection_points?.name ?? '—',
  pointId: r.collection_point_id,
  imagePaths: r.image_paths ?? [],
  unit: r.unit,
  createdAt: r.created_at,
});

export async function fetchSupply(): Promise<SupplyRow[]> {
  const [{ data, error }, stock] = await Promise.all([
    supabase.from('produce_listings').select(SUPPLY_COLS).order('created_at', { ascending: false }),
    supabase.from('listing_stock').select('listing_id, remaining_kg'),
  ]);
  fail('Could not load supply.')(error ?? stock.error);
  const left = new Map(
    (stock.data ?? []).map((r) => [r.listing_id as string, Number(r.remaining_kg)]),
  );
  return (data ?? []).map((r) => toSupply(r, left));
}

/** One product (a product in one unit) on the supply page: what farmers listed and what is still unsold. */
export interface SupplyProduct {
  key: string;
  product: string;
  unit: string;
  kg: number;
  left: number;
  listings: number;
  farmers: number;
  latest: string;
  image: string | null;
}

export interface SupplyNewest {
  id: string;
  product: string;
  unit: string;
  weightKg: number;
  farmer: string;
  locality: string;
  createdAt: string;
  image: string | null;
}

export type SupplyHealth = 'plenty' | 'low' | 'out';

/** One page of products for a search, health filter and sort, plus catalogue-wide counts and the newest listings. */
export interface SupplyView extends Paged<SupplyProduct> {
  counts: Record<'all' | SupplyHealth, number>;
  listings: number;
  farmers: number;
  newest: SupplyNewest[];
}

export async function fetchSupplyView(
  page: number,
  q: string,
  show: string,
  sort: string,
): Promise<SupplyView> {
  const [from, to] = pageRange(page);
  const { data, error } = await supabase.rpc('ops_supply_view', {
    p_q: q,
    p_show: show,
    p_sort: sort,
    p_limit: to - from + 1,
    p_offset: from,
  });
  fail('Could not load supply.')(error);
  return data as SupplyView;
}

/** Every farmer's listing of one product in one unit, newest first. */
export async function fetchProductSupply(product: string, unit: string): Promise<SupplyRow[]> {
  const { data, error } = await supabase
    .from('produce_listings')
    .select(SUPPLY_COLS)
    .eq('product', product)
    .eq('unit', unit)
    .order('created_at', { ascending: false });
  fail('Could not load this product.')(error);
  const ids = (data ?? []).map((r: any) => r.id as string);
  const stock = ids.length
    ? await supabase.from('listing_stock').select('listing_id, remaining_kg').in('listing_id', ids)
    : null;
  fail('Could not load this product.')(stock?.error);
  const left = new Map(
    (stock?.data ?? []).map((r) => [r.listing_id as string, Number(r.remaining_kg)]),
  );
  return (data ?? []).map((r) => toSupply(r, left));
}

export async function fetchCategories(): Promise<Category[]> {
  const { data, error } = await supabase
    .from('categories')
    .select('id, name, image_path, active')
    .order('created_at', { ascending: false });
  fail('Could not load categories.')(error);
  return (data ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    imagePath: r.image_path,
    active: r.active,
  }));
}

/** One page of products (newest edit first) with their unit and base price, filtered by name or alias and by category. */
export async function fetchProductsPage(
  page: number,
  q: string,
  categoryId = '',
): Promise<Paged<Product>> {
  const [from, to] = pageRange(page);
  let query = supabase
    .from('products')
    .select(
      'id, name, category_id, image_path, image_paths, description, aliases, unit, unit_weight_kg, active, categories(name), product_prices(price, prev_price)',
      { count: 'exact' },
    );
  if (q.trim()) {
    const p = likeTerm(q);
    query = query.or(`name.ilike.${p},aliases.ilike.${p}`);
  }
  if (categoryId) query = query.eq('category_id', categoryId);
  const { data, error, count } = await query
    .order('updated_at', { ascending: false })
    .order('id')
    .range(from, to);
  fail('Could not load products.')(error);
  return {
    rows: (data ?? []).map((r: any) => ({
      id: r.id,
      name: r.name,
      categoryId: r.category_id,
      category: r.categories?.name ?? '',
      imagePath: r.image_path,
      imagePaths: r.image_paths ?? [],
      description: r.description ?? '',
      aliases: r.aliases ?? '',
      active: r.active,
      unit: r.unit,
      unitWeightKg: r.unit_weight_kg == null ? null : Number(r.unit_weight_kg),
      price: one(r.product_prices)?.price == null ? null : Number(one(r.product_prices).price),
      prevPrice:
        one(r.product_prices)?.prev_price == null ? null : Number(one(r.product_prices).prev_price),
    })),
    total: count ?? 0,
  };
}

/** Insert or update a category/product, then swap its image if a new one was picked. */
async function saveWithImage(
  table: 'categories' | 'products',
  id: string | undefined,
  fields: Record<string, unknown>,
  image: PickedImage | undefined,
  oldPath: string | null | undefined,
  removeImage: boolean | undefined,
  failMsg: string,
): Promise<string> {
  let rowId = id;
  if (rowId) {
    fail(failMsg)((await supabase.from(table).update(fields).eq('id', rowId)).error);
  } else {
    const { data, error } = await supabase.from(table).insert(fields).select('id').single();
    fail(failMsg)(error);
    rowId = data!.id as string;
  }
  if (removeImage && !image && oldPath) {
    fail('Saved, but could not remove the image.')(
      (await supabase.from(table).update({ image_path: null }).eq('id', rowId)).error,
    );
    await removeStoredImage(oldPath);
  }
  if (image) {
    const path = await replaceImage(table, rowId, image, oldPath);
    fail('Saved, but could not attach the image.')(
      (await supabase.from(table).update({ image_path: path }).eq('id', rowId)).error,
    );
  }
  return rowId;
}

export interface CategoryInput {
  id?: string;
  name: string;
  active: boolean;
  image?: PickedImage;
  oldImagePath?: string | null;
  removeImage?: boolean;
}
export interface ProductInput extends CategoryInput {
  categoryId: string;
}

export const saveCategory = (c: CategoryInput) =>
  saveWithImage(
    'categories',
    c.id,
    { name: c.name.trim(), active: c.active },
    c.image,
    c.oldImagePath,
    c.removeImage,
    'Could not save that category (is the name already used?).',
  );

export interface GalleryInput {
  /** Saved gallery paths to keep, in order. */
  keep: string[];
  /** Saved gallery paths the ops user removed; their files are deleted. */
  dropped: string[];
  added: PickedImage[];
}

export async function saveProduct(
  p: ProductInput & {
    description: string;
    aliases: string;
    unit: string;
    /** Kilos in one unit; empty uses the unit's default. */
    unitWeightKg: string;
    gallery: GalleryInput;
  },
) {
  const description = p.description.trim();
  // Tidy the list so search sees clean words: trimmed, no empty entries.
  const aliases = p.aliases
    .split(',')
    .map((a) => a.trim())
    .filter(Boolean)
    .join(', ');
  const id = await saveWithImage(
    'products',
    p.id,
    {
      name: p.name.trim(),
      category_id: p.categoryId,
      active: p.active,
      description: description || null,
      aliases,
      unit: p.unit.trim(),
      unit_weight_kg: p.unitWeightKg.trim() === '' ? null : Number(p.unitWeightKg),
    },
    p.image,
    p.oldImagePath,
    p.removeImage,
    'Could not save that product (is the name already used, or does it already have listings or orders in another unit?).',
  );
  const { keep, dropped, added } = p.gallery;
  if (!dropped.length && !added.length) return;
  // One at a time: each upload path is stamped with Date.now().
  const paths = [...keep];
  for (const img of added) paths.push(await replaceImage('products', id, img));
  fail('Saved, but could not update the photos.')(
    (await supabase.from('products').update({ image_paths: paths }).eq('id', id)).error,
  );
  await Promise.all(dropped.map(removeStoredImage));
}

/** Sets a product's base price per unit. The previous price is kept by a database trigger to show the change. */
export async function savePrice(productId: string, price: number): Promise<void> {
  fail('Could not save the price.')(
    (
      await supabase
        .from('product_prices')
        .upsert({ product_id: productId, price }, { onConflict: 'product_id' })
    ).error,
  );
}

export type AiProvider = 'gemini' | 'openai' | 'anthropic' | 'groq' | 'openrouter' | 'perplexity';
/** One link in the price-sync chain. The first enabled one runs; the rest take over in order if it fails. */
export interface PriceSyncProvider {
  id: string;
  provider: AiProvider;
  model: string;
  enabled: boolean;
  /** Last 4 characters of the key, to tell keys apart. The full key is never sent to the app. */
  keyHint: string;
  lastOkAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
}

export async function fetchPriceSyncChain(): Promise<PriceSyncProvider[]> {
  const { data, error } = await supabase.rpc('get_price_sync_chain');
  fail('Could not load price sync providers.')(error);
  return ((data ?? []) as Record<string, any>[]).map((r) => ({
    id: r.id,
    provider: r.provider,
    model: r.model,
    enabled: r.enabled,
    keyHint: r.key_hint ?? '',
    lastOkAt: r.last_ok_at,
    lastError: r.last_error,
    lastErrorAt: r.last_error_at,
  }));
}

/** No id adds a provider to the end of the chain (key required). A blank key keeps the stored one. */
export async function savePriceSyncProvider(p: {
  id?: string;
  provider: AiProvider;
  model: string;
  key: string;
  enabled: boolean;
}): Promise<void> {
  const { error } = await supabase.rpc('save_price_sync_provider', {
    p_id: p.id ?? null,
    p_provider: p.provider,
    p_model: p.model,
    p_key: p.key,
    p_enabled: p.enabled,
  });
  if (error)
    throw new Error(
      error.message.includes('key is required') ? error.message : 'Could not save the provider.',
    );
}

export async function removePriceSyncProvider(id: string): Promise<void> {
  fail('Could not remove the provider.')(
    (await supabase.rpc('remove_price_sync_provider', { p_id: id })).error,
  );
}

/** ids is the whole chain in its new order. */
export async function reorderPriceSyncProviders(ids: string[]): Promise<void> {
  fail('Could not reorder the providers.')(
    (await supabase.rpc('reorder_price_sync_providers', { p_ids: ids })).error,
  );
}

export interface PriceChange {
  name: string;
  old: number | null;
  new: number;
}

/** Where a price-sync run stands. `error` is set when the run stopped early; what was done before it is kept. */
export interface PriceSyncProgress {
  checked: number;
  total: number;
  applied: number;
  unchanged: number;
  skipped: number;
  /** The provider that answered the latest batch, or null if every provider failed on it. */
  provider: AiProvider | null;
  model: string | null;
  changes: PriceChange[];
  reasons: string[];
  error: string | null;
  finished: boolean;
}

/** Calls the price-sync function once and returns its JSON body, or throws with the server's reason. */
async function callPriceSync(body: Record<string, unknown>): Promise<any> {
  const { data, error } = await supabase.functions.invoke('price-sync', { body });
  if (!error) return data;
  const res = (error as { context?: Response }).context;
  const j = res ? await res.json().catch(() => null) : null;
  if (j?.code === 'WORKER_RESOURCE_LIMIT')
    throw new Error(
      'The server ran out of compute on this step. Try again, or switch to a faster model.',
    );
  throw new Error(j?.error ?? j?.message ?? 'Could not update the prices.');
}

/**
 * Runs the market-price refresh now, a few products per call so no single request runs long.
 * onProgress fires after every step; the final state is returned and never throws.
 */
export async function syncPrices(
  onProgress: (p: PriceSyncProgress) => void,
): Promise<PriceSyncProgress> {
  const p: PriceSyncProgress = {
    checked: 0,
    total: 0,
    applied: 0,
    unchanged: 0,
    skipped: 0,
    provider: null,
    model: null,
    changes: [],
    reasons: [],
    error: null,
    finished: false,
  };
  const why = new Map<string, number>();
  let offset = 0;
  try {
    for (;;) {
      const r = await callPriceSync({ offset });
      p.total = r.total;
      p.checked = r.next;
      p.applied += r.applied;
      p.unchanged += r.unchanged;
      p.skipped += r.skipped;
      p.provider = r.provider;
      p.model = r.model;
      p.changes = [...p.changes, ...r.changes];
      for (const line of r.reasons as string[]) {
        const m = line.match(/^(.*) \((\d+)\)$/);
        const k = m ? m[1] : line;
        why.set(k, (why.get(k) ?? 0) + (m ? Number(m[2]) : 1));
      }
      p.reasons = [...why]
        .sort((x, y) => y[1] - x[1])
        .slice(0, 3)
        .map(([k, n]) => `${k} (${n})`);
      if (r.done || r.next <= offset) break;
      offset = r.next;
      onProgress({ ...p });
    }
  } catch (e) {
    p.error = e instanceof Error ? e.message : 'Could not update the prices.';
  }
  p.finished = true;
  onProgress({ ...p });
  return p;
}

/** One past price-sync run (a cron run or a manual one), rebuilt from the per-product log. */
export interface PriceSyncHistoryRun {
  at: string;
  trigger: 'cron' | 'manual';
  applied: number;
  unchanged: number;
  skipped: number;
  changes: PriceChange[];
  /** Sites the AI said it used for the prices it applied, most cited first. */
  sources: string[];
}

/** The latest runs, newest first. A run is a stretch of log rows from one trigger with no gap over 10 minutes. */
export async function fetchPriceSyncRuns(limit = 2): Promise<PriceSyncHistoryRun[]> {
  const { data, error } = await supabase
    .from('price_sync_log')
    .select('run_at, trigger, outcome, old_price, new_price, sources, products(name)')
    .order('run_at', { ascending: false })
    .limit(1500);
  fail('Could not load the price update history.')(error);
  const runs: PriceSyncHistoryRun[] = [];
  const tallies = new Map<PriceSyncHistoryRun, Map<string, number>>();
  let tally = new Map<string, number>();
  let last = 0;
  for (const r of (data ?? []) as any[]) {
    const t = Date.parse(r.run_at);
    let run = runs[runs.length - 1];
    if (!run || run.trigger !== r.trigger || last - t > 10 * 60_000) {
      if (runs.length === limit) break;
      run = {
        at: r.run_at,
        trigger: r.trigger,
        applied: 0,
        unchanged: 0,
        skipped: 0,
        changes: [],
        sources: [],
      };
      runs.push(run);
      tally = new Map();
      tallies.set(run, tally);
    }
    last = t;
    run.at = r.run_at; // rows come newest first, so this ends on the run's start
    run[r.outcome as 'applied' | 'unchanged' | 'skipped']++;
    if (r.outcome === 'applied') {
      for (const src of r.sources ?? []) {
        const h = String(src)
          .replace(/^https?:\/\//, '')
          .replace(/^www\./, '')
          .split('/')[0]
          .toLowerCase(); // older rows hold full URLs
        tally.set(h, (tally.get(h) ?? 0) + 1);
      }
      run.changes.push({
        name: r.products?.name ?? 'Product',
        old: r.old_price == null ? null : Number(r.old_price),
        new: Number(r.new_price),
      });
    }
  }
  for (const [run, t] of tallies)
    run.sources = [...t]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([k]) => k);
  return runs;
}

/** Sends one small web-search question through a single provider and records whether it worked. */
export async function testPriceSyncProvider(
  id: string,
): Promise<{ ok: boolean; ms: number; error?: string }> {
  try {
    return await callPriceSync({ test: id });
  } catch (e) {
    return { ok: false, ms: 0, error: e instanceof Error ? e.message : 'Test failed.' };
  }
}

/** Show or hide a category or product in the public catalogue. */
export async function setVisibility(
  table: 'categories' | 'products',
  id: string,
  active: boolean,
): Promise<void> {
  fail('Could not change visibility.')(
    (await supabase.from(table).update({ active }).eq('id', id)).error,
  );
}

export async function fetchConfig(): Promise<OpsConfig> {
  const { data, error } = await supabase.from('ops_config').select('*').single();
  fail('Could not load settings.')(error);
  const s = (v: unknown) => (v == null ? '' : String(v));
  return {
    minTemp: s(data!.min_temp_c),
    maxTemp: s(data!.max_temp_c),
    buyerMarkupPct: s(data!.buyer_markup_pct),
    farmerDiscountPct: s(data!.farmer_discount_pct),
    cancelFeePct: s(data!.cancel_fee_pct),
    supportPhone: s(data!.support_phone),
    supportEmail: s(data!.support_email),
    updatedAt: s(data!.updated_at),
  };
}

export async function saveConfig(c: OpsConfig): Promise<void> {
  const num = (v: string) => (v.trim() === '' ? null : Number(v));
  const txt = (v: string) => v.trim() || null;
  const { error } = await supabase
    .from('ops_config')
    .update({
      min_temp_c: num(c.minTemp),
      max_temp_c: num(c.maxTemp),
      buyer_markup_pct: num(c.buyerMarkupPct),
      farmer_discount_pct: num(c.farmerDiscountPct),
      cancel_fee_pct: num(c.cancelFeePct),
      support_phone: c.supportPhone.trim() ? normalizePhone(c.supportPhone) : null,
      support_email: txt(c.supportEmail),
      updated_at: new Date().toISOString(),
    })
    .eq('id', true);
  fail(
    'Could not save settings (min temp must be below max; markup 0-100, discount 0-90, cancellation charge 0-100).',
  )(error);
}

export type StaffRole = 'driver' | 'ops';

export interface TeamMember {
  id: string;
  name: string;
  role: StaffRole;
  phone: string;
  email: string;
  detail: string;
  licence: string;
  photoUrl: string | null;
  /** From the fleet truck assigned to this driver. */
  truck: string;
  plate: string;
  capacityKg: number | null;
  joinedAt: string;
}

export async function fetchTeam(): Promise<TeamMember[]> {
  const [people, trucks] = await Promise.all([
    supabase
      .from('profiles')
      .select(
        'id, role, display_name, phone, email, created_at, drivers(licence_number, photo_path)',
      )
      .in('role', ['driver', 'ops'])
      .order('created_at', { ascending: false }),
    supabase
      .from('trucks')
      .select('driver_id, name, plate, capacity_kg')
      .not('driver_id', 'is', null),
  ]);
  fail('Could not load the team.')(people.error);
  const truckOf = new Map((trucks.data ?? []).map((t: any) => [t.driver_id, t]));
  return (people.data ?? []).map((r: any) => {
    const t: any = truckOf.get(r.id);
    return {
      id: r.id,
      name: r.display_name ?? 'Unnamed',
      role: r.role,
      phone: r.phone ?? '',
      email: r.email ?? '',
      detail: [t?.name, t?.plate].filter(Boolean).join(' · '),
      licence: r.drivers?.licence_number ?? '',
      photoUrl: r.drivers?.photo_path ? produceImageUrl(r.drivers.photo_path, 160) : null,
      truck: t?.name ?? '',
      plate: t?.plate ?? '',
      capacityKg: t?.capacity_kg == null ? null : Number(t.capacity_kg),
      joinedAt: r.created_at,
    };
  });
}

export async function updateStaff(id: string, v: { name: string; licence: string }): Promise<void> {
  const { error } = await supabase.rpc('ops_update_staff', {
    p_id: id,
    p_name: v.name,
    p_licence: v.licence,
  });
  fail('Could not save changes. Check the name and licence number.')(error);
}

/** The edge function creates the auth user + profile with the service role and re-checks that the caller is ops. */
export async function inviteStaff(i: {
  name: string;
  phone: string;
  email: string;
  role: StaffRole;
}): Promise<void> {
  const { error } = await supabase.functions.invoke('invite-staff', { body: i });
  if (!error) return;
  const res = (error as { context?: Response }).context;
  const msg = res ? (await res.json().catch(() => null))?.error : null;
  throw new Error(msg ?? 'Could not send the invite.');
}

export interface BuyerRow {
  id: string;
  name: string;
  location: string;
  phone: string;
  email: string;
  joinedAt: string;
}

const BUYER_COLS =
  'id, organization_name, delivery_location, created_at, profiles!inner(phone, email)';

const toBuyer = (r: any): BuyerRow => ({
  id: r.id,
  name: r.organization_name ?? 'Unnamed buyer',
  location: r.delivery_location ?? '',
  phone: r.profiles?.phone ?? '',
  email: r.profiles?.email ?? '',
  joinedAt: r.created_at,
});

export async function fetchBuyers(): Promise<BuyerRow[]> {
  const { data, error } = await supabase
    .from('buyers')
    .select(BUYER_COLS)
    .order('created_at', { ascending: false });
  fail('Could not load buyers.')(error);
  return (data ?? []).map(toBuyer);
}

/** One page of buyers (newest first, optionally matching a search). */
export async function fetchBuyersPage(page: number, q: string): Promise<Paged<BuyerRow>> {
  const [from, to] = pageRange(page);
  let query = supabase
    .from('buyers')
    .select(BUYER_COLS, { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(from, to);
  if (q.trim()) {
    const p = likeTerm(q);
    query = query.or(
      `organization_name.ilike.${p},delivery_location.ilike.${p},profiles.phone.ilike.${p}`,
    );
  }
  const { data, error, count } = await query;
  fail('Could not load buyers.')(error);
  return { rows: (data ?? []).map(toBuyer), total: count ?? 0 };
}
