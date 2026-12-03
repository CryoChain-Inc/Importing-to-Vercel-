import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Badge, Button, Card, Icon } from '../../../components/common';
import { Banner } from '../../../components/feedback';
import type { TransferDetails } from '../../../services/buyer.service';
import type { TruckBooking } from '../../../services/truck.service';
import { fonts, useTheme, useThemedStyles, type ColorToken } from '../../../theme';
import { hoursLabel } from '../../../utils/duration';
import { ghs } from '../../../utils/format';
import { TripChat } from '../../truck/components/TripChat';
import { TripProgress } from '../../truck/components/TripProgress';

type Tone = 'success' | 'warning' | 'info' | 'neutral';

export const isPast = (b: TruckBooking) => b.state === 'cancelled' || !!b.completedAt;

export function tripStatus(b: TruckBooking): { label: string; tone: Tone } {
  if (b.state === 'cancelled') return { label: 'Cancelled', tone: 'neutral' };
  if (b.completedAt) return { label: 'Completed', tone: 'success' };
  if (b.startedAt) return { label: 'On the way', tone: 'info' };
  if (b.state === 'awaiting_payment') return { label: 'Awaiting payment', tone: 'warning' };
  return { label: b.driverId || b.driverName ? 'Driver assigned' : 'Paid', tone: 'success' };
}

export const distanceOf = (b: TruckBooking) =>
  `${(b.distanceUnit === 'mi' ? b.distanceKm / 1.609344 : b.distanceKm).toFixed(1)} ${b.distanceUnit}`;

const whenText = (iso: string) =>
  new Date(iso).toLocaleString('en-GH', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });

/** One truck booking: the trip at a glance, with payment, live map, start code and chat a tap away. */
export function TruckTripCard({
  booking: b,
  transfer,
  busy,
  onPay,
  onCancel,
}: {
  booking: TruckBooking;
  transfer: TransferDetails | null;
  busy: boolean;
  onPay: () => void;
  onCancel: () => void;
}) {
  const s = useThemedStyles(styles);
  const { colors } = useTheme();
  const status = tripStatus(b);
  const distance = b.type === 'distance';
  const [open, setOpen] = useState(b.state === 'awaiting_payment' || (!!b.startedAt && !b.completedAt));
  const failed = b.payment === 'failed' || b.payment === 'abandoned';
  const hasDriver = !!(b.driverName || b.driverPlate || b.driverId);

  return (
    <Card style={[s.card, isPast(b) && s.past]}>
      <View style={s.top}>
        <View style={s.badgeIcon}>
          <Icon name={distance ? 'pin' : 'truck'} size={18} color={colors.brandInk} />
        </View>
        <View style={s.grow}>
          <Text style={s.kind}>{distance ? 'Trip A to B' : 'By the hour'}</Text>
          <Text style={s.code}>{b.code}</Text>
        </View>
        <Badge label={status.label} tone={status.tone} />
      </View>

      <View style={s.route}>
        <View style={s.rail}>
          <View style={s.dot} />
          {distance ? <View style={s.line} /> : null}
          {distance ? <View style={[s.dot, s.dotEnd]} /> : null}
        </View>
        <View style={s.stops}>
          <Text style={s.place} numberOfLines={2}>
            {b.pickupLabel}
          </Text>
          {distance ? (
            <Text style={s.place} numberOfLines={2}>
              {b.dropoffLabel}
            </Text>
          ) : null}
        </View>
      </View>

      <View style={s.chips}>
        <Chip text={whenText(b.pickupAt)} />
        <Chip text={distance ? distanceOf(b) : hoursLabel(b.bookedHours)} />
      </View>

      <View style={s.fareRow}>
        <View style={s.grow}>
          <Text style={s.driver} numberOfLines={2}>
            {hasDriver
              ? `${b.driverName || 'Driver'}${b.driverVehicle ? ` · ${b.driverVehicle}` : ''}${b.driverPlate ? ` · ${b.driverPlate}` : ''}`
              : isPast(b)
                ? ' '
                : 'Operations will assign a driver.'}
          </Text>
        </View>
        <Text style={s.total}>{ghs(b.amount)}</Text>
      </View>

      {b.state === 'awaiting_payment' ? (
        <View style={s.pay}>
          {failed ? <Banner text="The last payment was not completed. You can try again." /> : null}
          <Button
            label={failed ? 'Try payment again' : 'Pay now'}
            loading={busy}
            onPress={onPay}
          />
        </View>
      ) : null}

      {b.state !== 'cancelled' ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen((v) => !v)}
          style={s.toggle}
        >
          <Text style={s.toggleText}>{open ? 'Hide details' : 'Map, start code and chat'}</Text>
          <Icon name={open ? 'chevronUp' : 'chevronDown'} size={18} color={colors.brandInk} />
        </Pressable>
      ) : null}

      {open && b.state !== 'cancelled' ? (
        <View style={s.details}>
          {b.state === 'awaiting_payment' ? (
            <View style={s.box}>
              <Text style={s.boxTitle}>Or pay by bank transfer</Text>
              {transfer ? (
                <Text style={s.meta}>
                  {transfer.bankName} · {transfer.accountName}
                  {'\n'}Account {transfer.accountNumber} · Reference {b.code} · {ghs(b.amount)}
                </Text>
              ) : (
                <Text style={s.meta}>Bank details are not available yet.</Text>
              )}
            </View>
          ) : null}
          <TripProgress booking={b} role="buyer" />
          {hasDriver || b.driverPhone ? (
            <TripChat
              bookingId={b.id}
              peerName={b.driverName || 'your driver'}
              peerPhone={b.driverPhone}
              peerRole="driver"
            />
          ) : null}
          {b.state === 'awaiting_payment' ? (
            <Button
              size="sm"
              variant="outline"
              label="Cancel booking"
              loading={busy}
              onPress={onCancel}
            />
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}

function Chip({ text }: { text: string }) {
  const s = useThemedStyles(styles);
  return (
    <View style={s.chip}>
      <Text style={s.chipText}>{text}</Text>
    </View>
  );
}

const styles = (c: Record<ColorToken, string>) => ({
  card: { gap: 14 },
  past: { opacity: 0.85 },
  top: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 },
  badgeIcon: {
    width: 40,
    height: 40,
    borderRadius: 14,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: c.brandTint,
  },
  grow: { flex: 1, gap: 1 },
  kind: { fontFamily: fonts.sansBold, fontSize: 16, color: c.ink },
  code: { fontFamily: fonts.sansMedium, fontSize: 12, color: c.inkMuted },
  route: { flexDirection: 'row' as const, gap: 12 },
  rail: { alignItems: 'center' as const, paddingTop: 5 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: c.brand600 },
  dotEnd: { borderRadius: 2, backgroundColor: c.harvestFill },
  line: { flex: 1, width: 2, minHeight: 14, marginVertical: 3, backgroundColor: c.borderStrong },
  stops: { flex: 1, gap: 10 },
  place: { fontFamily: fonts.sansSemiBold, fontSize: 15, lineHeight: 20, color: c.ink },
  chips: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 8 },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: c.surfaceSunken,
  },
  chipText: { fontFamily: fonts.sansMedium, fontSize: 13, color: c.ink },
  fareRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 },
  driver: { fontFamily: fonts.sansRegular, fontSize: 13, lineHeight: 18, color: c.inkMuted },
  total: { fontFamily: fonts.heading, fontSize: 22, letterSpacing: -0.3, color: c.ink },
  pay: { gap: 8 },
  toggle: {
    minHeight: 44,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    borderTopWidth: 1,
    borderTopColor: c.borderSubtle,
    paddingTop: 4,
  },
  toggleText: { fontFamily: fonts.sansSemiBold, fontSize: 14, color: c.brandInk },
  details: { gap: 12 },
  box: { gap: 4, padding: 12, borderRadius: 12, backgroundColor: c.surfaceSunken },
  boxTitle: { fontFamily: fonts.sansBold, fontSize: 14, color: c.ink },
  meta: { fontFamily: fonts.sansRegular, fontSize: 13, lineHeight: 18, color: c.inkMuted },
});
