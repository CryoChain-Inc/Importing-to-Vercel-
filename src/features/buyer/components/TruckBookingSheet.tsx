import React, { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Button, Icon } from '../../../components/common';
import { Banner } from '../../../components/feedback';
import { LocationPicker } from '../../../components/location/LocationPicker';
import type { PlaceInfo } from '../../../services/maps.service';
import {
  quoteDistance,
  type BookTruckInput,
  type DistanceQuote,
  type DistanceRate,
  type Place,
  type TruckHourRate,
  type TruckType,
} from '../../../services/truck.service';
import { fonts, useTheme, useThemedStyles, type ColorToken } from '../../../theme';
import { hoursLabel } from '../../../utils/duration';
import { ghs } from '../../../utils/format';
import { Sheet } from '../../ops/components/Sheet';
import { useAction } from '../../ops/components/useAction';
import { TripRouteMap } from '../../truck/components/TripRouteMap';
import { WhenPicker, soonest } from './WhenPicker';

const placeOf = (p: PlaceInfo): Place => ({
  label: (p.city && !p.address.includes(p.city) ? `${p.address}, ${p.city}` : p.address).slice(0, 160),
  lat: p.latitude,
  lng: p.longitude,
});

export const unitName = (u: 'km' | 'mi') => (u === 'mi' ? 'mile' : 'km');

/** One dialog for both kinds of booking: a trip from A to B priced by distance, or a truck by the hour. */
export function TruckBookingSheet({
  initialType,
  distanceRate,
  hourRates,
  onSubmit,
  onClose,
}: {
  initialType: TruckType;
  distanceRate: DistanceRate | null;
  hourRates: TruckHourRate[];
  onSubmit: (input: BookTruckInput) => Promise<void>;
  onClose: () => void;
}) {
  const s = useThemedStyles(styles);
  const { colors } = useTheme();
  const { busy, error, run } = useAction(async () => {});
  const [type, setType] = useState<TruckType>(initialType);
  const [pickup, setPickup] = useState<Place | null>(null);
  const [dropoff, setDropoff] = useState<Place | null>(null);
  const [picking, setPicking] = useState<'pickup' | 'dropoff' | null>(null);
  const [when, setWhen] = useState<Date>(() => new Date(soonest().getTime() + 2 * 3600 * 1000));
  const [hours, setHours] = useState<number | null>(hourRates[0]?.hours ?? null);
  const [priced, setPriced] = useState<{ key: string; quote?: DistanceQuote; error?: string }>({
    key: '',
  });
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  const package_ = hourRates.find((r) => r.hours === hours) ?? null;
  const distance = type === 'distance';

  const key = pickup && dropoff ? `${pickup.lat},${pickup.lng}>${dropoff.lat},${dropoff.lng}` : '';
  useEffect(() => {
    if (!pickup || !dropoff) return;
    let live = true;
    quoteDistance(pickup, dropoff).then(
      (quote) => live && setPriced({ key, quote }),
      (e) =>
        live &&
        setPriced({ key, error: e instanceof Error ? e.message : 'Could not price that trip.' }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by the coordinates on purpose
  }, [key]);
  const quote = priced.key === key ? (priced.quote ?? null) : null;
  const quoteError = distance && priced.key === key ? (priced.error ?? null) : null;

  const fare = distance ? (quote?.amount ?? null) : (package_?.price ?? null);
  const notPast = when.getTime() >= now - 60 * 1000;
  const ready =
    fare !== null && notPast && !!pickup && (distance ? !!dropoff && !!quote : !!package_);

  const submit = () =>
    run(async () => {
      if (!pickup || !ready) return;
      await onSubmit(
        distance && dropoff
          ? { type: 'distance', pickup, dropoff, pickupAt: when }
          : { type: 'hourly', pickup, pickupAt: when, hours: hours as number },
      );
      onClose();
    });

  const whenText = `${when.toLocaleDateString('en-GH', { weekday: 'long', day: 'numeric', month: 'short' })} at ${when.toLocaleTimeString('en-GH', { hour: 'numeric', minute: '2-digit' })}`;

  return (
    <Sheet
      title="Book a cold truck"
      subtitle="Operations assigns a driver once you book."
      onClose={onClose}
      footer={
        <View style={s.footer}>
          <View style={s.fareBox}>
            <Text style={s.fareLabel}>{distance ? 'Trip fare' : 'Package price'}</Text>
            <Text style={s.fare}>{fare !== null ? ghs(fare) : '—'}</Text>
          </View>
          <Button
            label="Book and pay"
            loading={busy}
            disabled={!ready}
            onPress={submit}
            style={s.cta}
          />
        </View>
      }
    >
      {error ? <Banner text={error} /> : null}

      <View style={s.tabs} accessibilityRole="tablist">
        {(
          [
            ['distance', 'Trip A to B', 'pin'],
            ['hourly', 'By the hour', 'truck'],
          ] as const
        ).map(([key, label, icon]) => (
          <Pressable
            key={key}
            accessibilityRole="tab"
            accessibilityState={{ selected: type === key }}
            onPress={() => setType(key)}
            style={[s.tab, type === key && s.tabOn]}
          >
            <Icon name={icon} size={16} color={type === key ? colors.onBrand : colors.inkMuted} />
            <Text style={[s.tabText, type === key && s.tabTextOn]}>{label}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={s.lead}>
        {distance
          ? distanceRate
            ? `The truck takes you from pickup to drop-off. You pay ${ghs(distanceRate.price)} for every ${unitName(distanceRate.unit)}.`
            : 'The truck takes you from pickup to drop-off.'
          : 'The truck stays with you for the hours you choose, starting at the pickup.'}
      </Text>
      {distance && !distanceRate ? (
        <Banner tone="info" text="Operations has not set the trip rate yet. Try again soon." />
      ) : null}

      <View style={s.stops}>
        <View style={s.spine} />
        <Stop
          label={distance ? 'Pickup' : 'Where should the truck come?'}
          empty="Choose pickup"
          place={pickup}
          kind="start"
          onPress={() => setPicking('pickup')}
        />
        {distance ? (
          <Stop
            label="Drop-off"
            empty="Choose drop-off"
            place={dropoff}
            kind="end"
            onPress={() => setPicking('dropoff')}
          />
        ) : null}
      </View>

      {!distance ? (
        <View style={s.block}>
          <Text style={s.h}>How long?</Text>
          {hourRates.length === 0 ? (
            <Banner tone="info" text="Operations has not published hour packages yet." />
          ) : (
            <View style={s.packs}>
              {hourRates.map((r) => (
                <Pressable
                  key={r.id}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: r.hours === hours }}
                  onPress={() => setHours(r.hours)}
                  style={[s.pack, r.hours === hours && s.packOn]}
                >
                  <Text style={s.packHours}>{r.hours}</Text>
                  <Text style={s.packUnit}>{r.hours === 1 ? 'hour' : 'hours'}</Text>
                  <Text style={s.packPrice}>{ghs(r.price)}</Text>
                </Pressable>
              ))}
            </View>
          )}
        </View>
      ) : null}

      <View style={s.block}>
        <Text style={s.h}>When should it arrive?</Text>
        <WhenPicker value={when} onChange={setWhen} />
        <Text style={s.summary}>{whenText}</Text>
        {!notPast ? <Banner text="Choose a time that is still ahead." /> : null}
      </View>

      {pickup && (!distance || dropoff) ? (
        <TripRouteMap pickup={pickup} dropoff={distance ? dropoff : null} height={220} />
      ) : null}

      {distance && quote ? (
        <View style={s.receipt}>
          <Row k="Distance" v={`${quote.distance.toFixed(1)} ${quote.unit}`} />
          <Row k="Rate" v={`${ghs(quote.price)} per ${unitName(quote.unit)}`} />
          <Row k="Trip fare" v={ghs(quote.amount)} strong />
        </View>
      ) : null}
      {!distance && package_ ? (
        <View style={s.receipt}>
          <Row k="Package" v={hoursLabel(package_.hours)} />
          <Row k="Per hour" v={ghs(package_.price / package_.hours)} />
          <Row k="Total" v={ghs(package_.price)} strong />
        </View>
      ) : null}
      {quoteError ? <Banner text={quoteError} /> : null}

      {picking ? (
        <LocationPicker
          visible
          initial={
            (picking === 'pickup' ? pickup : dropoff)
              ? {
                  latitude: (picking === 'pickup' ? pickup : dropoff)!.lat,
                  longitude: (picking === 'pickup' ? pickup : dropoff)!.lng,
                }
              : null
          }
          onClose={() => setPicking(null)}
          onPick={(info) => {
            (picking === 'pickup' ? setPickup : setDropoff)(placeOf(info));
            setPicking(null);
          }}
        />
      ) : null}
    </Sheet>
  );
}

function Stop({
  label,
  empty,
  place,
  kind,
  onPress,
}: {
  label: string;
  empty: string;
  place: Place | null;
  kind: 'start' | 'end';
  onPress: () => void;
}) {
  const s = useThemedStyles(styles);
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${place?.label ?? empty}`}
      onPress={onPress}
      style={({ pressed }) => [s.stop, pressed && s.pressed]}
    >
      <View style={[s.dot, kind === 'end' && s.dotEnd]} />
      <View style={s.stopText}>
        <Text style={s.k}>{label}</Text>
        <Text style={place ? s.v : s.vEmpty} numberOfLines={2}>
          {place?.label ?? empty}
        </Text>
      </View>
      <Icon name={place ? 'edit' : 'chevronRight'} size={18} color={colors.inkMuted} />
    </Pressable>
  );
}

function Row({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  const s = useThemedStyles(styles);
  return (
    <View style={s.rrow}>
      <Text style={strong ? s.rkStrong : s.rk}>{k}</Text>
      <Text style={strong ? s.rvStrong : s.rv}>{v}</Text>
    </View>
  );
}

const styles = (c: Record<ColorToken, string>) => ({
  tabs: {
    flexDirection: 'row' as const,
    padding: 4,
    gap: 4,
    borderRadius: 16,
    backgroundColor: c.surfaceSunken,
  },
  tab: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: 8,
  },
  tabOn: { backgroundColor: c.brand600 },
  tabText: { fontFamily: fonts.sansSemiBold, fontSize: 14, color: c.inkMuted },
  tabTextOn: { color: c.onBrand },
  lead: { fontFamily: fonts.sansRegular, fontSize: 14, lineHeight: 20, color: c.inkMuted },
  stops: {
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: c.cardEdge,
    backgroundColor: c.surfaceSunken,
    overflow: 'hidden' as const,
  },
  spine: {
    position: 'absolute' as const,
    left: 20,
    top: 36,
    bottom: 36,
    width: 2,
    backgroundColor: c.borderStrong,
  },
  stop: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 12,
    minHeight: 64,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  pressed: { opacity: 0.7 },
  dot: { width: 14, height: 14, borderRadius: 7, backgroundColor: c.brand600 },
  dotEnd: { borderRadius: 3, backgroundColor: c.harvestFill },
  stopText: { flex: 1, gap: 2 },
  k: { fontFamily: fonts.sansMedium, fontSize: 12, color: c.inkMuted },
  v: { fontFamily: fonts.sansSemiBold, fontSize: 15, lineHeight: 20, color: c.ink },
  vEmpty: { fontFamily: fonts.sansSemiBold, fontSize: 15, color: c.brandInk },
  block: { gap: 10 },
  h: { fontFamily: fonts.sansBold, fontSize: 16, color: c.ink },
  packs: { flexDirection: 'row' as const, gap: 10 },
  pack: {
    flex: 1,
    alignItems: 'center' as const,
    paddingVertical: 14,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: c.cardEdge,
    backgroundColor: c.surfaceSunken,
  },
  packOn: { borderColor: c.brand600, backgroundColor: c.brandTint },
  packHours: { fontFamily: fonts.heading, fontSize: 30, color: c.ink },
  packUnit: { fontFamily: fonts.sansMedium, fontSize: 12, color: c.inkMuted },
  packPrice: { fontFamily: fonts.sansBold, fontSize: 14, color: c.brandInk, marginTop: 6 },
  summary: { fontFamily: fonts.sansSemiBold, fontSize: 14, color: c.brandInk },
  receipt: {
    gap: 8,
    padding: 14,
    borderRadius: 16,
    backgroundColor: c.surfaceSunken,
  },
  rrow: { flexDirection: 'row' as const, justifyContent: 'space-between' as const, gap: 12 },
  rk: { fontFamily: fonts.sansRegular, fontSize: 14, color: c.inkMuted },
  rv: { fontFamily: fonts.sansSemiBold, fontSize: 14, color: c.ink },
  rkStrong: { fontFamily: fonts.sansBold, fontSize: 15, color: c.ink },
  rvStrong: { fontFamily: fonts.heading, fontSize: 18, color: c.ink },
  footer: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 16,
    flex: 1,
  },
  fareBox: { gap: 2 },
  fareLabel: { fontFamily: fonts.sansMedium, fontSize: 12, color: c.inkMuted },
  fare: { fontFamily: fonts.heading, fontSize: 24, letterSpacing: -0.4, color: c.ink },
  cta: { flex: 1 },
});
