import React, { useEffect, useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';
import { Badge, Button, Card, Icon, Input } from '../../../components/common';
import { Banner, Dialog } from '../../../components/feedback';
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
import { providerInfo, PROVIDERS } from './searchModels';
import { useAction } from './useAction';

const label = (id: AiProvider) => providerInfo(id).name;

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

/** A radio-style row: one tap picks it. */
function Choice({ selected, title, sub, tag, onPress }: { selected: boolean; title: string; sub?: string; tag?: string; onPress: () => void }) {
  const s = useThemedStyles(styles);
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={title}
      onPress={onPress}
      style={({ pressed }) => [s.choice, selected && s.choiceOn, pressed && s.iconBtnPressed]}
    >
      <View style={s.grow}>
        <Text style={s.name} numberOfLines={1}>{title}</Text>
        {sub ? <Text style={s.meta} numberOfLines={2}>{sub}</Text> : null}
      </View>
      {tag ? <Text style={s.tag}>{tag}</Text> : null}
      <View style={[s.radio, selected && s.radioOn]}>
        {selected ? <Icon name="check" size={14} color={colors.onBrand} strokeWidth={3} /> : null}
      </View>
    </Pressable>
  );
}

type Draft = { provider: AiProvider; model: string; key: string; enabled: boolean };
const fresh = (): Draft => ({ provider: PROVIDERS[0].id, model: PROVIDERS[0].models[0].id, key: '', enabled: true });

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
  const [draft, setDraft] = useState<Draft>(fresh);
  const [replaceKey, setReplaceKey] = useState(false);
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
    setReplaceKey(false);
    setDraft(p ? { provider: p.provider, model: p.model, key: '', enabled: p.enabled } : fresh());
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

  const dialog = () => {
    const p = editing === 'new' ? null : (list.find((x) => x.id === editing) ?? null);
    const info = providerInfo(draft.provider);
    const listed = info.models.some((m) => m.id === draft.model);
    const typingKey = !p || replaceKey;
    const ok = draft.model.trim().length >= 2 && (!typingKey || draft.key.trim() !== '');
    const save = () =>
      run(async () => {
        await savePriceSyncProvider({ id: p?.id, provider: draft.provider, model: draft.model.trim(), key: typingKey ? draft.key.trim() : '', enabled: draft.enabled });
        setSaved(`${label(draft.provider)} ${p ? 'saved' : 'added'}.`);
      });
    return (
      <Dialog
        title={p ? `${info.name} settings` : 'Add a model'}
        subtitle="Looks up Ghana market prices with a live web search. Only models that can search are listed."
        onClose={() => setEditing(null)}
        footer={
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
              <Button label={p ? 'Save' : 'Add model'} size="sm" loading={busy} disabled={!ok} onPress={save} />
            </View>
          </View>
        }
      >
        <View style={s.group}>
          {!p ? (
            <>
              <Text style={s.groupTitle}>Provider</Text>
              <View style={s.choices} accessibilityRole="radiogroup">
                {PROVIDERS.map((x) => (
                  <Choice
                    key={x.id}
                    selected={x.id === draft.provider}
                    title={x.name}
                    sub={x.how}
                    onPress={() => setDraft({ ...draft, provider: x.id, model: x.models[0].id })}
                  />
                ))}
              </View>
            </>
          ) : null}
        </View>

        <View style={s.group}>
          <Text style={s.groupTitle}>Model</Text>
          <View style={s.choices} accessibilityRole="radiogroup">
            {!listed ? (
              <Choice selected title={draft.model} sub="Set earlier. Not checked for web search, so it may fail." tag="Current" onPress={() => undefined} />
            ) : null}
            {info.models.map((m) => (
              <Choice key={m.id} selected={m.id === draft.model} title={m.name} sub={`${m.id} · ${m.note}`} onPress={() => setDraft({ ...draft, model: m.id })} />
            ))}
          </View>
        </View>

        <View style={s.group}>
          <Text style={s.groupTitle}>API key</Text>
          {typingKey ? (
            <>
              <Input
                label={p ? 'New API key' : 'API key'}
                value={draft.key}
                onChangeText={(v) => setDraft({ ...draft, key: v })}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                placeholder={`Paste your ${info.name} key`}
                hint={`Create one at ${info.keyAt}. It is stored encrypted and can't be read back.`}
              />
              {p ? <Button label="Keep the current key" variant="ghost" size="sm" style={s.add} onPress={() => { setReplaceKey(false); setDraft({ ...draft, key: '' }); }} /> : null}
            </>
          ) : (
            <View style={s.keyCard}>
              <View style={s.keyIcon}>
                <Icon name="lock" size={18} color={colors.brandInk} />
              </View>
              <View style={s.grow}>
                <Text style={s.name}>Key saved · ends {p!.keyHint}</Text>
                <Text style={s.meta}>Stored encrypted. No need to enter it again.</Text>
              </View>
              <Button label="Replace" variant="outline" size="sm" onPress={() => setReplaceKey(true)} />
            </View>
          )}
        </View>
      </Dialog>
    );
  };

  const chain = list.filter((p) => p.enabled);
  return (
    <View style={s.page}>
      {error ? <Banner text={error} /> : null}
      {saved ? <Banner tone="info" text={saved} /> : null}

      <Card tone={first && backups.length ? 'tint' : 'default'} style={[s.hero, !first || !backups.length ? s.heroWarn : null]}>
        <Text style={s.eyebrow}>Weekly Monday update · “Update from market”</Text>
        <Text style={s.heroTitle}>
          {first ? `Running on ${label(first.provider)}` : 'No model is on'}
        </Text>
        <Text style={s.help}>
          {first
            ? backups.length
              ? 'If it fails or hits a limit, the next model in line answers instead.'
              : 'No backup yet. If it fails, the sync stops and prices stay as they are. Add a model from another provider.'
            : 'Add or turn on a model, or price sync can’t run.'}
        </Text>
        {chain.length ? (
          <View style={s.flow}>
            {chain.map((p, i) => (
              <React.Fragment key={p.id}>
                {i > 0 ? <Icon name="arrowRight" size={14} color={colors.inkMuted} /> : null}
                <View style={[s.pill, i === 0 && s.pillFirst]}>
                  <View style={[s.dot, { backgroundColor: failing(p) ? colors.dangerFill : colors.brand500 }]} />
                  <Text style={[s.pillText, i === 0 && s.pillTextFirst]}>{label(p.provider)}</Text>
                </View>
              </React.Fragment>
            ))}
          </View>
        ) : null}
        {tookOver ? (
          <Text style={s.fault}>
            {label(answered.provider)} answered the last sync because {label(first!.provider)} failed.
          </Text>
        ) : null}
      </Card>

      <View style={s.sectionHead}>
        <Text style={s.title}>Models, in order</Text>
        <Text style={s.help}>Top to bottom. Use the arrows to change who goes first.</Text>
      </View>

      <View>
        {list.map((p, i) => {
          const isFirst = p === first;
          const bad = p.enabled && failing(p);
          const badge = !p.enabled ? 'Off' : bad ? 'Failing' : isFirst ? 'Primary' : `Backup ${backups.indexOf(p) + 1}`;
          return (
            <View key={p.id}>
              {i > 0 ? (
                <View style={s.link}>
                  <View style={s.linkLine} />
                  <Text style={s.linkText}>if it fails</Text>
                </View>
              ) : null}
              <Card style={[s.item, isFirst && s.itemFirst, bad && s.itemBad, !p.enabled && s.itemOff]}>
                <View style={s.line}>
                  <View style={[s.avatar, isFirst && s.avatarFirst]}>
                    <Text style={[s.avatarText, isFirst && s.avatarTextFirst]}>{label(p.provider)[0]}</Text>
                  </View>
                  <View style={s.body}>
                    <View style={s.titleRow}>
                      <Text style={[s.name, !p.enabled && s.dim]}>{label(p.provider)}</Text>
                      <Badge label={badge} tone={!p.enabled ? 'neutral' : bad ? 'danger' : isFirst ? 'success' : 'info'} />
                    </View>
                    <Text style={s.model} numberOfLines={1}>{p.model}</Text>
                    <Text style={s.meta}>Key ••••{p.keyHint}</Text>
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
                <View style={s.statusRow}>
                  <View style={[s.dot, { backgroundColor: !p.enabled ? colors.offBg : bad ? colors.dangerFill : p.lastOkAt ? colors.brand500 : colors.borderStrong }]} />
                  <Text style={[s.state, bad && s.fault]} numberOfLines={3}>
                    {testing === p.id
                      ? 'Testing with a live web search…'
                      : !p.enabled
                        ? 'Off. Skipped when syncing.'
                        : bad
                          ? `Failed ${when(p.lastErrorAt!)}: ${p.lastError}`
                          : p.lastOkAt
                            ? `Working. Last answered ${when(p.lastOkAt)}${p === answered && backups.length ? ' (latest sync)' : ''}`
                            : 'Not checked yet. Press Test, or it is checked on the next sync.'}
                  </Text>
                </View>
                <View style={s.actions}>
                  <IconBtn icon="chevronUp" label={`Move ${label(p.provider)} up`} disabled={busy || i === 0} onPress={() => move(i, -1)} />
                  <IconBtn icon="chevronDown" label={`Move ${label(p.provider)} down`} disabled={busy || i === list.length - 1} onPress={() => move(i, 1)} />
                  <View style={s.grow} />
                  <Button label="Test" variant="outline" size="sm" loading={testing === p.id} disabled={busy || !p.enabled || testing !== null} onPress={() => test(p)} />
                  <Button label="Edit" variant="outline" size="sm" icon="edit" onPress={() => open(p)} />
                </View>
              </Card>
            </View>
          );
        })}
        {!list.length ? (
          <Card><Text style={s.help}>No models yet. Add one with an API key to turn on price sync.</Text></Card>
        ) : null}
      </View>

      <Button
        label={list.length ? '+ Add a backup model' : '+ Add a model'}
        variant="tonal"
        style={s.add}
        onPress={() => open(null)}
      />
      {editing ? dialog() : null}
    </View>
  );
}

const styles = (c: Record<ColorToken, string>) => ({
  page: { gap: 16 },
  hero: { gap: 8, padding: 20 },
  heroWarn: { backgroundColor: c.harvestTint },
  eyebrow: { fontFamily: fonts.sansSemiBold, fontSize: 12, letterSpacing: 0.4, color: c.brandInk },
  heroTitle: { fontFamily: fonts.sansBold, fontSize: 22, lineHeight: 28, color: c.ink },
  flow: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, alignItems: 'center' as const, gap: 8, marginTop: 6 },
  pill: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: c.surfaceCard, borderWidth: 1, borderColor: c.borderSubtle },
  pillFirst: { backgroundColor: c.brand600, borderColor: c.brand600 },
  pillText: { fontFamily: fonts.sansSemiBold, fontSize: 13, color: c.ink },
  pillTextFirst: { color: c.onBrand },
  sectionHead: { gap: 2 },
  title: { fontFamily: fonts.sansBold, fontSize: 17, color: c.ink },
  help: { fontFamily: fonts.sansRegular, fontSize: 13, lineHeight: 18, color: c.inkMuted },
  item: { gap: 12, padding: 16, borderLeftWidth: 4, borderLeftColor: c.borderStrong },
  itemFirst: { borderLeftColor: c.brand600 },
  itemBad: { borderLeftColor: c.dangerFill },
  itemOff: { opacity: 0.8 },
  link: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, paddingLeft: 38, height: 32 },
  linkLine: { width: 2, height: 32, backgroundColor: c.borderStrong },
  linkText: { fontFamily: fonts.sansMedium, fontSize: 12, color: c.inkMuted },
  line: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 },
  avatar: { width: 44, height: 44, borderRadius: 14, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: c.surfaceSunken },
  avatarFirst: { backgroundColor: c.brandTint },
  avatarText: { fontFamily: fonts.sansBold, fontSize: 18, color: c.inkMuted },
  avatarTextFirst: { color: c.brandInk },
  body: { flex: 1, gap: 2 },
  titleRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, flexWrap: 'wrap' as const },
  name: { fontFamily: fonts.sansSemiBold, fontSize: 15, color: c.ink },
  model: { fontFamily: fonts.sansMedium, fontSize: 13, color: c.ink },
  meta: { fontFamily: fonts.sansRegular, fontSize: 12, lineHeight: 16, color: c.inkMuted },
  fault: { fontFamily: fonts.sansMedium, fontSize: 12, lineHeight: 16, color: c.dangerInk },
  dim: { color: c.inkMuted },
  statusRow: { flexDirection: 'row' as const, alignItems: 'flex-start' as const, gap: 8, padding: 10, borderRadius: 10, backgroundColor: c.surfaceSunken },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 4 },
  state: { flex: 1, fontFamily: fonts.sansRegular, fontSize: 12, lineHeight: 17, color: c.inkMuted },
  grow: { flex: 1 },
  add: { alignSelf: 'flex-start' as const },
  iconBtn: { width: 44, height: 44, borderRadius: 12, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: c.surfaceSunken },
  iconBtnPressed: { opacity: 0.7 },
  iconBtnOff: { opacity: 0.35 },
  actions: { flexDirection: 'row' as const, alignItems: 'center' as const, flexWrap: 'wrap' as const, gap: 8 },
  formActions: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const },
  row: { flexDirection: 'row' as const, gap: 8 },
  group: { gap: 8 },
  groupTitle: { fontFamily: fonts.sansSemiBold, fontSize: 13, letterSpacing: 0.3, color: c.inkMuted },
  choices: { gap: 8 },
  choice: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, minHeight: 56, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 14, borderWidth: 1, borderColor: c.borderSubtle, backgroundColor: c.surfaceCard },
  choiceOn: { borderColor: c.brand600, backgroundColor: c.brandTint },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: c.borderStrong, alignItems: 'center' as const, justifyContent: 'center' as const },
  radioOn: { borderColor: c.brand600, backgroundColor: c.brand600 },
  tag: { fontFamily: fonts.sansSemiBold, fontSize: 11, color: c.inkMuted },
  keyCard: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, padding: 14, borderRadius: 14, backgroundColor: c.surfaceSunken },
  keyIcon: { width: 36, height: 36, borderRadius: 12, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: c.brandTint },
});
