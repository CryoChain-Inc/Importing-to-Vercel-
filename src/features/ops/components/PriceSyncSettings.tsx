import React, { useEffect, useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';
import { Button, Card, ChoiceChips, Icon, Input } from '../../../components/common';
import { Banner } from '../../../components/feedback';
import {
  fetchPriceSyncChain,
  removePriceSyncProvider,
  reorderPriceSyncProviders,
  savePriceSyncProvider,
  testPriceSyncProvider,
  type AiProvider,
  type PriceSyncProvider,
} from '../../../services/ops.service';
import { fonts, useTheme, useThemedStyles, type ColorToken } from '../../../theme';
import { useAction } from './useAction';

const PROVIDERS: Record<string, { id: AiProvider; model: string }> = {
  Gemini: { id: 'gemini', model: 'gemini-3.8-flash' },
  OpenAI: { id: 'openai', model: 'gpt-4.1-mini' },
  Anthropic: { id: 'anthropic', model: 'claude-sonnet-5-5' },
  Groq: { id: 'groq', model: 'groq/compound' },
  OpenRouter: { id: 'openrouter', model: 'openai/gpt-4.1-mini' },
};
const label = (id: AiProvider) => Object.keys(PROVIDERS).find((k) => PROVIDERS[k].id === id)!;

const ms = (iso: string | null) => (iso ? Date.parse(iso) : 0);
const failing = (p: PriceSyncProvider) => ms(p.lastErrorAt) > ms(p.lastOkAt);
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function IconBtn({ icon, label, disabled, onPress }: { icon: 'chevronUp' | 'chevronDown'; label: string; disabled?: boolean; onPress: () => void }) {
  const s = useThemedStyles(styles);
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [s.iconBtn, pressed && s.iconBtnPressed, disabled && s.iconBtnOff]}
    >
      <Icon name={icon} size={18} color={colors.ink} />
    </Pressable>
  );
}

type Draft = { provider: AiProvider; model: string; key: string; enabled: boolean };

/**
 * The AI providers behind the weekly and manual price sync, as an ordered chain: the first one that is on runs,
 * and if it fails the next takes over. API keys are write-only; each row shows only the last 4 characters.
 */
export function PriceSyncSettings() {
  const s = useThemedStyles(styles);
  const { colors } = useTheme();
  const [testing, setTesting] = useState<string | null>(null);
  const [list, setList] = useState<PriceSyncProvider[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null); // a provider id, or 'new'
  const [draft, setDraft] = useState<Draft>({ provider: 'gemini', model: PROVIDERS.Gemini.model, key: '', enabled: true });
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const load = async () => {
    setList(await fetchPriceSyncChain());
    setEditing(null);
    setConfirmRemove(false);
  };
  const { busy, error, run } = useAction(load);
  useEffect(() => {
    run(async () => undefined);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!list) return error ? <Banner text={error} /> : null;

  const first = list.find((p) => p.enabled);
  const backups = list.filter((p) => p.enabled && p !== first);
  const answered = list.reduce<PriceSyncProvider | null>(
    (a, p) => (ms(p.lastOkAt) > ms(a?.lastOkAt ?? null) ? p : a),
    null,
  );
  const tookOver = first && answered && answered !== first && failing(first);

  const open = (p: PriceSyncProvider | null) => {
    setSaved(null);
    setConfirmRemove(false);
    setEditing(p ? p.id : 'new');
    setDraft(
      p
        ? { provider: p.provider, model: p.model, key: '', enabled: p.enabled }
        : { provider: 'gemini', model: PROVIDERS.Gemini.model, key: '', enabled: true },
    );
  };
  const move = (i: number, by: -1 | 1) => {
    const ids = list.map((p) => p.id);
    [ids[i], ids[i + by]] = [ids[i + by], ids[i]];
    run(async () => reorderPriceSyncProviders(ids));
  };
  const test = async (p: PriceSyncProvider) => {
    setSaved(null);
    setTesting(p.id);
    const r = await testPriceSyncProvider(p.id);
    setTesting(null);
    await run(async () => undefined); // reload: the test saved its result on the row
    setSaved(
      r.ok
        ? `${label(p.provider)} works (${(r.ms / 1000).toFixed(1)}s).`
        : `${label(p.provider)} failed: ${r.error}`,
    );
  };
  const toggle = (p: PriceSyncProvider) =>
    run(async () => {
      await savePriceSyncProvider({ id: p.id, provider: p.provider, model: p.model, key: '', enabled: !p.enabled });
      setSaved(`${label(p.provider)} turned ${p.enabled ? 'off' : 'on'}.`);
    });

  const form = (p: PriceSyncProvider | null) => {
    const ok = draft.model.trim().length >= 2 && (p || draft.key.trim() !== '');
    return (
      <View style={s.form}>
        <ChoiceChips
          label="Provider"
          options={Object.keys(PROVIDERS)}
          value={label(draft.provider)}
          onChange={(l) => setDraft({ ...draft, provider: PROVIDERS[l].id, model: PROVIDERS[l].model })}
        />
        <Input
          label="Model"
          value={draft.model}
          onChangeText={(v) => setDraft({ ...draft, model: v })}
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={80}
          hint="Must be able to search the web."
        />
        <Input
          label="API key"
          value={draft.key}
          onChangeText={(v) => setDraft({ ...draft, key: v })}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          placeholder={p ? `Leave blank to keep the key ending ${p.keyHint}` : 'Paste the provider API key'}
          hint="Stored encrypted. It can't be viewed again, only replaced."
        />
        <View style={s.formActions}>
          {p ? (
            <Button
              label={confirmRemove ? 'Confirm remove' : 'Remove'}
              variant={confirmRemove ? 'danger' : 'ghost'}
              size="sm"
              icon="trash"
              onPress={() =>
                confirmRemove
                  ? run(async () => {
                      await removePriceSyncProvider(p.id);
                      setSaved(`${label(p.provider)} removed.`);
                    })
                  : setConfirmRemove(true)
              }
            />
          ) : (
            <View />
          )}
          <View style={s.row}>
            <Button label="Cancel" variant="ghost" size="sm" onPress={() => setEditing(null)} />
            <Button
              label={p ? 'Save' : 'Add provider'}
              size="sm"
              loading={busy}
              disabled={!ok}
              onPress={() =>
                run(async () => {
                  await savePriceSyncProvider({
                    id: p?.id,
                    provider: draft.provider,
                    model: draft.model.trim(),
                    key: draft.key.trim(),
                    enabled: draft.enabled,
                  });
                  setSaved(`${label(draft.provider)} ${p ? 'saved' : 'added'}.`);
                })
              }
            />
          </View>
        </View>
      </View>
    );
  };

  return (
    <Card style={s.card}>
      <View style={s.head}>
        <Text style={s.title}>Price sync AI</Text>
        <Text style={s.help}>
          Used by the weekly Monday update and “Update from market”. Providers are tried top to bottom, and if one
          fails the next takes over.
        </Text>
      </View>
      {error ? <Banner text={error} /> : null}
      {saved ? <Banner tone="info" text={saved} /> : null}

      <View style={[s.status, !first || !backups.length ? s.statusWarn : null]}>
        {first ? (
          <>
            <Text style={s.statusMain}>
              Next sync runs on {label(first.provider)} · {first.model}
            </Text>
            <Text style={s.statusSub}>
              {backups.length
                ? `If it fails: ${backups.map((p) => label(p.provider)).join(', then ')}.`
                : 'No backup yet. If it fails, the sync stops and prices stay as they are.'}
            </Text>
          </>
        ) : (
          <Text style={s.statusMain}>No provider is on. Add or turn one on, or price sync can’t run.</Text>
        )}
        {tookOver ? (
          <Text style={s.statusSub}>
            {label(answered.provider)} answered the last sync because {label(first!.provider)} failed.
          </Text>
        ) : null}
      </View>

      <View>
        {list.map((p, i) => {
          const rank = !p.enabled ? 'Off' : p === first ? 'Runs first' : `Backup ${backups.indexOf(p) + 1}`;
          return (
            <View key={p.id} style={[s.item, i > 0 && s.itemRule]}>
              <View style={s.line}>
                <View style={[s.rank, p === first && s.rankFirst]}>
                  <Text style={[s.rankText, p === first && s.rankTextFirst]}>{i + 1}</Text>
                </View>
                <View style={s.body}>
                  <Text style={[s.name, !p.enabled && s.dim]}>
                    {label(p.provider)} <Text style={s.model}>{p.model}</Text>
                  </Text>
                  <Text style={s.meta}>
                    {rank} · key ••••{p.keyHint}
                  </Text>
                  <View style={s.statusRow}>
                    <View style={[s.dot, { backgroundColor: !p.enabled ? colors.offBg : failing(p) ? colors.dangerFill : p.lastOkAt ? colors.brand500 : colors.borderStrong }]} />
                    <Text style={[s.state, failing(p) && p.enabled && s.fault]} numberOfLines={3}>
                      {!p.enabled
                        ? 'Off. Skipped when syncing.'
                        : failing(p)
                          ? `Failed ${when(p.lastErrorAt!)}: ${p.lastError}`
                          : p.lastOkAt
                            ? `Working. Last answered ${when(p.lastOkAt)}${p === answered && backups.length ? ' (latest sync)' : ''}`
                            : 'Not checked yet. Press Test, or it is checked on the next sync.'}
                    </Text>
                  </View>
                </View>
                <Switch
                  value={p.enabled}
                  disabled={busy}
                  onValueChange={() => toggle(p)}
                  accessibilityLabel={`${label(p.provider)} ${p.model} on or off`}
                  trackColor={{ false: colors.offBg, true: colors.brand600 }}
                  thumbColor="#ffffff"
                />
              </View>
              {testing === p.id ? (
                <Text style={[s.meta, s.indent]}>Testing {label(p.provider)} with a live web search…</Text>
              ) : null}
              <View style={s.actions}>
                <IconBtn icon="chevronUp" label={`Move ${label(p.provider)} up`} disabled={busy || i === 0} onPress={() => move(i, -1)} />
                <IconBtn icon="chevronDown" label={`Move ${label(p.provider)} down`} disabled={busy || i === list.length - 1} onPress={() => move(i, 1)} />
                <View style={s.grow} />
                <Button label="Test" variant="outline" size="sm" loading={testing === p.id} disabled={busy || !p.enabled || testing !== null} onPress={() => test(p)} />
                <Button label={editing === p.id ? 'Close' : 'Edit'} variant="outline" size="sm" icon="edit" onPress={() => (editing === p.id ? setEditing(null) : open(p))} />
              </View>
              {editing === p.id ? form(p) : null}
            </View>
          );
        })}
        {!list.length ? (
          <Text style={s.help}>No providers yet. Add one with an API key to turn on price sync.</Text>
        ) : null}
      </View>

      {editing === 'new' ? (
        form(null)
      ) : (
        <Button
          label={list.length ? '+ Add backup provider' : '+ Add provider'}
          variant="tonal"
          style={s.add}
          onPress={() => open(null)}
        />
      )}
    </Card>
  );
}

const styles = (c: Record<ColorToken, string>) => ({
  card: { gap: 16, padding: 16 },
  head: { gap: 4 },
  title: { fontFamily: fonts.sansBold, fontSize: 17, color: c.ink },
  help: { fontFamily: fonts.sansRegular, fontSize: 13, lineHeight: 18, color: c.inkMuted },
  status: { gap: 2, borderRadius: 14, padding: 14, backgroundColor: c.brandTint },
  statusWarn: { backgroundColor: c.harvestTint },
  statusMain: { fontFamily: fonts.sansSemiBold, fontSize: 14, lineHeight: 20, color: c.ink },
  statusSub: { fontFamily: fonts.sansRegular, fontSize: 13, lineHeight: 18, color: c.ink },
  item: { gap: 10, paddingVertical: 14 },
  itemRule: { borderTopWidth: 1, borderTopColor: c.borderSubtle },
  line: { flexDirection: 'row' as const, alignItems: 'flex-start' as const, gap: 12 },
  rank: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: c.surfaceSunken,
  },
  rankFirst: { backgroundColor: c.brandTint },
  rankText: { fontFamily: fonts.sansBold, fontSize: 13, color: c.inkMuted },
  rankTextFirst: { color: c.brandInk },
  body: { flex: 1, gap: 2 },
  name: { fontFamily: fonts.sansSemiBold, fontSize: 15, color: c.ink },
  model: { fontFamily: fonts.sansRegular, fontSize: 13, color: c.inkMuted },
  meta: { fontFamily: fonts.sansRegular, fontSize: 12, lineHeight: 16, color: c.inkMuted },
  fault: { fontFamily: fonts.sansMedium, fontSize: 12, lineHeight: 16, color: c.dangerInk },
  dim: { color: c.inkMuted },
  statusRow: { flexDirection: 'row' as const, alignItems: 'flex-start' as const, gap: 8, marginTop: 4 },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 5 },
  state: { flex: 1, fontFamily: fonts.sansRegular, fontSize: 12, lineHeight: 17, color: c.inkMuted },
  indent: { paddingLeft: 40 },
  grow: { flex: 1 },
  add: { alignSelf: 'flex-start' as const },
  iconBtn: { width: 44, height: 44, borderRadius: 12, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: c.surfaceSunken },
  iconBtnPressed: { opacity: 0.7 },
  iconBtnOff: { opacity: 0.35 },
  actions: { flexDirection: 'row' as const, alignItems: 'center' as const, flexWrap: 'wrap' as const, gap: 8, paddingLeft: 40 },
  form: { gap: 14, marginTop: 4, padding: 14, borderRadius: 14, backgroundColor: c.surfaceSunken },
  formActions: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
  },
  row: { flexDirection: 'row' as const, gap: 8 },
});
