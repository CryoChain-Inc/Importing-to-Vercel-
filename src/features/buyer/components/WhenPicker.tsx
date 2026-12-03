import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Icon } from '../../../components/common';
import { fonts, useTheme, useThemedStyles, type ColorToken } from '../../../theme';

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const WEEK = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const pad = (n: number) => String(n).padStart(2, '0');

/** First quarter hour that is still ahead, the earliest time a booking can start. */
export const soonest = () => {
  const d = new Date();
  d.setMinutes(Math.ceil((d.getMinutes() + 1) / 15) * 15, 0, 0);
  return d;
};

/** One card: a month calendar (any future date) over a clock with hour and minute steppers. Past moments are blocked. */
export function WhenPicker({ value, onChange }: { value: Date; onChange: (d: Date) => void }) {
  const s = useThemedStyles(styles);
  const { colors } = useTheme();
  const [now, setNow] = useState(() => Date.now());
  const [view, setView] = useState(() => new Date(value.getFullYear(), value.getMonth(), 1));
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  const today = startOfDay(new Date(now));
  const day = startOfDay(value);
  const h24 = value.getHours();
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const pm = h24 >= 12;
  const m = value.getMinutes();
  const at = (d: Date, h: number, min: number) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, min);
  const past = (d: Date) => d.getTime() < now;

  const cells = useMemo(() => {
    const first = view.getDay();
    const count = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
    return Array.from({ length: Math.ceil((first + count) / 7) * 7 }, (_, i) =>
      i < first || i >= first + count
        ? null
        : new Date(view.getFullYear(), view.getMonth(), i - first + 1),
    );
  }, [view]);
  const canPrev = view.getTime() > new Date(today.getFullYear(), today.getMonth(), 1).getTime();
  const shift = (n: number) => setView(new Date(view.getFullYear(), view.getMonth() + n, 1));

  // Hour steps wrap inside the day; minutes move in tidy 5s and wrap without touching the hour.
  const nextH = (n: number) => at(day, (h24 + n + 24) % 24, m);
  const nextM = (n: number) =>
    at(day, h24, n > 0 ? (Math.floor(m / 5) * 5 + 5) % 60 : (Math.ceil(m / 5) * 5 - 5 + 60) % 60);
  const nextHalf = () => at(day, (h24 + 12) % 24, m);

  const stepper = (label: string, text: string, up: Date, down: Date) => (
    <View style={s.col}>
      <Pressable
        accessibilityLabel={`${label} up`}
        disabled={past(up)}
        onPress={() => onChange(up)}
        style={[s.arrow, past(up) && s.off]}
      >
        <Icon name="chevronUp" size={20} color={colors.ink} />
      </Pressable>
      <Text style={s.digits}>{text}</Text>
      <Pressable
        accessibilityLabel={`${label} down`}
        disabled={past(down)}
        onPress={() => onChange(down)}
        style={[s.arrow, past(down) && s.off]}
      >
        <Icon name="chevronDown" size={20} color={colors.ink} />
      </Pressable>
    </View>
  );

  return (
    <View style={s.card}>
      <View style={s.month}>
        <Pressable
          disabled={!canPrev}
          accessibilityLabel="Previous month"
          onPress={() => shift(-1)}
          style={[s.nav, !canPrev && s.off]}
        >
          <View style={{ transform: [{ rotate: '180deg' }] }}>
            <Icon name="chevronRight" size={20} color={colors.ink} />
          </View>
        </Pressable>
        <Text style={s.monthText}>
          {view.toLocaleDateString('en-GH', { month: 'long', year: 'numeric' })}
        </Text>
        <Pressable accessibilityLabel="Next month" onPress={() => shift(1)} style={s.nav}>
          <Icon name="chevronRight" size={20} color={colors.ink} />
        </Pressable>
      </View>

      <View style={s.grid}>
        {WEEK.map((w, i) => (
          <Text key={i} style={[s.cell, s.week]}>
            {w}
          </Text>
        ))}
        {cells.map((d, i) => {
          if (!d) return <View key={i} style={s.cell} />;
          const on = d.getTime() === day.getTime();
          const off = d.getTime() < today.getTime();
          const isToday = d.getTime() === today.getTime();
          return (
            <View key={i} style={s.cell}>
              <Pressable
                disabled={off}
                accessibilityRole="button"
                accessibilityState={{ selected: on, disabled: off }}
                accessibilityLabel={d.toLocaleDateString('en-GH', { dateStyle: 'full' })}
                onPress={() => {
                  const next = at(d, h24, m);
                  onChange(past(next) ? soonest() : next);
                }}
                style={[s.day, isToday && !on && s.today, on && s.on]}
              >
                <Text style={[s.dayText, off && s.dim, on && s.onText]}>{d.getDate()}</Text>
              </Pressable>
            </View>
          );
        })}
      </View>

      <View style={s.clock}>
        {stepper('Hour', String(h12), nextH(1), nextH(-1))}
        <Text style={s.digits}>:</Text>
        {stepper('Minute', pad(m), nextM(1), nextM(-1))}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Switch to ${pm ? 'AM' : 'PM'}`}
          disabled={past(nextHalf())}
          onPress={() => onChange(nextHalf())}
          style={[s.half, past(nextHalf()) && s.off]}
        >
          <Text style={[s.halfText, !pm && s.halfOn]}>AM</Text>
          <Text style={[s.halfText, pm && s.halfOn]}>PM</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = (c: Record<ColorToken, string>) => ({
  card: {
    gap: 12,
    padding: 14,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: c.cardEdge,
    backgroundColor: c.surfaceSunken,
  },
  month: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const },
  monthText: { fontFamily: fonts.heading, fontSize: 17, color: c.ink },
  nav: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: c.surfaceRaised,
  },
  grid: { flexDirection: 'row' as const, flexWrap: 'wrap' as const },
  cell: { width: '14.2857%' as const, alignItems: 'center' as const, paddingVertical: 2 },
  week: { fontFamily: fonts.sansMedium, fontSize: 12, color: c.inkMuted, textAlign: 'center' as const, paddingBottom: 6 },
  day: { width: 40, height: 40, borderRadius: 20, alignItems: 'center' as const, justifyContent: 'center' as const },
  today: { borderWidth: 1.5, borderColor: c.brand600 },
  dayText: { fontFamily: fonts.sansSemiBold, fontSize: 15, color: c.ink },
  dim: { color: c.inkMuted, opacity: 0.4 },
  on: { backgroundColor: c.brand600 },
  onText: { color: c.onBrand },
  clock: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: 10,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: c.cardEdge,
  },
  col: { alignItems: 'center' as const, gap: 2 },
  arrow: { width: 48, height: 36, alignItems: 'center' as const, justifyContent: 'center' as const },
  digits: { fontFamily: fonts.heading, fontSize: 32, color: c.ink, minWidth: 48, textAlign: 'center' as const },
  half: {
    marginLeft: 8,
    padding: 4,
    gap: 2,
    borderRadius: 14,
    backgroundColor: c.surfaceRaised,
  },
  halfText: {
    width: 52,
    paddingVertical: 8,
    borderRadius: 10,
    overflow: 'hidden' as const,
    textAlign: 'center' as const,
    fontFamily: fonts.sansSemiBold,
    fontSize: 14,
    color: c.inkMuted,
  },
  halfOn: { backgroundColor: c.brand600, color: c.onBrand },
  off: { opacity: 0.35 },
});
