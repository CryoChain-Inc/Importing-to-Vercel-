import React, { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Button, Card, Icon } from '../../../components/common';
import { fetchPriceSyncRuns, type PriceSyncHistoryRun } from '../../../services/ops.service';
import { fonts, useTheme, useThemedStyles, type ColorToken } from '../../../theme';
import { ChangeList } from './PriceSyncRun';

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** The last two price updates, the Monday automatic ones and manual ones, with every price each one changed. */
export function PriceSyncHistory({ refreshKey }: { refreshKey: unknown }) {
  const s = useThemedStyles(styles);
  const { colors } = useTheme();
  const [runs, setRuns] = useState<PriceSyncHistoryRun[] | null>(null);
  const [open, setOpen] = useState(0);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    fetchPriceSyncRuns()
      .then((r) => {
        setRuns(r);
        setHidden(false); // a new update brings the list back
      })
      .catch(() => setRuns([]));
  }, [refreshKey]);
  if (!runs?.length || hidden) return null;
  return (
    <Card style={s.card}>
      <View style={s.top}>
        <Text style={s.title}>Recent price updates</Text>
        <Button label="Dismiss" variant="ghost" size="sm" onPress={() => setHidden(true)} />
      </View>
      {runs.map((r, i) => (
        <View key={r.at} style={i > 0 && s.rule}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: open === i }}
            onPress={() => setOpen(open === i ? -1 : i)}
            style={s.head}
          >
            <View style={s.headText}>
              <Text style={s.when}>
                {r.trigger === 'cron' ? 'Automatic' : 'Manual'} · {when(r.at)}
              </Text>
              <Text style={s.meta}>
                {r.applied} updated · {r.unchanged} unchanged · {r.skipped} left as they were
              </Text>
            </View>
            <Icon name={open === i ? 'chevronUp' : 'chevronDown'} size={18} color={colors.inkMuted} />
          </Pressable>
          {open === i ? (
            r.changes.length ? (
              <>
                <ChangeList changes={r.changes} />
                {r.sources.length ? <Text style={s.meta}>Sources: {r.sources.join(', ')}</Text> : null}
              </>
            ) : (
              <Text style={s.meta}>No prices changed in this update.</Text>
            )
          ) : null}
        </View>
      ))}
    </Card>
  );
}

const styles = (c: Record<ColorToken, string>) => ({
  card: { gap: 8, padding: 16 },
  top: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const },
  title: { fontFamily: fonts.sansBold, fontSize: 16, color: c.ink },
  rule: { borderTopWidth: 1, borderTopColor: c.borderSubtle, paddingTop: 4 },
  head: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, minHeight: 48 },
  headText: { flex: 1, gap: 2 },
  when: { fontFamily: fonts.sansSemiBold, fontSize: 14, color: c.ink },
  meta: { fontFamily: fonts.sansRegular, fontSize: 12, lineHeight: 16, color: c.inkMuted },
});
