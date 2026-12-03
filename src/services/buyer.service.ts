import { Platform } from 'react-native';
import type { AddressValue } from './maps.service';
import { requireUserId, supabase } from './supabase';
import { EXT, readBytes, type PickedImage } from './catalogueImage';
import { openCheckout } from './checkout';
import { paymentReturnReference } from '../utils/paymentReturn';

export type OrderState = 'awaiting_payment' | 'paid' | 'cancelled';

export interface OrderItem {
  name: string;
  unit: string;
  kg: number;
  lineTotal: number;
}

export interface Order {
  id: string;
  code: string;
  amount: number;
  state: OrderState;
  createdAt: string;
  paidAt: string | null;
  /** Service charge kept when the buyer cancelled a paid order; null otherwise. */
  cancelFee: number | null;
  /** A driver has reached a farm for this order, so it can no longer be cancelled. */
  pickupArrived: boolean;
  items: OrderItem[];
  deliveryAddress: string;
  /** Money owed back for produce that could not be supplied. */
  refunds: { amount: number; refunded: boolean }[];
  /** Farm pickups collected so far and the drop-off time; all zero/null until a driver is on the job. */
  progress: { pickupsTotal: number; pickupsDone: number; deliveredAt: string | null };
  /** Status of the latest Paystack attempt, if any; failed/abandoned means the buyer can retry. */
  payment: 'pending' | 'success' | 'failed' | 'abandoned' | 'mismatch' | 'orphaned' | null;
}

export interface TransferDetails {
  bankName: string;
  accountName: string;
  accountNumber: string;
  supportPhone: string;
}

/** phone and email are read-only here: they change only through the verified flow in authService. */
export interface BuyerAddress extends AddressValue {
  id: string;
  label: string;
  isDefault: boolean;
}

export interface BuyerDetails {
  organization: string;
  name: string;
  phone: string;
  email: string;
  /** The default address; empty until the buyer adds one. */
  location: string;
  addresses: BuyerAddress[];
  /** Storage key of the optional profile photo. */
  photoPath: string | null;
}

const fail = (msg: string) => (error: unknown) => {
  if (error) throw new Error(msg);
};

const rpcError = (
  error: { message: string } | null,
  known: Record<string, string>,
  fallback: string,
) => {
  if (!error) return;
  const hit = Object.keys(known).find((k) => error.message.includes(k));
  throw new Error(hit ? known[hit] : fallback);
};

/** One shop row per product and unit that has a buyer price and stock. */
export interface CatalogueItem {
  productId: string;
  name: string;
  /** Comma-separated alternative names, matched by shop search. */
  aliases: string;
  image: string | null;
  /** Extra gallery photos after the cover. */
  images: string[];
  description: string;
  categoryId: string;
  category: string;
  categoryImage: string | null;
  unit: string;
  price: number;
  availableKg: number;
}

export async function fetchCatalogue(search = ''): Promise<CatalogueItem[]> {
  const { data, error } = await supabase.rpc('buyer_catalogue', {
    p_search: search.trim() || null,
  });
  fail('Could not load the shop.')(error);
  return (data ?? []).map((r: any) => ({
    productId: r.product_id,
    name: r.product_name,
    aliases: r.product_aliases ?? '',
    image: r.product_image,
    images: r.product_images ?? [],
    description: r.product_description ?? '',
    categoryId: r.category_id,
    category: r.category_name,
    categoryImage: r.category_image,
    unit: r.unit,
    price: Number(r.price),
    availableKg: Number(r.available_kg),
  }));
}

export interface CartLine {
  productId: string;
  unit: string;
  kg: number;
}

/** The signed-in buyer's saved cart. */
export async function fetchCart(): Promise<CartLine[]> {
  const { data, error } = await supabase.from('cart_lines').select('product_id, unit, kg');
  fail('Could not load your cart.')(error);
  return (data ?? []).map((r) => ({ productId: r.product_id, unit: r.unit, kg: Number(r.kg) }));
}

/** Replaces the saved cart with these lines (an empty list empties it). */
export async function saveCart(lines: CartLine[]): Promise<void> {
  const items = lines.map((l) => ({ product_id: l.productId, unit: l.unit, kg: l.kg }));
  fail('Could not save your cart.')((await supabase.rpc('save_cart', { p_items: items })).error);
}

export interface Shortfall {
  productId: string;
  unit: string;
  requestedKg: number;
  availableKg: number;
}

export type CheckoutResult = { ok: true; orderId: string } | { ok: false; shortfalls: Shortfall[] };

/** Checks every line against live supply and holds the stock for 30 minutes. Nothing is held unless the whole cart fits. */
export async function checkoutCart(lines: CartLine[], addressId: string): Promise<CheckoutResult> {
  const items = lines.map((l) => ({ product_id: l.productId, unit: l.unit, kg: l.kg }));
  const { data, error } = await supabase.rpc('checkout_cart', {
    p_items: items,
    p_address_id: addressId,
  });
  rpcError(
    error,
    {
      'choose a delivery address': 'Choose a delivery address.',
      'pin your delivery address': 'Pin your delivery address on the map first (Account tab).',
      'not for sale': 'An item in your cart is no longer for sale. Remove it and try again.',
    },
    'Could not check out. Please try again.',
  );
  if (!data.ok) {
    return {
      ok: false,
      shortfalls: data.shortfalls.map((r: any) => ({
        productId: r.product_id,
        unit: r.unit,
        requestedKg: Number(r.requested_kg),
        availableKg: Number(r.available_kg),
      })),
    };
  }
  return { ok: true, orderId: data.order_id };
}

export const ORDERS_PAGE = 15;

/** Newest first: `limit` orders after the first `offset`. A full page means there may be more. */
export async function fetchOrders(limit = ORDERS_PAGE, offset = 0): Promise<Order[]> {
  const [{ data, error }, tracking] = await Promise.all([
    supabase
      .from('orders')
      .select(
        'id, code, amount, state, created_at, paid_at, cancel_fee, pickup_arrived_at, delivery_address, order_items(unit, kg, line_total, products(name)), payments(status, created_at), refunds(amount, status)',
      )
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1),
    supabase.rpc('buyer_order_progress'),
  ]);
  fail('Could not load your orders.')(error);
  // Tracking is a nicety: if it cannot load, orders still show with their paid/unpaid state.
  const stops = new Map<string, any>((tracking.data ?? []).map((r: any) => [r.order_id, r]));
  return (data ?? []).map((r: any) => ({
    id: r.id,
    code: r.code,
    amount: Number(r.amount),
    state: r.state,
    createdAt: r.created_at,
    paidAt: r.paid_at,
    cancelFee: r.cancel_fee == null ? null : Number(r.cancel_fee),
    pickupArrived: r.pickup_arrived_at != null,
    progress: {
      pickupsTotal: stops.get(r.id)?.pickups_total ?? 0,
      pickupsDone: stops.get(r.id)?.pickups_done ?? 0,
      deliveredAt: stops.get(r.id)?.delivered_at ?? null,
    },
    items: (r.order_items ?? []).map((i: any) => ({
      name: i.products?.name ?? '',
      unit: i.unit,
      kg: Number(i.kg),
      lineTotal: Number(i.line_total),
    })),
    deliveryAddress: r.delivery_address ?? '',
    refunds: (r.refunds ?? [])
      .filter((x: any) => x.status !== 'rejected')
      .map((x: any) => ({ amount: Number(x.amount), refunded: x.status === 'refunded' })),
    payment:
      [...(r.payments ?? [])].sort((a: any, b: any) => b.created_at.localeCompare(a.created_at))[0]
        ?.status ?? null,
  }));
}

/** Cancels an unpaid order; its held stock goes back on sale. */
export async function cancelOrder(id: string): Promise<void> {
  await requireUserId();
  const { error } = await supabase.rpc('cancel_order', { p_order_id: id });
  rpcError(
    error,
    {
      'not signed in': 'Sign in again to continue.',
      'order cannot be cancelled': 'This order can no longer be cancelled.',
      'Could not find the function':
        'Cancelling orders is not available yet. Apply the latest database update, then try again.',
    },
    'Could not cancel that order.',
  );
}

export interface CancelQuote {
  allowed: boolean;
  feePct: number;
  fee: number;
  refund: number;
}

/** Whether a paid order can still be cancelled (the driver has not reached the first farm), and what it would cost. */
export async function fetchCancelQuote(id: string): Promise<CancelQuote | null> {
  const { data, error } = await supabase.rpc('order_cancel_quote', { p_order: id });
  if (error || !data?.[0]) return null;
  const q = data[0];
  return {
    allowed: q.allowed,
    feePct: Number(q.fee_pct),
    fee: Number(q.fee),
    refund: Number(q.refund),
  };
}

/** Cancels a paid order. The server decides again, so a driver arriving a moment ago still blocks it. */
export async function cancelPaidOrder(id: string): Promise<void> {
  await requireUserId();
  const { error } = await supabase.rpc('cancel_paid_order', { p_order_id: id });
  rpcError(
    error,
    {
      'not signed in': 'Sign in again to continue.',
      'order cannot be cancelled': 'This order can no longer be cancelled.',
      'driver already at the farm':
        'The driver has already reached the farm, so this order can no longer be cancelled.',
      'refund in progress': 'A refund is already in progress for this order. Contact support.',
      'Could not find the function':
        'Cancelling paid orders is not available yet. Apply the latest database update, then try again.',
    },
    'Could not cancel that order.',
  );
}

/** Asks Paystack for a checkout URL for an unpaid order (first try or retry). The order turns paid only via the webhook/verify. */
export type PayMethod =
  { channel: 'card' } | { channel: 'mobile_money'; phone: string; provider: 'mtn' | 'vod' | 'atl' };

export interface PaymentStart {
  /** Paystack checkout page; only for card. */
  url?: string;
  reference: string;
  /** MoMo charge state: pay_offline (approve on phone), send_otp (voucher/OTP needed), pending. */
  status?: string;
  hint?: string | null;
}

async function paymentCall(body: object): Promise<PaymentStart> {
  const { data, error } = await supabase.functions.invoke('paystack-init', { body });
  if (error || !data?.reference) {
    // Non-2xx responses hide the body inside error.context; surface our message when there is one.
    const res = await (error as { context?: Response } | null)?.context?.json?.().catch(() => null);
    throw new Error(res?.error ?? data?.error ?? 'Could not start the payment. Please try again.');
  }
  return data;
}

/** Starts (or restarts) a payment with the buyer's chosen method. Always supersedes an earlier unfinished attempt. */
export const startPayment = (orderId: string, method: PayMethod) =>
  paymentCall({ order_id: orderId, native: Platform.OS !== 'web', fresh: true, ...method });

/** Sends the voucher/OTP code Paystack asked for after a MoMo charge. */
export const submitPaymentOtp = (orderId: string, reference: string, otp: string) =>
  paymentCall({ order_id: orderId, reference, otp });

export const openPayment = openCheckout;

/** Returning from Paystack: pull the reference out of the callback URL and confirm it server-side. */
export const paymentReference = paymentReturnReference;

/** Asks Paystack (via the server) how a payment ended; null when it could not be reached. */
export async function verifyPayment(reference: string): Promise<string | null> {
  const { data } = await supabase.functions.invoke('paystack-verify', { body: { reference } });
  return typeof data?.status === 'string' ? data.status : null;
}

/** Ops bank account for transfers; only buyers can call it (ops_config is ops-only). */
export async function fetchTransferDetails(): Promise<TransferDetails | null> {
  const { data, error } = await supabase.rpc('get_transfer_details');
  fail('Could not load the payment details.')(error);
  const r = data?.[0];
  if (!r?.account_number) return null;
  return {
    bankName: r.bank_name ?? '',
    accountName: r.account_name ?? '',
    accountNumber: r.account_number,
    supportPhone: r.support_phone ?? '',
  };
}

export async function fetchBuyerDetails(): Promise<BuyerDetails> {
  const buyerId = await requireUserId();
  const { data, error } = await supabase
    .from('buyers')
    .select(
      'organization_name, delivery_location, photo_path, profiles(display_name, phone, email), buyer_addresses(id, label, address, line1, landmark, city, postcode, latitude, longitude, is_default, created_at)',
    )
    .eq('id', buyerId)
    .single();
  fail('Could not load your account.')(error);
  const p = (
    data as {
      profiles?:
        | { display_name?: string | null; phone?: string | null; email?: string | null }
        | { display_name?: string | null; phone?: string | null; email?: string | null }[]
        | null;
    }
  ).profiles;
  const profile = Array.isArray(p) ? p[0] : p;
  const rows: any[] = (data as any).buyer_addresses ?? [];
  const addresses = rows
    .sort(
      (a, b) =>
        Number(b.is_default) - Number(a.is_default) || a.created_at.localeCompare(b.created_at),
    )
    .map((a): BuyerAddress => ({
      id: a.id,
      label: a.label,
      address: a.address,
      line1: a.line1 ?? '',
      landmark: a.landmark ?? '',
      city: a.city ?? '',
      postcode: a.postcode ?? '',
      latitude: a.latitude,
      longitude: a.longitude,
      isDefault: a.is_default,
    }));
  return {
    organization: data!.organization_name,
    name: profile?.display_name ?? '',
    phone: profile?.phone ?? '',
    email: profile?.email ?? '',
    location: data!.delivery_location,
    addresses,
    photoPath: (data as any).photo_path ?? null,
  };
}

export async function saveBuyerDetails(
  b: Pick<BuyerDetails, 'organization' | 'name'>,
): Promise<void> {
  const { error } = await supabase.rpc('update_buyer_details', {
    p_organization: b.organization,
    p_name: b.name,
  });
  fail('Could not save your details.')(error);
}

/** Sets (or clears, with null) the optional profile photo and removes the old file. */
export async function saveBuyerPhoto(
  img: PickedImage | null,
  oldPath: string | null,
): Promise<void> {
  const id = await requireUserId();
  const bucket = supabase.storage.from('produce');
  let path: string | null = null;
  if (img) {
    const type = img.mimeType ?? 'image/jpeg';
    if (!EXT[type]) throw new Error('Use a JPEG, PNG or WebP image.');
    const body = await readBytes(img.uri);
    if (body.byteLength === 0) throw new Error('The photo could not be read. Pick it again.');
    path = `${id}/profile-${Date.now()}.${EXT[type]}`;
    if ((await bucket.upload(path, body, { contentType: type })).error)
      throw new Error('Could not upload the photo (max 2 MB).');
  }
  const { error } = await supabase.rpc('set_buyer_photo', { p_path: path });
  if (error) {
    if (path) await bucket.remove([path]);
    throw new Error('Could not save your photo.');
  }
  if (oldPath) await bucket.remove([oldPath]).catch(() => undefined);
}

export const ADDRESS_MAX = 5;

/** id null adds a new address (the first one becomes the default). */
export async function saveAddress(
  id: string | null,
  label: string,
  a: AddressValue,
): Promise<void> {
  const { error } = await supabase.rpc('save_buyer_address', {
    p_id: id,
    p_label: label,
    p_address: a.address,
    p_line1: a.line1,
    p_landmark: a.landmark,
    p_city: a.city,
    p_postcode: a.postcode,
    p_latitude: a.latitude,
    p_longitude: a.longitude,
  });
  rpcError(
    error,
    { 'address limit': `You can keep up to ${ADDRESS_MAX} addresses.` },
    'Could not save that address.',
  );
}

export async function setDefaultAddress(id: string): Promise<void> {
  const { error } = await supabase.rpc('set_default_buyer_address', { p_id: id });
  fail('Could not change your default address.')(error);
}

export async function deleteAddress(id: string): Promise<void> {
  const { error } = await supabase.rpc('delete_buyer_address', { p_id: id });
  fail('Could not remove that address.')(error);
}

export type OrderStage = 'cancelled' | 'placed' | 'preparing' | 'on_the_way' | 'delivered';

/** Where an order stands: payment first, then (once paid) farm pickups and the drop-off. */
export function orderStage(o: Pick<Order, 'state' | 'progress'>): OrderStage {
  if (o.state === 'cancelled') return 'cancelled';
  if (o.state === 'awaiting_payment') return 'placed';
  if (o.progress.deliveredAt) return 'delivered';
  return o.progress.pickupsDone > 0 ? 'on_the_way' : 'preparing';
}

/** On the way, but the truck is still picking up more produce. */
export const stillCollecting = (o: Pick<Order, 'state' | 'progress'>) =>
  orderStage(o) === 'on_the_way' && o.progress.pickupsDone < o.progress.pickupsTotal;

/** What the buyer sees: just the order, not who farmed or hauled it. */
export function orderStatus(o: Pick<Order, 'state' | 'progress'>): {
  label: string;
  tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral';
} {
  switch (orderStage(o)) {
    case 'cancelled':
      return { label: 'Cancelled', tone: 'neutral' };
    case 'placed':
      return { label: 'Awaiting payment', tone: 'warning' };
    case 'preparing':
      return { label: 'Preparing', tone: 'info' };
    case 'on_the_way':
      return { label: stillCollecting(o) ? 'On a truck' : 'On the way', tone: 'info' };
    case 'delivered':
      return { label: 'Delivered', tone: 'success' };
  }
}

export interface OrderTracking {
  /** waiting: no truck yet; on_the_way: on a truck with other stops first; next: the truck is heading here. */
  state: 'waiting' | 'on_the_way' | 'next' | 'delivered';
  eta: string | null;
  truck: { lat: number; lng: number; at: string } | null;
  destination: { lat: number; lng: number } | null;
  /** Google encoded road line from the truck to this address; only when this is the truck's next stop. */
  polyline: string | null;
  deliveredAt: string | null;
  /** Who is driving, once a driver has the drop-off. */
  driver: { name: string; phone: string; plate: string } | null;
}

/** Where the truck is for one of the buyer's own orders. Never includes other stops. */
export async function fetchOrderTracking(orderId: string): Promise<OrderTracking> {
  const { data, error } = await supabase.rpc('buyer_order_tracking', { p_order: orderId });
  if (error) throw new Error('Could not load the truck’s position.');
  const r = (data ?? {}) as any;
  return {
    state: r.state ?? 'waiting',
    eta: r.eta ?? null,
    truck: r.truck ? { lat: Number(r.truck.lat), lng: Number(r.truck.lng), at: r.truck.at } : null,
    destination: r.destination
      ? { lat: Number(r.destination.lat), lng: Number(r.destination.lng) }
      : null,
    polyline: r.polyline ?? null,
    deliveredAt: r.deliveredAt ?? null,
    driver: r.driver
      ? {
          name: r.driver.name ?? 'Your driver',
          phone: r.driver.phone ?? '',
          plate: r.driver.plate ?? '',
        }
      : null,
  };
}

export interface SupportContact {
  phone: string;
  email: string;
}

/** Ops support phone (digits, with country code) and email; either may be blank. */
export async function fetchSupportContact(): Promise<SupportContact> {
  const { data, error } = await supabase.rpc('get_support_contact');
  fail('Could not load the support details.')(error);
  const r = data?.[0];
  return { phone: r?.phone ?? '', email: r?.email ?? '' };
}
