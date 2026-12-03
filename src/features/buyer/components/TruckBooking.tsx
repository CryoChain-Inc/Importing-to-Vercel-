import React, { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Button, Icon } from '../../../components/common';
import { HeroCard } from '../../../components/common/HeroCard';
import { Banner } from '../../../components/feedback';
import {
  bookTruck,
  cancelTruckBooking,
  fetchDistanceRate,
  fetchTruckBookings,
  fetchTruckHourRates,
  payTruck,
  type BookTruckInput,
  type DistanceRate,
  type TruckBooking as Booking,
  type TruckHourRate,
  type TruckType,
} from '../../../services/truck.service';
import type { TransferDetails } from '../../../services/buyer.service';
import { fonts, useThemedStyles, type ColorToken } from '../../../theme';
import { ghs } from '../../../utils/format';
import { posthog } from '../../../config/posthog';
import { Empty } from '../../ops/components/OpsBits';
import { useAction } from '../../ops/components/useAction';
import { isPast, TruckTripCard } from './TruckTripCard';
import { TruckBookingSheet, unitName } from './TruckBookingSheet';

/** Book a cold truck from A to B or by the hour, and follow every trip. */
export function TruckBooking({ transfer }: { transfer: TransferDetails | null }) {
  const s = useThemedStyles(styles);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [rates, setRates] = useState<TruckHourRate[]>([]);
  const [distanceRate, setDistanceRate] = useState<DistanceRate | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<TruckType | null>(null);
  const [tab, setTab] = useState<'upcoming' | 'past'>('upcoming');
  const load = async () => {
    try {
      const [rows, packages, perDistance] = await Promise.all([
        fetchTruckBookings(),
        fetchTruckHourRates(),
        fetchDistanceRate().catch(() => null),
      ]);
      setBookings(rows);
      setRates(packages);
      setDistanceRate(perDistance);
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Could not load your truck bookings.');
    }
  };

  const { busy, error, run } = useAction(async () => {
    await load();
  });

  useEffect(() => {
    let live = true;
    const tick = () => {
      if (live) load();
    };
    tick();
    const timer = setInterval(tick, 8000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);

  const book = async (input: BookTruckInput) => {
    const id = await bookTruck(input);
    posthog?.capture('truck_booking_created', {
      type: input.type,
      booked_hours: input.type === 'hourly' ? input.hours : null,
    });
    await load();
    setTab('upcoming');
    // Paying is its own step: a failed checkout must not leave the booking form open to book twice.
    void run(() => payTruck(id));
  };

  const upcoming = bookings
    .filter((b) => !isPast(b))
    .sort((a, b) => a.pickupAt.localeCompare(b.pickupAt));
  const past = bookings
    .filter(isPast)
    .sort((a, b) => b.pickupAt.localeCompare(a.pickupAt));
  const shown = tab === 'upcoming' ? upcoming : past;
  const cheapest = rates.length ? Math.min(...rates.map((r) => r.price)) : null;

  return (
    <View style={s.list}>
      {loadError ? <Banner text={loadError} /> : null}
      {error ? <Banner text={error} /> : null}

      <HeroCard style={s.hero}>
        <Text style={s.heroTitle}>Book a cold truck</Text>
        <Text style={s.heroLead}>Keep produce cold from pickup to drop-off.</Text>
        <View style={s.options}>
          <Option
            icon="pin"
            title="Trip A to B"
            note={
              distanceRate
                ? `${ghs(distanceRate.price)} per ${unitName(distanceRate.unit)}`
                : 'Pay by distance'
            }
            onPress={() => setSheet('distance')}
          />
          <Option
            icon="truck"
            title="By the hour"
            note={
              rates.length
                ? `${rates.map((r) => r.hours).join(' · ')} hours${cheapest ? `, from ${ghs(cheapest)}` : ''}`
                : 'Pay by time'
            }
            onPress={() => setSheet('hourly')}
          />
        </View>
      </HeroCard>

      <View style={s.tabs} accessibilityRole="tablist">
        {(
          [
            ['upcoming', 'Current', upcoming.length],
            ['past', 'Previous', past.length],
          ] as const
        ).map(([key, label, count]) => (
          <Pressable
            key={key}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === key }}
            onPress={() => setTab(key)}
            style={[s.tab, tab === key && s.tabOn]}
          >
            <Text style={[s.tabText, tab === key && s.tabTextOn]}>
              {label}
              {count ? ` · ${count}` : ''}
            </Text>
          </Pressable>
        ))}
      </View>

      {shown.length === 0 ? (
        tab === 'upcoming' ? (
          <View style={s.emptyWrap}>
            <Empty
              icon="truck"
              title="No trips right now"
              hint="Book a truck above. Your upcoming and active trips show up here."
            />
            <Button label="Book a truck" icon="truck" onPress={() => setSheet('distance')} />
          </View>
        ) : (
          <Empty
            icon="truck"
            title="No previous trips"
            hint="Completed and cancelled bookings are kept here."
          />
        )
      ) : (
        shown.map((b) => (
          <TruckTripCard
            key={b.id}
            booking={b}
            transfer={transfer}
            busy={busy}
            onPay={() => run(() => payTruck(b.id))}
            onCancel={() => run(() => cancelTruckBooking(b.id))}
          />
        ))
      )}

      {sheet ? (
        <TruckBookingSheet
          initialType={sheet}
          distanceRate={distanceRate}
          hourRates={rates}
          onSubmit={book}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </View>
  );
}

function Option({
  icon,
  title,
  note,
  onPress,
}: {
  icon: 'pin' | 'truck';
  title: string;
  note: string;
  onPress: () => void;
}) {
  const s = useThemedStyles(styles);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${note}`}
      onPress={onPress}
      style={({ pressed }) => [s.option, pressed && s.pressed]}
    >
      <View style={s.optionIcon}>
        <Icon name={icon} size={18} color="#ffffff" />
      </View>
      <Text style={s.optionTitle}>{title}</Text>
      <Text style={s.optionNote}>{note}</Text>
    </Pressable>
  );
}

const styles = (c: Record<ColorToken, string>) => ({
  list: { gap: 14 },
  hero: { gap: 6 },
  heroTitle: { fontFamily: fonts.heading, fontSize: 26, letterSpacing: -0.5, color: '#ffffff' },
  heroLead: { fontFamily: fonts.sansRegular, fontSize: 14, color: 'rgba(255,255,255,0.8)' },
  options: { flexDirection: 'row' as const, gap: 10, marginTop: 12 },
  option: {
    flex: 1,
    gap: 4,
    padding: 14,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  pressed: { backgroundColor: 'rgba(255,255,255,0.2)' },
  optionIcon: {
    width: 34,
    height: 34,
    borderRadius: 12,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: 'rgba(255,255,255,0.18)',
    marginBottom: 6,
  },
  optionTitle: { fontFamily: fonts.sansBold, fontSize: 16, color: '#ffffff' },
  optionNote: { fontFamily: fonts.sansRegular, fontSize: 12, lineHeight: 16, color: 'rgba(255,255,255,0.8)' },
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
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  tabOn: { backgroundColor: c.surfaceCard },
  tabText: { fontFamily: fonts.sansSemiBold, fontSize: 14, color: c.inkMuted },
  tabTextOn: { color: c.ink },
  emptyWrap: { gap: 12 },
});
