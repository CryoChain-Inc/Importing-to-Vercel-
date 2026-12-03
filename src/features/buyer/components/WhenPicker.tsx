import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Icon } from '../../../components/common';
import { fonts, useTheme, useThemedStyles, type ColorToken } from '../../../theme';

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const WEEK = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const FIVES = Array.from({ length: 12 }, (_, i) => i * 5);
const HOURS = Array.from({ length: 12 }, (_, i) => i + 1);
const pad = (n: number) => String(n).padStart(2, '0');

/** First quarter hour that is still ahead, the earliest time a booking can start. */
export const soonest = () => {
  const d = new Date();
  d.setMinutes(Math.ceil((d.getMinutes() + 1) / 15) * 15, 0, 0);
  return d;
};

/**
 * Month calendar (any future date) plus a clock for the hour, any minute and AM/PM.
 * Plain views, so it behaves the same on web, iOS and Android. Past moments are disabled.
 */
export function WhenPicker({ value, onChange }: { value: Date; onChange: (d: Date) => void }) {
  const s = useThemedStyles(styles);
  const { colors } = useTheme();
  const [tab, setTab] = useState<'date' | 'time'>('date');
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
  const set = (d: Date, h: number, min: number) => {
    const next = at(d, h, min);
    onChange(past(next) ? soonest() : next);
  };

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

  const to24 = (h: number, isPm: boolean) => (h % 12) + (isPm ? 12 : 0);
  // One-minute steps roll the hour over; a step into the past is ignored.
  const nudge = (n: number) => {
    const next = new Date(value.getTime() + n * 60000);
    if (!past(next)) onChange(next);
  };

  const chip = (label: string, on: boolean, off: boolean, press: () => void, key: string | number) => (
    <Pressable
      key={key}
      disabled={off}
      accessibilityRole="button"
      accessibilityState={{ selected: on, disabled: off }}
      onPress={press}
      style={[s.chip, on && s.on, off && s.off]}
    >
      <Text style={[s.chipText, on && s.onText]}>{label}</Text>
    </Pressable>
  );

  const dateText = value.toLocaleDateString('en-GH', { weekday: 'short', day: 'numeric', month: 'short' });
  const timeText = `${h12}:${pad(m)} ${pm ? 'PM' : 'AM'}`;

  return (
    <View style={s.wrap}>
      <View style={s.tabs}>
        {(
          [
            ['date', 'calendar', dateText],
            ['time', 'clock', timeText],
          ] as const
        ).map(([key, icon, text]) => (
          <Pressable
            key={key}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === key }}
            onPress={() => setTab(key)}
            style={[s.tab, tab === key && s.tabOn]}
          >
            <Icon name={icon} size={18} color={tab === key ? colors.brand600 : colors.inkMuted} />
            <Text style={[s.tabText, tab === key && { color: colors.ink }]}>{text}</Text>
          </Pressable>
        ))}
      </View>

      {tab === 'date' ? (
        <View style={s.panel}>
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
                      set(d, h24, m);
                      setTab('time');
                    }}
                    style={[s.day, on && s.on, isToday && !on && s.today, off && s.dim]}
                  >
                    <Text style={[s.dayText, on && s.onText]}>{d.getDate()}</Text>
                  </Pressable>
                </View>
              );
            })}
          </View>
        </View>
      ) : (
        <View style={s.panel}>
          <View style={s.clockRow}>
            <Text style={s.label}>Hour</Text>
            <View style={s.ampm}>
              {chip('AM', !pm, past(at(day, 11, 59)), () => set(day, to24(h12, false), m), 'am')}
              {chip('PM', pm, false, () => set(day, to24(h12, true), m), 'pm')}
            </View>
          </View>
          <View style={s.chips}>
            {HOURS.map((hr) =>
              chip(String(hr), hr === h12, past(at(day, to24(hr, pm), 59)), () => set(day, to24(hr, pm), m), hr),
            )}
          </View>
          <Text style={s.label}>Minute</Text>
          <View style={s.chips}>
            {FIVES.map((mm) =>
              chip(`:${pad(mm)}`, mm === m, past(at(day, h24, mm)), () => set(day, h24, mm), mm),
            )}
          </View>
          <View style={s.fine}>
            <Pressable accessibilityLabel="One minute earlier" onPress={() => nudge(-1)} style={s.nav}>
              <Text style={s.navText}>−</Text>
            </Pressable>
            <Text style={s.fineText}>{timeText}</Text>
            <Pressable accessibilityLabel="One minute later" onPress={() => nudge(1)} style={s.nav}>
              <Text style={s.navText}>+</Text>
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = (c: Record<ColorToken, string>) => ({
  wrap: { gap: 10 },
  tabs: { flexDirection: 'row' as const, gap: 8 },
  tab: {
    flex: 1,
    minHeight: 48,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: 8,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: c.cardEdge,
    backgroundColor: c.surfaceSunken,
  },
  tabOn: { borderColor: c.brand600 },
  tabText: { fontFamily: fonts.sansSemiBold, fontSize: 14, color: c.inkMuted },
  panel: {
    gap: 10,
    padding: 12,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: c.cardEdge,
    backgroundColor: c.surfaceSunken,
  },
  month: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const },
  monthText: { fontFamily: fonts.heading, fontSize: 16, color: c.ink },
  nav: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: c.surfaceRaised,
  },
  navText: { fontFamily: fonts.heading, fontSize: 22, color: c.ink },
  grid: { flexDirection: 'row' as const, flexWrap: 'wrap' as const },
  cell: { width: '14.2857%' as const, alignItems: 'center' as const, paddingVertical: 2 },
  week: { fontFamily: fonts.sansMedium, fontSize: 12, color: c.inkMuted, textAlign: 'center' as const },
  day: { width: 40, height: 40, borderRadius: 20, alignItems: 'center' as const, justifyContent: 'center' as const },
  today: { borderWidth: 1.5, borderColor: c.brand600 },
  dayText: { fontFamily: fonts.sansSemiBold, fontSize: 14, color: c.ink },
  label: { fontFamily: fonts.sansMedium, fontSize: 12, color: c.inkMuted },
  clockRow: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const },
  ampm: { flexDirection: 'row' as const, gap: 8 },
  chips: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 8 },
  chip: {
    minWidth: 56,
    flexGrow: 1,
    flexBasis: '20%' as const,
    minHeight: 44,
    borderRadius: 12,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    borderWidth: 1.5,
    borderColor: c.cardEdge,
    backgroundColor: c.surfaceRaised,
  },
  chipText: { fontFamily: fonts.sansSemiBold, fontSize: 14, color: c.ink },
  fine: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'center' as const, gap: 20 },
  fineText: { fontFamily: fonts.heading, fontSize: 20, color: c.ink, minWidth: 110, textAlign: 'center' as const },
  on: { backgroundColor: c.brand600, borderColor: c.brand600 },
  onText: { color: c.onBrand },
  off: { opacity: 0.35 },
  dim: { opacity: 0.3 },
});
