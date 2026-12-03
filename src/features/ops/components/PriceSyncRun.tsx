import React from 'react';
import { Text, View } from 'react-native';
import { Button, Card } from '../../../components/common';
import type { AiProvider, PriceChange, PriceSyncProgress } from '../../../services/ops.service';
import { fonts, useThemedStyles, type ColorToken } from '../../../theme';
import { ghs } from '../../../utils/format';

const NAME: Record<AiProvider, string> = {
  gemini: 'Gemini',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  groq: 'Groq',
  openrouter: 'OpenRouter',
  perplexity: 'Perplexity',
};
const SHOWN = 12;

/** What a market-price update is doing right now and what it changed: progress, who answered, each price that moved. */
export function PriceSyncRun({
  run,
  onClose,
}: {
  run: PriceSyncProgress;
  onClose: () => void;
}) {
  const s = useThemedStyles(styles);
  const pct = run.total ? Math.round((run.checked / run.total) * 100) : 0;
  const title = !run.finished ? 'Updating prices from the market' : run.error ? 'Price update stopped' : 'Price update finished';
  const stuck = run.finished && !run.error && run.provider === null && run.checked > 0;
  return (
    <Card style={s.card}>
      <View style={s.head}>
        <Text style={s.title}>{title}</Text>
        {run.finished ? <Button label="Dismiss" variant="ghost" size="sm" onPress={onClose} /> : null}
      </View>

      <View style={s.track} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: pct }}>
        <View style={[s.fill, { width: `${pct}%` }, run.error ? s.fillError : null]} />
      </View>
      <Text style={s.meta}>
        {run.total ? `Checked ${run.checked} of ${run.total} products` : 'Starting…'}
        {run.provider ? ` · answered by ${NAME[run.provider]} (${run.model})` : ''}
      </Text>

      {run.error ? <Text style={s.error}>{run.error}</Text> : null}
      {stuck ? <Text style={s.error}>Every provider failed on the last step. Check their status in Settings.</Text> : null}

      <View style={s.stats}>
        <Stat n={run.applied} text="updated" strong />
        <Stat n={run.unchanged} text="unchanged" />
        <Stat n={run.skipped} text="left as they were" />
      </View>
      {run.reasons.length ? <Text style={s.meta}>Why some were left: {run.reasons.join('; ')}</Text> : null}

      {run.changes.length ? (
        <ChangeList changes={run.changes} />
      ) : run.finished && !run.error ? (
        <Text style={s.meta}>No prices changed this time.</Text>
      ) : null}
    </Card>
  );
}

/** Each price a run moved, biggest move first: old → new and the percentage. */
export function ChangeList({ changes }: { changes: PriceChange[] }) {
  const s = useThemedStyles(styles);
  const move = (c: PriceChange) => (c.old ? Math.abs((c.new - c.old) / c.old) : 0);
  const sorted = [...changes].sort((a, b) => move(b) - move(a));
  return (
    <View>
      {sorted.slice(0, SHOWN).map((c, i) => {
        const pctMove = c.old ? ((c.new - c.old) / c.old) * 100 : null;
        return (
          <View key={`${c.name}-${i}`} style={[s.change, i > 0 && s.rule]}>
            <Text style={s.name} numberOfLines={1}>
              {c.name}
            </Text>
            <Text style={s.price}>
              {c.old ? `${ghs(c.old)} → ` : ''}
              {ghs(c.new)}
            </Text>
            {pctMove !== null ? (
              <Text style={[s.pct, pctMove < 0 ? s.down : s.up]}>
                {pctMove >= 0 ? '+' : ''}
                {pctMove.toFixed(1)}%
              </Text>
            ) : null}
          </View>
        );
      })}
      {sorted.length > SHOWN ? <Text style={s.meta}>+ {sorted.length - SHOWN} more.</Text> : null}
    </View>
  );
}

function Stat({ n, text, strong }: { n: number; text: string; strong?: boolean }) {
  const s = useThemedStyles(styles);
  return (
    <Text style={s.stat}>
      <Text style={strong ? s.statStrong : s.statNum}>{n}</Text> {text}
    </Text>
  );
}

const styles = (c: Record<ColorToken, string>) => ({
  card: { gap: 12, padding: 16 },
  head: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const },
  title: { fontFamily: fonts.sansBold, fontSize: 16, color: c.ink },
  track: { height: 8, borderRadius: 4, overflow: 'hidden' as const, backgroundColor: c.surfaceSunken },
  fill: { height: 8, borderRadius: 4, backgroundColor: c.brand600 },
  fillError: { backgroundColor: c.dangerFill },
  meta: { fontFamily: fonts.sansRegular, fontSize: 12, lineHeight: 16, color: c.inkMuted },
  error: { fontFamily: fonts.sansMedium, fontSize: 13, lineHeight: 18, color: c.dangerInk },
  stats: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, columnGap: 16, rowGap: 4 },
  stat: { fontFamily: fonts.sansRegular, fontSize: 13, color: c.inkMuted },
  statNum: { fontFamily: fonts.sansBold, color: c.ink },
  statStrong: { fontFamily: fonts.sansBold, color: c.brandInk },
  change: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, paddingVertical: 8 },
  rule: { borderTopWidth: 1, borderTopColor: c.borderSubtle },
  name: { flex: 1, fontFamily: fonts.sansMedium, fontSize: 14, color: c.ink },
  price: { fontFamily: fonts.sansRegular, fontSize: 13, color: c.inkMuted, fontVariant: ['tabular-nums' as const] },
  pct: { fontFamily: fonts.sansBold, fontSize: 13, minWidth: 56, textAlign: 'right' as const },
  up: { color: c.brandInk },
  down: { color: c.dangerInk },
});
