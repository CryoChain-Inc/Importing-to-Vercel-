import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { Button, Card, ChoiceChips, Input } from '../../../components/common';
import { Banner } from '../../../components/feedback';
import {
  fetchPriceSyncSettings,
  savePriceSyncSettings,
  type AiProvider,
  type PriceSyncSettings as Settings,
} from '../../../services/ops.service';
import { fonts, useThemedStyles, type ColorToken } from '../../../theme';
import { useAction } from './useAction';

const PROVIDERS: Record<string, { id: AiProvider; model: string }> = {
  Gemini: { id: 'gemini', model: 'gemini-3.8-flash' },
  OpenAI: { id: 'openai', model: 'gpt-4.1-mini' },
  Anthropic: { id: 'anthropic', model: 'claude-sonnet-5-5' },
  Groq: { id: 'groq', model: 'groq/compound' },
  OpenRouter: { id: 'openrouter', model: 'openai/gpt-4.1-mini' },
};
const label = (id: AiProvider) => Object.keys(PROVIDERS).find((k) => PROVIDERS[k].id === id)!;

/** Which AI the weekly and manual price sync uses. The API key is write-only: it is never shown again after saving. */
export function PriceSyncSettings() {
  const s = useThemedStyles(styles);
  const [cur, setCur] = useState<Settings | null>(null);
  const [provider, setProvider] = useState<AiProvider>('gemini');
  const [model, setModel] = useState('');
  const [key, setKey] = useState('');
  const [saved, setSaved] = useState(false);
  const [editing, setEditing] = useState(false);
  const load = async () => {
    const r = await fetchPriceSyncSettings();
    setCur(r);
    setProvider(r.provider);
    setModel(r.model);
    setKey('');
    setEditing(false);
  };
  const { busy, error, run } = useAction(load);
  useEffect(() => {
    run(async () => undefined);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!cur) return error ? <Banner text={error} /> : null;
  const ok = model.trim().length >= 2 && (cur.keySet || key.trim() !== '');
  const dirty = provider !== cur.provider || model.trim() !== cur.model || key.trim() !== '';

  return (
    <Card style={s.card}>
      <Text style={s.title}>Price sync AI</Text>
      <Text style={s.help}>
        Used by the weekly Monday update and “Update from market”. The model needs web search.
      </Text>
      {error ? <Banner text={error} /> : null}
      {saved ? <Banner tone="info" text="Price sync settings saved." /> : null}
      <Banner
        tone={cur.keySet ? 'info' : 'danger'}
        text={
          cur.keySet
            ? `API key saved for ${label(cur.provider)} (${cur.model}).`
            : 'No API key saved. Price sync will not work until you add one.'
        }
      />
      <ChoiceChips
        label="Provider"
        options={Object.keys(PROVIDERS)}
        value={label(provider)}
        onChange={(l) => {
          setSaved(false);
          setProvider(PROVIDERS[l].id);
          setModel(PROVIDERS[l].model);
        }}
      />
      <Input
        label="Model"
        value={model}
        onChangeText={(v) => {
          setSaved(false);
          setModel(v);
        }}
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={80}
      />
      {cur.keySet && !editing ? (
        <View style={s.saved}>
          <View style={s.savedText}>
            <Text style={s.savedLabel}>API key</Text>
            <Text style={s.savedValue}>••••••••••••  Saved</Text>
          </View>
          <Button label="Edit" variant="outline" size="sm" onPress={() => setEditing(true)} />
        </View>
      ) : (
        <View style={s.field}>
          <Input
            label="API key"
            value={key}
            onChangeText={(v) => {
              setSaved(false);
              setKey(v);
            }}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="Paste the provider API key"
            hint={
              cur.keySet
                ? 'Enter a new key to replace the saved one. The saved key is never shown.'
                : "Stored encrypted. It can't be viewed again, only replaced."
            }
          />
          {cur.keySet ? (
            <Button
              label="Cancel"
              variant="ghost"
              size="sm"
              onPress={() => {
                setKey('');
                setEditing(false);
              }}
            />
          ) : null}
        </View>
      )}
      <View style={s.actions}>
        <Button
          label="Save"
          loading={busy}
          disabled={!ok || !dirty}
          onPress={() =>
            run(async () => {
              await savePriceSyncSettings(provider, model.trim(), key.trim());
              await load();
              setSaved(true);
            })
          }
        />
      </View>
    </Card>
  );
}

const styles = (c: Record<ColorToken, string>) => ({
  card: { gap: 14, padding: 16 },
  title: { fontFamily: fonts.sansBold, fontSize: 17, color: c.ink },
  help: { fontFamily: fonts.sansRegular, fontSize: 13, lineHeight: 18, color: c.inkMuted },
  field: { gap: 6 },
  saved: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    minHeight: 60,
    borderRadius: 18,
    paddingHorizontal: 16,
    backgroundColor: c.fieldBg,
  },
  savedText: { gap: 2 },
  savedLabel: { fontFamily: fonts.sansMedium, fontSize: 12, color: c.inkMuted },
  savedValue: { fontFamily: fonts.sansMedium, fontSize: 15, color: c.ink },
  actions: { flexDirection: 'row' as const, justifyContent: 'flex-end' as const },
});
