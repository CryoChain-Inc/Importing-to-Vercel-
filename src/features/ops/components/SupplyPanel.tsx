import React, { useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { Badge, Icon, Input, Pagination } from '../../../components/common';
import { Banner, Reveal, Skeleton } from '../../../components/feedback';
import { produceImageUrl } from '../../../services/farmer.service';
import {
  fetchProductSupply,
  fetchSupplyView,
  type SupplyHealth,
  type SupplyNewest,
  type SupplyProduct,
  type SupplyRow,
} from '../../../services/ops.service';
import { PAGE_SIZE } from '../../../services/paging';
import {
  fonts,
  focusRing,
  useTheme,
  useThemedStyles,
  type ColorToken,
  type PressState,
} from '../../../theme';
import { fmtQty } from '../../../utils/format';
import { supplyByProduct, type ProductGroup } from '../data';
import type { PageProps } from '../useOpsLocation';
import { Empty, Meter, usePaged, useServerPage } from './OpsBits';

/** Below this share of what was listed still unsold, a product counts as running low (the database uses the same). */
const LOW_PCT = 25;
/** Window wide enough (sidebar included) to show the product next to the list. */
const SPLIT = 1180;

type Health = SupplyHealth;
type Show = 'all' | Health;
type Sort = 'left' | 'low' | 'new' | 'name';

const SORTS: { key: Sort; label: string }[] = [
  { key: 'left', label: 'Most left' },
  { key: 'low', label: 'Lowest first' },
  { key: 'new', label: 'Newest' },
  { key: 'name', label: 'A–Z' },
];

const share = (g: { kg: number; left: number }) => (g.kg > 0 ? (g.left / g.kg) * 100 : 0);
const health = (g: { kg: number; left: number }): Health =>
  g.left <= 0 ? 'out' : share(g) < LOW_PCT ? 'low' : 'plenty';
const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GH', { day: 'numeric', month: 'short' });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Farmers' listings grouped by product. The database groups, filters, sorts and pages them; a stock-health bar
 * doubles as the filter, and a product opens to every farmer's lot. All of it lives in the URL.
 */
export function SupplyPanel({ params, setParams, rev }: PageProps) {
  const s = useThemedStyles(styles);
  const { colors } = useTheme();
  const split = useWindowDimensions().width >= SPLIT;
  const show = (params.show as Show) || 'all';
  const sort = (params.sort as Sort) || 'left';
  const open = params.product ?? '';

  const { data, rows, total, page, q, text, setText, goPage, firstLoad, error } = useServerPage(
    params,
    setParams,
    rev,
    (p, query) => fetchSupplyView(p, query, show, sort),
  );

  const set = (next: Record<string, string>) => setParams({ ...params, ...next });
  const pick = (key: string) => set({ product: key === open && split ? '' : key });
  const close = () => set({ product: '' });

  if (firstLoad) return error ? <Banner text={error} /> : <SupplySkeleton />;
  if (!data) return null;
  if (!data.counts.all)
    return (
      <Empty
        icon="leaf"
        title="No supply yet"
        hint="When farmers list produce, each product shows here with how much is left to sell."
      />
    );

  // Phones: a product opens on its own, with a way back to the list where it was left.
  if (open && !split)
    return (
      <View style={s.wrap}>
        <Pressable
          accessibilityRole="link"
          onPress={close}
          style={({ hovered, pressed, focused }: PressState) => [
            s.back,
            hovered && s.linkHover,
            pressed && s.press,
            focused && focusRing(colors.focusRing),
          ]}
        >
          <Icon name="arrowLeft" size={16} color={colors.brandInk} />
          <Text style={s.linkText}>All products</Text>
        </Pressable>
        <OpenProduct productKey={open} rev={rev} />
      </View>
    );

  const filtering = q.trim() !== '' || show !== 'all';
  const last = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const list = (
    <View style={s.listCol}>
      {error ? <Banner text={error} /> : null}
      <View style={s.controls}>
        <Input
          label="Search supply"
          value={text}
          onChangeText={setText}
          placeholder="Product, farmer or town"
          returnKeyType="search"
          autoCorrect={false}
        />
        <View style={s.sortRow} accessibilityRole="radiogroup" accessibilityLabel="Sort products">
          <Text style={s.sortLabel}>Sort</Text>
          {SORTS.map((o) => {
            const on = o.key === sort;
            return (
              <Pressable
                key={o.key}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                onPress={() => set({ sort: o.key === 'left' ? '' : o.key, page: '' })}
                style={({ hovered, focused }: PressState) => [
                  s.pill,
                  on && s.pillOn,
                  hovered && !on && s.pillHover,
                  focused && focusRing(colors.focusRing),
                ]}
              >
                <Text style={[s.pillText, on && s.pillTextOn]}>{o.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={s.resultLine} accessibilityLiveRegion="polite">
        <Text style={s.meta} numberOfLines={1}>
          {total === 0
            ? 'No products to show'
            : filtering
              ? `${plural(total, 'product')} of ${data.counts.all}`
              : `${plural(data.counts.all, 'product')}`}
          {last > 1 ? `  ·  page ${page} of ${last}` : ''}
        </Text>
        {filtering ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setText('');
              set({ q: '', show: '', page: '' });
            }}
            style={({ hovered, focused }: PressState) => [
              s.link,
              hovered && s.linkHover,
              focused && focusRing(colors.focusRing),
            ]}
          >
            <Text style={s.linkText}>Clear filters</Text>
          </Pressable>
        ) : null}
      </View>

      {rows.length === 0 ? (
        <Reveal>
          <View style={[s.panel, s.none]}>
            <View style={s.noneIcon}>
              <Icon name="search" size={20} color={colors.inkMuted} />
            </View>
            <Text style={s.noneTitle}>
              {q.trim() ? `Nothing matches “${q.trim()}”` : 'No products here'}
            </Text>
            <Text style={[s.meta, s.centerText]}>
              {q.trim()
                ? 'Try part of a product name, a farmer or a town.'
                : show === 'out'
                  ? 'No product has sold out.'
                  : show === 'low'
                    ? `Every product still has at least ${LOW_PCT}% of its stock to sell.`
                    : 'Nothing listed fits this filter.'}
            </Text>
          </View>
        </Reveal>
      ) : (
        // Keyed on the view so a new page, filter or sort plays the cascade again.
        <View key={`${page}|${show}|${sort}|${q}`} style={s.panel}>
          {rows.map((g, i) => (
            <ProductRow
              key={g.key}
              group={g}
              index={i}
              first={i === 0}
              selected={split && g.key === open}
              onPress={() => pick(g.key)}
            />
          ))}
        </View>
      )}
      <Pagination page={page} total={total} pageSize={PAGE_SIZE} noun="products" onPage={goPage} />
    </View>
  );

  return (
    <View style={s.wrap}>
      <HealthBand
        counts={data.counts}
        listings={data.listings}
        farmers={data.farmers}
        show={show}
        onShow={(k) => set({ show: k === 'all' || k === show ? '' : k, page: '' })}
      />
      {split ? (
        <View style={s.split}>
          {list}
          <View style={s.sideCol}>
            {open ? (
              <OpenProduct productKey={open} rev={rev} onClose={close} />
            ) : (
              <Newest newest={data.newest} onPick={pick} />
            )}
          </View>
        </View>
      ) : (
        list
      )}
    </View>
  );
}

/** Loads every farmer's lot of the open product (key is `product|unit`) and shows it in full. */
function OpenProduct({
  productKey,
  rev,
  onClose,
}: {
  productKey: string;
  rev: number;
  onClose?: () => void;
}) {
  const [lots, setLots] = useState<{ key: string; rows: SupplyRow[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const cut = productKey.lastIndexOf('|'); // units never contain '|', product names might
    fetchProductSupply(productKey.slice(0, cut), productKey.slice(cut + 1))
      .then((rows) => {
        if (!live) return;
        setError(null);
        setLots({ key: productKey, rows });
      })
      .catch(
        (e) => live && setError(e instanceof Error ? e.message : 'Could not load this product.'),
      );
    return () => {
      live = false;
    };
  }, [productKey, rev]);

  if (error) return <Banner text={error} />;
  if (!lots || lots.key !== productKey) return <Skeleton height={360} radius={16} />;
  const group = supplyByProduct(lots.rows)[0];
  if (!group)
    return (
      <Empty
        icon="leaf"
        title="Nothing listed"
        hint="No farmer has this product listed any more."
      />
    );
  return (
    <Reveal key={group.key}>
      <ProductDetail group={group} onClose={onClose} />
    </Reveal>
  );
}

/** How the catalogue stands: one bar split by stock health, whose parts are also the filter. */
function HealthBand({
  counts,
  listings,
  farmers,
  show,
  onShow,
}: {
  counts: Record<Show, number>;
  listings: number;
  farmers: number;
  show: Show;
  onShow: (k: Show) => void;
}) {
  const s = useThemedStyles(styles);
  const { colors } = useTheme();
  const parts: { key: Health; label: string; color: string }[] = [
    { key: 'plenty', label: 'Plenty left', color: colors.brand600 },
    { key: 'low', label: 'Running low', color: colors.harvestFill },
    { key: 'out', label: 'Sold out', color: colors.borderStrong },
  ];
  return (
    <Reveal style={s.band}>
      <View style={s.bandHead}>
        <Text style={s.bandFigure}>
          {counts.all}
          <Text style={s.bandUnit}> {counts.all === 1 ? 'product' : 'products'}</Text>
        </Text>
        <Text style={s.meta}>
          {plural(listings, 'listing')} from {plural(farmers, 'farmer')}
        </Text>
      </View>
      <View
        style={s.bar}
        accessibilityLabel={parts
          .map((p) => `${counts[p.key]} ${p.label.toLowerCase()}`)
          .join(', ')}
      >
        {parts.map((p) =>
          counts[p.key] ? (
            <View
              key={p.key}
              style={[
                s.barPart,
                { flexGrow: counts[p.key], backgroundColor: p.color },
                show !== 'all' && show !== p.key && s.barDim,
              ]}
            />
          ) : null,
        )}
      </View>
      <View style={s.chips} accessibilityRole="tablist" accessibilityLabel="Filter by stock">
        {[{ key: 'all' as const, label: 'All', color: '' }, ...parts].map((p) => {
          const on = show === p.key;
          return (
            <Pressable
              key={p.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${p.label}: ${counts[p.key]}`}
              onPress={() => onShow(p.key)}
              style={({ hovered, pressed, focused }: PressState) => [
                s.chip,
                on && s.chipOn,
                hovered && !on && s.pillHover,
                pressed && s.press,
                focused && focusRing(colors.focusRing),
              ]}
            >
              {p.color ? <View style={[s.dot, { backgroundColor: p.color }]} /> : null}
              <Text style={[s.chipText, on && s.chipTextOn]}>{p.label}</Text>
              <Text style={[s.chipCount, on && s.chipTextOn]}>{counts[p.key]}</Text>
            </Pressable>
          );
        })}
      </View>
    </Reveal>
  );
}

/** Product photo from its newest listing that has one, else its initial. */
function Thumb({ name, path, size }: { name: string; path?: string | null; size: number }) {
  const s = useThemedStyles(styles);
  const [broken, setBroken] = useState(false);
  const uri = path ? produceImageUrl(path, size * 2) : null;
  const box = { width: size, height: size, borderRadius: Math.round(size * 0.28) };
  if (uri && !broken)
    return (
      <Image
        source={{ uri }}
        style={[s.thumb, box]}
        onError={() => setBroken(true)}
        accessibilityIgnoresInvertColors
      />
    );
  return (
    <View style={[s.thumb, s.thumbNone, box]}>
      <Text style={[s.thumbLetter, { fontSize: size * 0.4 }]}>
        {name.slice(0, 1).toUpperCase()}
      </Text>
    </View>
  );
}

function ProductRow({
  group: g,
  index,
  first,
  selected,
  onPress,
}: {
  group: SupplyProduct;
  index: number;
  first: boolean;
  selected: boolean;
  onPress: () => void;
}) {
  const s = useThemedStyles(styles);
  const { colors } = useTheme();
  const h = health(g);
  return (
    <Reveal index={index}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected }}
        accessibilityLabel={`${g.product}, ${fmtQty(g.left, g.unit)} left of ${fmtQty(g.kg, g.unit)}. Open listings`}
        onPress={onPress}
        style={({ hovered, pressed, focused }: PressState) => [
          s.row,
          !first && s.rule,
          selected && s.rowOn,
          hovered && !selected && s.hover,
          pressed && s.press,
          focused && focusRing(colors.focusRing),
        ]}
      >
        <Thumb name={g.product} path={g.image} size={44} />
        <View style={s.rowBody}>
          <View style={s.line}>
            <Text style={s.name} numberOfLines={1}>
              {g.product}
              <Text style={s.unit}> per {g.unit}</Text>
            </Text>
            <Text style={[s.qty, h === 'low' && s.warnInk, h === 'out' && s.mutedInk]}>
              {h === 'out' ? 'Sold out' : fmtQty(g.left, g.unit)}
              {h === 'out' ? null : <Text style={s.meta}> of {fmtQty(g.kg, g.unit)}</Text>}
            </Text>
          </View>
          <Meter pct={share(g)} tone={h === 'low' ? 'warn' : undefined} />
          <Text style={s.meta} numberOfLines={1}>
            {plural(g.farmers, 'farmer')}, {plural(g.listings, 'listing')}, last listed{' '}
            {day(g.latest)}
          </Text>
        </View>
        <Icon name="chevronRight" size={18} color={selected ? colors.brandInk : colors.inkMuted} />
      </Pressable>
    </Reveal>
  );
}

/** One product in full: its totals, photos and every farmer's lot. */
function ProductDetail({ group: g, onClose }: { group: ProductGroup; onClose?: () => void }) {
  const s = useThemedStyles(styles);
  const { colors } = useTheme();
  const { rows, more } = usePaged(g.listings, g.key, 8);
  const h = health(g);
  const photos = g.listings.flatMap((r) => r.imagePaths).slice(0, 10);
  return (
    <View style={s.panel}>
      <View style={s.detailHead}>
        <Thumb
          name={g.product}
          path={g.listings.find((r) => r.imagePaths.length)?.imagePaths[0]}
          size={56}
        />
        <View style={s.grow}>
          <Text style={s.detailName} numberOfLines={2}>
            {g.product}
          </Text>
          <Text style={s.meta}>Sold per {g.unit}</Text>
        </View>
        <Badge
          label={h === 'out' ? 'Sold out' : h === 'low' ? 'Running low' : 'In stock'}
          tone={h === 'out' ? 'neutral' : h === 'low' ? 'warning' : 'success'}
        />
        {onClose ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close product"
            onPress={onClose}
            hitSlop={6}
            style={({ hovered, focused }: PressState) => [
              s.close,
              hovered && s.hover,
              focused && focusRing(colors.focusRing),
            ]}
          >
            <Icon name="close" size={18} color={colors.inkMuted} />
          </Pressable>
        ) : null}
      </View>

      <View style={s.detailFigs}>
        <View style={s.line}>
          <Text style={[s.bigQty, h === 'low' && s.warnInk]}>
            {fmtQty(g.left, g.unit)}
            <Text style={s.meta}> left to sell</Text>
          </Text>
          <Text style={s.qty}>{Math.round(share(g))}%</Text>
        </View>
        <Meter pct={share(g)} tone={h === 'low' ? 'warn' : undefined} />
        <View style={s.figs}>
          <Fig label="Listed" value={fmtQty(g.kg, g.unit)} />
          <Fig label="Sold" value={fmtQty(Math.max(0, g.kg - g.left), g.unit)} />
          <Fig label="Farmers" value={String(g.farmers)} />
        </View>
      </View>

      {photos.length ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.photos}
          accessibilityLabel={`${photos.length} farmer photos of ${g.product}`}
        >
          {photos.map((p) => (
            <Image
              key={p}
              source={{ uri: produceImageUrl(p, 192) }}
              style={s.photo}
              accessibilityIgnoresInvertColors
            />
          ))}
        </ScrollView>
      ) : null}

      <View style={[s.subHead, s.rule]}>
        <Text style={s.subTitle}>Farmer listings</Text>
        <Text style={s.meta}>{plural(g.listings.length, 'listing')}, newest first</Text>
      </View>
      {rows.map((r, i) => (
        <Reveal key={r.id} index={i} style={[s.lot, s.rule]}>
          <View style={s.avatar}>
            <Text style={s.avatarText}>{r.farmer.slice(0, 1).toUpperCase()}</Text>
          </View>
          <View style={s.rowBody}>
            <View style={s.line}>
              <Text style={s.lotName} numberOfLines={1}>
                {r.farmer}
              </Text>
              <Text style={[s.qty, r.remainingKg <= 0 && s.mutedInk]}>
                {r.remainingKg <= 0 ? 'Sold out' : fmtQty(r.remainingKg, r.unit)}
                <Text style={s.meta}> of {fmtQty(r.weightKg, r.unit)}</Text>
              </Text>
            </View>
            <Text style={s.meta} numberOfLines={1}>
              {[r.locality, r.point !== '—' ? r.point : null, `listed ${day(r.createdAt)}`]
                .filter(Boolean)
                .join(', ')}
            </Text>
          </View>
        </Reveal>
      ))}
      {more ? <View style={s.moreBox}>{more}</View> : null}
    </View>
  );
}

function Fig({ label, value }: { label: string; value: string }) {
  const s = useThemedStyles(styles);
  return (
    <View style={s.fig}>
      <Text style={s.figLabel}>{label}</Text>
      <Text style={s.figValue} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
    </View>
  );
}

/** Wide screens with no product open: what farmers listed most recently, each a way into its product. */
function Newest({ newest, onPick }: { newest: SupplyNewest[]; onPick: (key: string) => void }) {
  const s = useThemedStyles(styles);
  const { colors } = useTheme();
  return (
    <View style={s.panel}>
      <View style={s.subHead}>
        <Text style={s.subTitle}>Just listed</Text>
        <Text style={s.meta}>Pick any product to see every farmer’s lot.</Text>
      </View>
      {newest.map((r, i) => {
        return (
          <Reveal key={r.id} index={i}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${r.product} from ${r.farmer}. Open product`}
              onPress={() => onPick(`${r.product}|${r.unit}`)}
              style={({ hovered, pressed, focused }: PressState) => [
                s.lot,
                s.rule,
                hovered && s.hover,
                pressed && s.press,
                focused && focusRing(colors.focusRing),
              ]}
            >
              <Thumb name={r.product} path={r.image} size={36} />
              <View style={s.rowBody}>
                <View style={s.line}>
                  <Text style={s.lotName} numberOfLines={1}>
                    {r.product}
                  </Text>
                  <Text style={s.qty}>{fmtQty(r.weightKg, r.unit)}</Text>
                </View>
                <Text style={s.meta} numberOfLines={1}>
                  {[r.farmer, r.locality, day(r.createdAt)].filter(Boolean).join(', ')}
                </Text>
              </View>
            </Pressable>
          </Reveal>
        );
      })}
    </View>
  );
}

/** Placeholder in the supply page's own shape: health band, search, then product rows with photo, name and bar. */
export function SupplySkeleton() {
  const s = useThemedStyles(styles);
  return (
    <View style={s.wrap}>
      <View style={s.band}>
        <Skeleton width={180} height={30} radius={8} />
        <Skeleton height={12} radius={6} />
        <View style={s.chips}>
          {[64, 112, 118, 92].map((w, i) => (
            <Skeleton key={i} width={w} height={36} radius={18} />
          ))}
        </View>
      </View>
      <Skeleton height={52} radius={12} />
      <View style={s.panel}>
        {[0, 1, 2, 3, 4].map((i) => (
          <View key={i} style={[s.row, i > 0 && s.rule]}>
            <Skeleton width={44} height={44} radius={12} />
            <View style={s.rowBody}>
              <View style={s.line}>
                <Skeleton width={`${45 - i * 4}%`} height={14} />
                <Skeleton width={84} height={14} />
              </View>
              <Skeleton height={8} radius={4} />
              <Skeleton width="38%" height={11} />
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = (c: Record<ColorToken, string>) => ({
  wrap: { gap: 16 },
  split: { flexDirection: 'row' as const, gap: 20, alignItems: 'flex-start' as const },
  listCol: { flex: 3, gap: 12, minWidth: 0 },
  sideCol: { flex: 2, minWidth: 0 },
  grow: { flex: 1, gap: 2, minWidth: 0 },
  line: {
    flexDirection: 'row' as const,
    alignItems: 'baseline' as const,
    justifyContent: 'space-between' as const,
    gap: 12,
  },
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

  band: {
    gap: 14,
    padding: 18,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: c.cardEdge,
    backgroundColor: c.surfaceCard,
    shadowColor: c.brand900,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.07,
    shadowRadius: 18,
    elevation: 2,
  },
  bandHead: {
    flexDirection: 'row' as const,
    alignItems: 'baseline' as const,
    flexWrap: 'wrap' as const,
    columnGap: 14,
    rowGap: 2,
  },
  bandFigure: {
    fontFamily: fonts.heading,
    fontSize: 30,
    letterSpacing: -0.6,
    color: c.ink,
    fontVariant: ['tabular-nums' as const],
  },
  bandUnit: { fontFamily: fonts.sansSemiBold, fontSize: 16, letterSpacing: 0, color: c.inkMuted },
  bar: {
    flexDirection: 'row' as const,
    height: 12,
    gap: 3,
    borderRadius: 6,
    overflow: 'hidden' as const,
    backgroundColor: c.surfaceSunken,
  },
  barPart: { flexBasis: 0, minWidth: 6, borderRadius: 3 },
  barDim: { opacity: 0.22 },
  chips: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 8 },
  chip: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 8,
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: c.borderSubtle,
  },
  chipOn: { backgroundColor: c.ink, borderColor: c.ink },
  chipText: { fontFamily: fonts.sansSemiBold, fontSize: 13, color: c.ink },
  chipCount: {
    fontFamily: fonts.sansBold,
    fontSize: 13,
    color: c.inkMuted,
    fontVariant: ['tabular-nums' as const],
  },
  chipTextOn: { color: c.surfaceCard },
  dot: { width: 9, height: 9, borderRadius: 5 },

  controls: { gap: 10 },
  sortRow: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    alignItems: 'center' as const,
    gap: 6,
  },
  sortLabel: { fontFamily: fonts.sansMedium, fontSize: 13, color: c.inkMuted, marginRight: 4 },
  pill: {
    minHeight: 36,
    justifyContent: 'center' as const,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: c.surfaceSunken,
  },
  pillOn: { backgroundColor: c.brandTint },
  pillHover: { backgroundColor: c.borderSubtle },
  pillText: { fontFamily: fonts.sansSemiBold, fontSize: 13, color: c.inkMuted },
  pillTextOn: { color: c.brandInk },
  resultLine: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    gap: 12,
    minHeight: 32,
  },
  link: {
    minHeight: 32,
    justifyContent: 'center' as const,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  back: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    alignSelf: 'flex-start' as const,
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 10,
    marginLeft: -10,
    borderRadius: 10,
  },
  linkHover: { backgroundColor: c.brandTint },
  linkText: { fontFamily: fonts.sansSemiBold, fontSize: 13, color: c.brandInk },

  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  rowOn: { backgroundColor: c.brandTint },
  rowBody: { flex: 1, gap: 6, minWidth: 0 },
  name: { flex: 1, fontFamily: fonts.sansBold, fontSize: 15, color: c.ink },
  unit: { fontFamily: fonts.sansRegular, fontSize: 13, color: c.inkMuted },
  qty: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 13,
    color: c.ink,
    fontVariant: ['tabular-nums' as const],
  },
  warnInk: { color: c.harvestInk },
  mutedInk: { color: c.inkMuted },
  meta: { fontFamily: fonts.sansRegular, fontSize: 13, lineHeight: 18, color: c.inkMuted },
  centerText: { textAlign: 'center' as const, maxWidth: 340 },
  thumb: { backgroundColor: c.surfaceSunken },
  thumbNone: {
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: c.brandTint,
  },
  thumbLetter: { fontFamily: fonts.heading, color: c.brandInk },

  none: { alignItems: 'center' as const, gap: 8, paddingVertical: 32, paddingHorizontal: 20 },
  noneIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: c.surfaceSunken,
  },
  noneTitle: {
    fontFamily: fonts.sansBold,
    fontSize: 16,
    color: c.ink,
    textAlign: 'center' as const,
  },

  detailHead: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 14,
    padding: 16,
  },
  detailName: { fontFamily: fonts.heading, fontSize: 21, letterSpacing: -0.3, color: c.ink },
  close: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  detailFigs: { gap: 10, paddingHorizontal: 16, paddingBottom: 16 },
  bigQty: {
    fontFamily: fonts.heading,
    fontSize: 26,
    letterSpacing: -0.4,
    color: c.ink,
    fontVariant: ['tabular-nums' as const],
  },
  figs: { flexDirection: 'row' as const, gap: 12, marginTop: 4 },
  fig: { flex: 1, gap: 2, padding: 12, borderRadius: 12, backgroundColor: c.surfaceSunken },
  figLabel: { fontFamily: fonts.sansMedium, fontSize: 12, color: c.inkMuted },
  figValue: {
    fontFamily: fonts.sansBold,
    fontSize: 15,
    color: c.ink,
    fontVariant: ['tabular-nums' as const],
  },
  photos: { gap: 8, paddingHorizontal: 16, paddingBottom: 16 },
  photo: { width: 96, height: 96, borderRadius: 12, backgroundColor: c.surfaceSunken },
  subHead: { gap: 2, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 10 },
  subTitle: { fontFamily: fonts.heading, fontSize: 17, letterSpacing: -0.2, color: c.ink },
  lot: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  lotName: { flex: 1, fontFamily: fonts.sansSemiBold, fontSize: 14, color: c.ink },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: c.surfaceSunken,
  },
  avatarText: { fontFamily: fonts.sansBold, fontSize: 14, color: c.inkMuted },
  moreBox: { padding: 16, paddingTop: 4 },
});
