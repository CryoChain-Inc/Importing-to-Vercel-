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

/** One page of farmers' listings, newest first. */
export async function fetchSupplyPage(page: number): Promise<Paged<SupplyRow>> {
  const [from, to] = pageRange(page);
  const { data, error, count } = await supabase
    .from('produce_listings')
    .select(SUPPLY_COLS, { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(from, to);
  fail('Could not load supply.')(error);
  const ids = (data ?? []).map((r: any) => r.id as string);
  const stock = ids.length
    ? await supabase.from('listing_stock').select('listing_id, remaining_kg').in('listing_id', ids)
    : null;
  fail('Could not load supply.')(stock?.error);
  const left = new Map(
    (stock?.data ?? []).map((r) => [r.listing_id as string, Number(r.remaining_kg)]),
  );
  return { rows: (data ?? []).map((r) => toSupply(r, left)), total: count ?? 0 };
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

export type AiProvider = 'gemini' | 'openai' | 'anthropic' | 'groq' | 'openrouter';
export interface PriceSyncSettings {
  provider: AiProvider;
  model: string;
  keySet: boolean;
}

export async function fetchPriceSyncSettings(): Promise<PriceSyncSettings> {
  const { data, error } = await supabase.rpc('get_price_sync_settings').single();
  fail('Could not load price sync settings.')(error);
  const r = data as { provider: AiProvider; model: string; key_set: boolean };
  return { provider: r.provider, model: r.model, keySet: r.key_set };
}

/** The key is write-only: a blank one keeps the stored key, and it is never sent back to the app. */
export async function savePriceSyncSettings(
  provider: AiProvider,
  model: string,
  key: string,
): Promise<void> {
  fail('Could not save price sync settings.')(
    (
      await supabase.rpc('set_price_sync_settings', {
        p_provider: provider,
        p_model: model,
        p_key: key,
      })
    ).error,
  );
}

export interface PriceSyncResult {
  applied: number;
  unchanged: number;
  skipped: number;
  total: number;
  reasons: string[];
}

/** Runs the weekly market-price refresh now. Slow (it searches the web), so callers show a busy state. */
export async function syncPrices(): Promise<PriceSyncResult> {
  const { data, error } = await supabase.functions.invoke('price-sync', { body: {} });
  if (!error) return data as PriceSyncResult;
  const res = (error as { context?: Response }).context;
  const msg = res ? (await res.json().catch(() => null))?.error : null;
  throw new Error(msg ?? 'Could not update the prices.');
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
      support_phone: c.supportPhone.trim() ? normalizePhone(c.supportPhone) : null,
      support_email: txt(c.supportEmail),
      updated_at: new Date().toISOString(),
    })
    .eq('id', true);
  fail('Could not save settings (min temp must be below max; markup 0-100, discount 0-90).')(error);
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
