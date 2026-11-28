import { useCallback, useEffect, useRef, useState, type JSX } from 'react';
import { ExternalLink } from 'lucide-react';
import {
  CLOUD_PROVIDERS,
  MAX_LLM_KEY_CHARS,
  isGeminiHost,
  isOpenAiHost,
  type CloudProvider,
} from '../../../../shared/assistant';
import type { TranslationKey } from '../../../../shared/i18n';
import { useT } from '../../../../shared/i18n/I18nProvider';
import { rt } from '../../../ipc/client';
import { Badge, Banner, Card, ChoiceCards, logError } from '../shared/controls';
import { useAssistantPrefs } from './useAssistantPrefs';

export type KeyId = CloudProvider | 'custom';

interface KeyStatus {
  saved: boolean;
  last4?: string | undefined;
}

interface KeyStore {
  load: () => Promise<KeyStatus>;
  save: (value: string) => Promise<void>;
  clear: () => Promise<void>;
  /** Returns the message key of a format error, if any. */
  validate?: (value: string) => TranslationKey | undefined;
  title: TranslationKey;
  hint: TranslationKey;
  link?: { url: string; label: TranslationKey };
}

const hinted = (last4: string | undefined): KeyStatus => ({ saved: last4 !== undefined, last4 });

const KEY_STORES: Record<KeyId, KeyStore> = {
  openai: {
    load: async () => {
      const [saved, last4] = await Promise.all([rt.hasApiKey(), rt.getApiKeyHint()]);
      return { saved, last4 };
    },
    save: (v) => rt.setApiKey(v),
    clear: () => rt.clearApiKey(),
    // Pasted keys often carry a stray character; OpenAI keys always start with sk-.
    validate: (v) => (v.startsWith('sk-') ? undefined : 'setup.key.invalidPrefix'),
    title: 'settings.keys.openai',
    hint: 'settings.keys.openaiHint',
    link: { url: 'https://platform.openai.com/api-keys', label: 'settings.keys.openaiLink' },
  },
  gemini: {
    load: async () => hinted(await rt.getProviderKeyHint('gemini')),
    save: (v) => rt.setProviderKey('gemini', v),
    clear: () => rt.clearProviderKey('gemini'),
    title: 'settings.keys.gemini',
    hint: 'settings.keys.geminiHint',
    link: { url: 'https://aistudio.google.com/apikey', label: 'settings.keys.geminiLink' },
  },
  custom: {
    load: async () => hinted(await rt.getLlmKeyHint()),
    save: (v) => rt.setLlmKey(v),
    clear: () => rt.clearLlmKey(),
    title: 'settings.keys.custom',
    hint: 'settings.keys.customHint',
  },
};

/**
 * One API key: its state, Replace/Remove when it is saved, an input when it is not.
 * Keys never come back to the renderer, only their last 4 characters.
 */
export function ApiKeyRow({
  id,
  inUse = false,
  required = false,
  onSavedChange,
}: {
  id: KeyId;
  inUse?: boolean;
  required?: boolean;
  onSavedChange?: (saved: boolean) => void;
}): JSX.Element {
  const t = useT();
  const store = KEY_STORES[id];
  const [status, setStatus] = useState<KeyStatus | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  const onSavedRef = useRef(onSavedChange);
  onSavedRef.current = onSavedChange;

  const refresh = useCallback(async (): Promise<void> => {
    const s = await store.load();
    if (!mounted.current) return;
    setStatus(s);
    onSavedRef.current?.(s.saved);
  }, [store]);

  useEffect(() => {
    mounted.current = true;
    refresh().catch((e: unknown) => logError('keys', `load ${id}`, e));
    return (): void => {
      mounted.current = false;
    };
  }, [refresh, id]);

  const save = async (): Promise<void> => {
    const value = draft.trim();
    if (value === '' || value.length > MAX_LLM_KEY_CHARS) return;
    const invalid = store.validate?.(value);
    if (invalid) {
      setError(t(invalid));
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await store.save(value);
      if (!mounted.current) return;
      setDraft('');
      setEditing(false);
      await refresh();
    } catch (e) {
      logError('keys', `save ${id}`, e);
      if (mounted.current) setError(t('setup.key.saveError', { message: (e as Error).message }));
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  const clear = async (): Promise<void> => {
    setError(undefined);
    try {
      await store.clear();
      if (!mounted.current) return;
      setEditing(false);
      await refresh();
    } catch (e) {
      logError('keys', `clear ${id}`, e);
      if (mounted.current) setError(t('assistant.errors.unknown'));
    }
  };

  const saved = status?.saved === true;
  const showInput = status !== null && (!saved || editing);
  const inputId = `api-key-${id}`;
  const titleId = `${inputId}-title`;

  return (
    <div className="key-row">
      <div className="key-row__head">
        <div className="key-row__title">
          <span id={titleId}>{t(store.title)}</span>
          {inUse && <Badge tone="accent">{t('settings.keys.inUse')}</Badge>}
        </div>
        <div className="key-row__status">
          {status !== null &&
            (saved ? (
              <Badge tone="ok" dot>
                {t('settings.keys.saved', { last4: status.last4 ?? '●●●●' })}
              </Badge>
            ) : (
              <Badge tone={required ? 'warn' : 'neutral'} dot>
                {t(required ? 'settings.keys.missing' : 'settings.keys.notSet')}
              </Badge>
            ))}
          {saved && !editing && (
            <div className="btn-group">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={(): void => setEditing(true)}
              >
                {t('settings.keys.replace')}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm btn-danger"
                onClick={(): void => {
                  void clear();
                }}
              >
                {t('settings.keys.remove')}
              </button>
            </div>
          )}
        </div>
      </div>
      <div className="key-row__hint">{t(store.hint)}</div>

      {showInput && (
        <div className="key-row__edit">
          <input
            id={inputId}
            aria-labelledby={titleId}
            className="input input--mono"
            type="password"
            autoComplete="off"
            spellCheck={false}
            maxLength={MAX_LLM_KEY_CHARS}
            placeholder={t('settings.keys.placeholder')}
            value={draft}
            onChange={(e): void => setDraft(e.target.value)}
            onKeyDown={(e): void => {
              if (e.key === 'Enter') void save();
              if (e.key === 'Escape' && saved) setEditing(false);
            }}
          />
          <div className="btn-group">
            <button
              type="button"
              className="btn btn-primary"
              disabled={draft.trim() === '' || busy}
              onClick={(): void => {
                void save();
              }}
            >
              {t('common.save')}
            </button>
            {saved && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={(): void => {
                  setEditing(false);
                  setDraft('');
                  setError(undefined);
                }}
              >
                {t('common.cancel')}
              </button>
            )}
          </div>
        </div>
      )}

      {error !== undefined && (
        <div className="inline-error" role="alert">
          {error}
        </div>
      )}

      {store.link !== undefined && !saved && status !== null && (
        <button
          type="button"
          className="link-btn"
          onClick={(): void => {
            if (store.link) void rt.openExternalUrl(store.link.url);
          }}
        >
          {t(store.link.label)}
          <ExternalLink size={12} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/** OpenAI or Gemini for live translation, transcription and voice. */
export function ProviderChoice({
  value,
  onChange,
}: {
  value: CloudProvider;
  onChange: (provider: CloudProvider) => void;
}): JSX.Element {
  const t = useT();
  return (
    <ChoiceCards
      name="provider"
      label={t('settings.keys.provider')}
      value={value}
      onChange={onChange}
      options={CLOUD_PROVIDERS.map((p) => ({
        value: p,
        title: t(`settings.keys.${p}`),
        desc: t(`settings.keys.${p}Desc`),
      }))}
    />
  );
}

export function KeysSection(): JSX.Element | null {
  const t = useT();
  const { prefs, save, saveFailed } = useAssistantPrefs();
  if (!prefs) return null;

  // The text model can run on another host than the provider: its key is in use too.
  const llmUrl = prefs.llm.baseUrl;
  const llmOpenAi = isOpenAiHost(llmUrl);
  const llmGemini = isGeminiHost(llmUrl);
  const usesOpenAi = prefs.provider === 'openai' || llmOpenAi;
  const usesGemini = prefs.provider === 'gemini' || llmGemini;

  return (
    <>
      {saveFailed && (
        <Banner tone="error" role="alert">
          {t('assistant.errors.unknown')}
        </Banner>
      )}
      <Card title={t('settings.keys.provider')} desc={t('settings.keys.providerDesc')}>
        <ProviderChoice
          value={prefs.provider}
          onChange={(provider): void => {
            void save({ provider });
          }}
        />
      </Card>
      <Card title={t('settings.keys.title')} desc={t('settings.keys.desc')}>
        <ApiKeyRow id="openai" inUse={usesOpenAi} required={usesOpenAi} />
        <ApiKeyRow id="gemini" inUse={usesGemini} required={usesGemini} />
        <ApiKeyRow id="custom" inUse={!llmOpenAi && !llmGemini} />
      </Card>
    </>
  );
}
