import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Badge, Icon, type IconName } from '../../../components/common';
import { Reveal, Skeleton } from '../../../components/feedback';
import {
  fonts,
  focusRing,
  useTheme,
  useThemedStyles,
  type ColorToken,
  type PressState,
} from '../../../theme';
import type { DriverRoute } from '../../../services/ops.fulfilment.service';
import { fmtQty, ghs } from '../../../utils/format';
import { boardFilter, orderTrack } from '../orderTrack';
import { supplyByProduct, type OpsCore } from '../data';
import { Hero, Meter, Stat, StatGrid, when } from './OpsBits';

/** Rows shown before a list hands off to its own page. */
const ROAD_ROWS = 4;
const LOW_ROWS = 4;
const RECENT_ROWS = 5;

const ORDER_STATE = {
  paid: { label: 'Paid', tone: 'success' },
  awaiting_payment: { label: 'Unpaid', tone: 'warning' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
} as const;

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GH', { day: 'numeric', month: 'short' });

/** Overview: money in, what needs doing, what is on the road and how much stock is left. Every figure opens its list. */
export function DashboardPanel({
  data,
  drivers,
  onGo,
}: {
  data: OpsCore;
  /** Null until the second load lands. */
  drivers: DriverRoute[] | null;
  onGo: (tab: string, params?: Record<string, string>) => void;
}) {
  const s = useThemedStyles(styles);
  const { colors } = useTheme();
  const paid = data.orders.filter((o) => o.state === 'paid');
  const received = paid.reduce((n, o) => n + o.amount, 0);
  const awaiting = data.orders.filter((o) => o.state === 'awaiting_payment');
  const awaitingSum = awaiting.reduce((n, o) => n + o.amount, 0);
  const moving = data.board.filter((o) => boardFilter(o).stage === 'moving');
  const farmerWait = data.board.filter((o) => boardFilter(o).stage === 'farmers').length;
  const unallocated = data.board.filter((o) => boardFilter(o).stage === 'attention').length;
  const trucksOut = drivers?.filter((d) => d.stops.some((x) => x.state === 'pending')).length;

  const products = supplyByProduct(data.supply);
  const inStock = products.filter((p) => p.left > 0);
  const soldOut = products.length - inStock.length;
  // Least stock left relative to what was listed comes first: that is what ops restocks next.
  const lowest = [...inStock].sort((a, b) => a.left / a.kg - b.left / b.kg).slice(0, LOW_ROWS);

  const todo: {
    tab: string;
    params?: Record<string, string>;
    icon: IconName;
    label: string;
    n: number;
  }[] = [
    {
      tab: 'payments',
      params: { state: 'awaiting_payment' },
      icon: 'banknote',
      label: 'Awaiting payment',
      n: awaiting.length,
    },
    {
      tab: 'orders',
      params: { stage: 'attention' },
      icon: 'alert',
      label: 'Paid but not allocated',
      n: unallocated,
    },
    {
      tab: 'orders',
      params: { stage: 'farmers' },
      icon: 'leaf',
      label: 'Waiting for farmers to accept',
      n: farmerWait,
    },
    {
      tab: 'orders',
      params: { stage: 'moving' },
      icon: 'truck',
      label: 'On the road',
      n: moving.length,
    },
  ];
  const open = todo.reduce((n, t) => n + t.n, 0);
  const recent = [...data.orders]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, RECENT_ROWS);
  const press =
    (base: object, extra?: object | false) =>
    ({ hovered, pressed, focused }: PressState) => [
      base,
      extra,
      hovered && s.hover,
      pressed && s.press,
      focused && focusRing(colors.focusRing),
    ];

  return (
    <View style={s.wrap}>
      <Hero
        label="Received from buyers"
        value={ghs(received)}
        cells={[
          { label: 'Awaiting payment', value: ghs(awaitingSum) },
          { label: 'Paid orders', value: String(paid.length) },
        ]}
      />
      <StatGrid>
        <Stat
          icon="banknote"
          label="Awaiting payment"
          value={String(awaiting.length)}
          tone={awaiting.length ? 'warn' : undefined}
          note={awaiting.length ? ghs(awaitingSum) + ' unpaid' : 'Nothing unpaid'}
          onPress={() => onGo('payments', { state: 'awaiting_payment' })}
        />
        <Stat
          icon="truck"
          label="On the road"
          value={String(moving.length)}
          tone={moving.length ? 'brand' : undefined}
          note={moving.length ? 'Being collected or delivered' : 'No trips right now'}
          onPress={() => onGo('orders', { stage: 'moving' })}
        />
        <Stat
          icon="users"
          label="Trucks out"
          value={trucksOut == null ? '–' : String(trucksOut)}
          note="Drivers with stops left"
          onPress={() => onGo('routes')}
        />
        <Stat
          icon="leaf"
          label="Products in stock"
          value={String(inStock.length)}
          tone={soldOut ? 'warn' : undefined}
          note={soldOut ? `${soldOut} sold out` : `${data.supply.length} farmer listings`}
          onPress={() => onGo('supply')}
        />
      </StatGrid>

      <View style={s.cols}>
        <View style={s.main}>
          <Head
            title="On the road"
            note={
              moving.length
                ? `${moving.length} ${moving.length === 1 ? 'trip' : 'trips'} being collected or delivered`
                : 'Trips from first pickup to the buyer'
            }
            action={moving.length ? 'See all' : undefined}
            onAction={() => onGo('orders', { stage: 'moving' })}
          />
          <View style={s.panel}>
            {moving.length === 0 ? (
              <Quiet
                icon="truck"
                title="Nothing on the road"
                hint="Paid orders show here from the first pickup until they reach the buyer."
              />
            ) : (
              moving.slice(0, ROAD_ROWS).map((o, i) => {
                const t = orderTrack(o);
                const st = boardFilter(o);
                const pct = t.orderedKg > 0 ? (t.collectedKg / t.orderedKg) * 100 : 0;
                const dropoff = t.key === 'to_buyer';
                return (
                  <Reveal key={o.id} index={i}>
                    <Pressable
                      accessibilityRole="link"
                      accessibilityLabel={`Open order ${o.code}, ${st.label}`}
                      onPress={() => onGo('orders', { order: o.id })}
                      style={press(s.road, i > 0 && s.rule)}
                    >
                      <View style={[s.tile, dropoff && s.tileOn]}>
                        <Icon
                          name={dropoff ? 'truck' : 'package'}
                          size={18}
                          color={colors.brandInk}
                        />
                      </View>
                      <View style={s.roadBody}>
                        <View style={s.line}>
                          <Text style={s.roadName} numberOfLines={1}>
                            <Text style={s.code}>{o.code}</Text>
                            {'  '}
                            {o.buyer}
                          </Text>
                          <View style={s.center}>
                            <Badge label={st.label} tone={st.tone} />
                          </View>
                        </View>
                        <Text style={s.meta} numberOfLines={1}>
                          {[
                            o.driver?.name ?? 'No driver yet',
                            o.driver?.seenAt ? `seen ${when(o.driver.seenAt)}` : null,
                          ]
                            .filter(Boolean)
                            .join(', ')}
                        </Text>
                        <View style={s.line}>
                          <View style={s.grow}>
                            <Meter pct={pct} />
                          </View>
                          <Text style={s.qty}>
                            {fmtQty(t.collectedKg, t.unit)}
                            <Text style={s.meta}> of {fmtQty(t.orderedKg, t.unit)}</Text>
                          </Text>
                        </View>
                      </View>
                    </Pressable>
                  </Reveal>
                );
              })
            )}
            {moving.length > ROAD_ROWS ? (
              <Pressable
                accessibilityRole="link"
                onPress={() => onGo('orders', { stage: 'moving' })}
                style={press(s.foot)}
              >
                <Text style={s.footText}>{moving.length - ROAD_ROWS} more on the road</Text>
                <Icon name="chevronRight" size={16} color={colors.brandInk} />
              </Pressable>
            ) : null}
          </View>

          <Head
            title="Latest orders"
            note={`${data.orders.length} orders so far`}
            action={data.orders.length ? 'All orders' : undefined}
            onAction={() => onGo('orders')}
          />
          <View style={s.panel}>
            {recent.length === 0 ? (
              <Quiet
                icon="cart"
                title="No orders yet"
                hint="Orders show here as soon as a buyer checks out."
              />
            ) : (
              recent.map((o, i) => {
                const st = ORDER_STATE[o.state];
                return (
                  <Reveal key={o.id} index={i}>
                    <Pressable
                      accessibilityRole="link"
                      accessibilityLabel={`Open order ${o.code}, ${st.label}`}
                      onPress={() => onGo('orders', { order: o.id })}
                      style={press(s.todo, i > 0 && s.rule)}
                    >
                      <View style={s.tile}>
                        <Icon name="cart" size={18} color={colors.inkMuted} />
                      </View>
                      <View style={s.grow}>
                        <Text style={s.roadName} numberOfLines={1}>
                          <Text style={s.code}>{o.code}</Text>
                          {'  '}
                          {o.buyer}
                        </Text>
                        <Text style={s.meta} numberOfLines={1}>
                          {[
                            day(o.createdAt),
                            o.items[0],
                            o.items.length > 1 ? `+${o.items.length - 1} more` : null,
                          ]
                            .filter(Boolean)
                            .join(', ')}
                        </Text>
                      </View>
                      <View style={s.amount}>
                        <Text style={s.qty}>{ghs(o.amount)}</Text>
                        <View>
                          <Badge label={st.label} tone={st.tone} />
                        </View>
                      </View>
                    </Pressable>
                  </Reveal>
                );
              })
            )}
          </View>
        </View>

        <View style={s.side}>
          <Head
            title="Needs attention"
            note={
              open ? `${open} open across ${todo.filter((t) => t.n).length} lists` : 'All clear'
            }
          />
          <View style={s.panel}>
            {todo.map((t, i) => {
              const on = t.n > 0;
              return (
                <Pressable
                  key={t.label}
                  accessibilityRole="button"
                  accessibilityLabel={`${t.label}: ${t.n}`}
                  onPress={() => onGo(t.tab, t.params)}
                  style={press(s.todo, i > 0 && s.rule)}
                >
                  <View style={[s.tile, on && s.tileWarn]}>
                    <Icon
                      name={t.icon}
                      size={18}
                      color={on ? colors.harvestInk : colors.inkMuted}
                    />
                  </View>
                  <Text style={[s.todoLabel, !on && s.dim]} numberOfLines={1}>
                    {t.label}
                  </Text>
                  <View style={[s.count, on && s.countOn]}>
                    <Text style={[s.countText, on && s.countTextOn]}>{t.n}</Text>
                  </View>
                  <Icon name="chevronRight" size={16} color={colors.inkMuted} />
                </Pressable>
              );
            })}
          </View>

          <Head
            title="Stock running low"
            note="Products with the least left of what farmers listed"
            action={products.length ? 'All supply' : undefined}
            onAction={() => onGo('supply')}
          />
          <View style={s.panel}>
            {products.length === 0 ? (
              <Quiet
                icon="leaf"
                title="No produce listed yet"
                hint="Stock levels show here once a farmer lists produce."
              />
            ) : (
              <>
                <View style={s.figs}>
                  <Fig label="Products" value={products.length} />
                  <Fig label="In stock" value={inStock.length} />
                  <Fig label="Sold out" value={soldOut} warn={soldOut > 0} />
                </View>
                {lowest.map((p, i) => {
                  const pct = p.kg > 0 ? (p.left / p.kg) * 100 : 0;
                  return (
                    <Reveal key={`${p.product}|${p.unit}`} index={i} style={[s.low, s.rule]}>
                      <View style={s.line}>
                        <Text style={s.lowName} numberOfLines={1}>
                          {p.product}
                        </Text>
                        <Text style={[s.qty, pct < 25 && s.warnInk]}>
                          {fmtQty(p.left, p.unit)}
                          <Text style={s.meta}> of {fmtQty(p.kg, p.unit)}</Text>
                        </Text>
                      </View>
                      <Meter pct={pct} tone={pct < 25 ? 'warn' : undefined} />
                    </Reveal>
                  );
                })}
                {lowest.length === 0 ? (
                  <Text style={[s.meta, s.lowEmpty]}>Everything listed has sold.</Text>
                ) : null}
                <Pressable
                  accessibilityRole="link"
                  onPress={() => onGo('supply')}
                  style={press(s.foot)}
                >
                  <Text style={s.footText}>
                    Open all {products.length} {products.length === 1 ? 'product' : 'products'}
                  </Text>
                  <Icon name="chevronRight" size={16} color={colors.brandInk} />
                </Pressable>
              </>
            )}
          </View>
        </View>
      </View>
    </View>
  );
}

/** Section heading with an optional link to the full list on its right. */
function Head({
  title,
  note,
  action,
  onAction,
}: {
  title: string;
  note?: string;
  action?: string;
  onAction?: () => void;
}) {
  const s = useThemedStyles(styles);
  const { colors } = useTheme();
  return (
    <View style={s.head}>
      <View style={s.grow}>
        <Text style={s.title}>{title}</Text>
        {note ? (
          <Text style={s.meta} numberOfLines={1}>
            {note}
          </Text>
        ) : null}
      </View>
      {action && onAction ? (
        <Pressable
          accessibilityRole="link"
          onPress={onAction}
          hitSlop={8}
          style={({ hovered, focused }: PressState) => [
            s.link,
            hovered && s.linkHover,
            focused && focusRing(colors.focusRing),
          ]}
        >
          <Text style={s.linkText}>{action}</Text>
          <Icon name="chevronRight" size={14} color={colors.brandInk} />
        </Pressable>
      ) : null}
    </View>
  );
}

/** Empty state that sits inside a panel instead of replacing it, so the layout never jumps. */
function Quiet({ icon, title, hint }: { icon: IconName; title: string; hint: string }) {
  const s = useThemedStyles(styles);
  const { colors } = useTheme();
  return (
    <View style={s.quiet}>
      <View style={s.tile}>
        <Icon name={icon} size={18} color={colors.inkMuted} />
      </View>
      <View style={s.grow}>
        <Text style={s.todoLabel}>{title}</Text>
        <Text style={s.meta}>{hint}</Text>
      </View>
    </View>
  );
}

function Fig({ label, value, warn }: { label: string; value: number; warn?: boolean }) {
  const s = useThemedStyles(styles);
  return (
    <View style={s.fig}>
      <Text style={s.figLabel}>{label}</Text>
      <Text style={[s.figValue, warn && s.warnInk]}>{value.toLocaleString('en-GH')}</Text>
    </View>
  );
}

/** Placeholder with the dashboard's exact layout: hero, four tiles, the two columns and their rows. */
export function DashboardSkeleton() {
  const s = useThemedStyles(styles);
  const head = (
    <View style={s.head}>
      <View style={[s.grow, s.skelHead]}>
        <Skeleton width={140} height={18} />
        <Skeleton width={220} height={12} />
      </View>
    </View>
  );
  return (
    <View style={s.wrap} accessibilityLabel="Loading dashboard">
      <Skeleton height={172} radius={24} />
      <StatGrid>
        {[0, 1, 2, 3].map((i) => (
          <View key={i} style={s.skelStat}>
            <View style={s.line}>
              <Skeleton width="50%" height={12} />
              <Skeleton width={30} height={30} radius={9} />
            </View>
            <Skeleton width={56} height={30} radius={8} />
            <Skeleton width="70%" height={12} />
          </View>
        ))}
      </StatGrid>
      <View style={s.cols}>
        <View style={s.main}>
          {head}
          <View style={s.panel}>
            {[0, 1, 2].map((i) => (
              <View key={i} style={[s.road, i > 0 && s.rule]}>
                <Skeleton width={36} height={36} radius={10} />
                <View style={s.roadBody}>
                  <View style={s.line}>
                    <Skeleton width="45%" height={14} />
                    <Skeleton width={84} height={22} radius={6} />
                  </View>
                  <Skeleton width="35%" height={12} />
                  <View style={s.line}>
                    <Skeleton height={8} radius={4} style={s.grow} />
                    <Skeleton width={90} height={12} />
                  </View>
                </View>
              </View>
            ))}
          </View>
          {head}
          <View style={s.panel}>
            {[0, 1, 2, 3, 4].map((i) => (
              <View key={i} style={[s.todo, i > 0 && s.rule]}>
                <Skeleton width={36} height={36} radius={10} />
                <View style={[s.grow, s.skelHead]}>
                  <Skeleton width="50%" height={14} />
                  <Skeleton width="35%" height={12} />
                </View>
                <View style={[s.amount, s.skelHead]}>
                  <Skeleton width={84} height={13} />
                  <Skeleton width={52} height={22} radius={6} />
                </View>
              </View>
            ))}
          </View>
        </View>
        <View style={s.side}>
          {head}
          <View style={s.panel}>
            {[0, 1, 2, 3].map((i) => (
              <View key={i} style={[s.todo, i > 0 && s.rule]}>
                <Skeleton width={36} height={36} radius={10} />
                <Skeleton width="55%" height={14} />
                <View style={s.grow} />
                <Skeleton width={28} height={24} radius={12} />
              </View>
            ))}
          </View>
          {head}
          <View style={s.panel}>
            <View style={s.figs}>
              {[0, 1, 2].map((i) => (
                <View key={i} style={s.fig}>
                  <Skeleton width={56} height={11} />
                  <Skeleton width={36} height={22} />
                </View>
              ))}
            </View>
            {[0, 1, 2, 3].map((i) => (
              <View key={i} style={[s.low, s.rule]}>
                <View style={s.line}>
                  <Skeleton width="40%" height={14} />
                  <Skeleton width={110} height={12} />
                </View>
                <Skeleton height={8} radius={4} />
              </View>
            ))}
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = (c: Record<ColorToken, string>) => ({
  wrap: { gap: 16 },
  cols: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    gap: 20,
    alignItems: 'flex-start' as const,
  },
  main: { flexGrow: 3, flexBasis: 420, gap: 10, minWidth: 280 },
  side: { flexGrow: 2, flexBasis: 320, gap: 10, minWidth: 280 },
  grow: { flex: 1, gap: 2, minWidth: 0 },
  center: { justifyContent: 'center' as const },
  line: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    gap: 12,
  },
  head: {
    flexDirection: 'row' as const,
    alignItems: 'flex-end' as const,
    gap: 12,
    marginTop: 6,
  },
  title: { fontFamily: fonts.heading, fontSize: 19, letterSpacing: -0.2, color: c.ink },
  link: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 2,
    minHeight: 32,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  linkHover: { backgroundColor: c.brandTint },
  linkText: { fontFamily: fonts.sansSemiBold, fontSize: 13, color: c.brandInk },
  panel: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: c.cardEdge,
    backgroundColor: c.surfaceCard,
    overflow: 'hidden' as const,
  },
  rule: { borderTopWidth: 1, borderTopColor: c.borderSubtle },
  hover: { backgroundColor: c.surfaceSunken },
  press: { opacity: 0.85 },
  tile: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: c.surfaceSunken,
  },
  tileOn: { backgroundColor: c.brandTint },
  tileWarn: { backgroundColor: c.harvestTint },
  road: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  roadBody: { flex: 1, gap: 6, minWidth: 0 },
  roadName: { flex: 1, fontFamily: fonts.sansMedium, fontSize: 14, color: c.ink },
  code: { fontFamily: fonts.sansBold, fontVariant: ['tabular-nums' as const] },
  qty: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 13,
    color: c.ink,
    fontVariant: ['tabular-nums' as const],
  },
  warnInk: { color: c.harvestInk },
  meta: { fontFamily: fonts.sansRegular, fontSize: 13, lineHeight: 18, color: c.inkMuted },
  foot: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: 4,
    minHeight: 46,
    borderTopWidth: 1,
    borderTopColor: c.borderSubtle,
  },
  footText: { fontFamily: fonts.sansSemiBold, fontSize: 13, color: c.brandInk },
  todo: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 12,
    minHeight: 58,
    paddingHorizontal: 16,
  },
  todoLabel: { flex: 1, fontFamily: fonts.sansMedium, fontSize: 14, color: c.ink },
  dim: { color: c.inkMuted },
  count: {
    minWidth: 28,
    height: 24,
    paddingHorizontal: 8,
    borderRadius: 12,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: c.surfaceSunken,
  },
  countOn: { backgroundColor: c.harvestFill },
  countText: {
    fontFamily: fonts.sansBold,
    fontSize: 12,
    color: c.inkMuted,
    fontVariant: ['tabular-nums' as const],
  },
  countTextOn: { color: c.onHarvest },
  quiet: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 12,
    padding: 16,
  },
  figs: { flexDirection: 'row' as const, paddingHorizontal: 16, paddingVertical: 14, gap: 12 },
  fig: { flex: 1, gap: 4 },
  figLabel: { fontFamily: fonts.sansMedium, fontSize: 12, color: c.inkMuted },
  figValue: {
    fontFamily: fonts.heading,
    fontSize: 22,
    color: c.ink,
    fontVariant: ['tabular-nums' as const],
  },
  amount: { alignItems: 'flex-end' as const, gap: 4 },
  low: { gap: 8, paddingHorizontal: 16, paddingVertical: 12 },
  lowName: { flex: 1, fontFamily: fonts.sansMedium, fontSize: 14, color: c.ink },
  lowEmpty: { paddingHorizontal: 16, paddingBottom: 14 },
  skelHead: { gap: 6 },
  skelStat: {
    gap: 12,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: c.cardEdge,
    backgroundColor: c.surfaceCard,
  },
});
