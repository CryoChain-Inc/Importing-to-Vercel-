import type * as buyers from '../../services/ops.buyers.service';
import type * as fulfil from '../../services/ops.fulfilment.service';
import type * as payouts from '../../services/ops.payouts.service';
import type * as ops from '../../services/ops.service';

/** What the dashboard reads; loaded first so it can paint before the rest. */
export interface OpsCore {
  supply: ops.SupplyRow[];
  orders: buyers.OrderRow[];
  board: fulfil.BoardOrder[];
}

/** Everything else the ops sections read. */
export interface OpsRest {
  farmers: ops.FarmerRow[];
  buyers: ops.BuyerRow[];
  drivers: fulfil.DriverRoute[];
  decisions: fulfil.Decision[];
  categories: ops.Category[];
  team: ops.TeamMember[];
  config: ops.OpsConfig;
  payables: payouts.PayableRow[];
  runs: payouts.PayoutRun[];
}

/** Everything the ops sections read, loaded together so tabs never fetch on switch. */
export type OpsData = OpsCore & OpsRest;

/**
 * Quantity listed by farmers and still unsold, per product and unit (units don't add up), largest first.
 * Each group carries its listings (newest first), how many farmers listed it and when it was last listed.
 */
export function supplyByProduct(supply: ops.SupplyRow[]) {
  const totals = new Map<
    string,
    {
      key: string;
      product: string;
      unit: string;
      kg: number;
      left: number;
      listings: ops.SupplyRow[];
      farmers: number;
      latest: string;
    }
  >();
  supply.forEach((r) => {
    const key = `${r.product}|${r.unit}`;
    const t = totals.get(key) ?? {
      key,
      product: r.product,
      unit: r.unit,
      kg: 0,
      left: 0,
      listings: [],
      farmers: 0,
      latest: r.createdAt,
    };
    t.kg += r.weightKg;
    t.left += r.remainingKg;
    t.listings.push(r);
    if (r.createdAt > t.latest) t.latest = r.createdAt;
    totals.set(key, t);
  });
  const groups = [...totals.values()];
  groups.forEach((g) => {
    g.listings.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    g.farmers = new Set(g.listings.map((r) => r.farmerId)).size;
  });
  return groups.sort((a, b) => b.kg - a.kg);
}

export type ProductGroup = ReturnType<typeof supplyByProduct>[number];
