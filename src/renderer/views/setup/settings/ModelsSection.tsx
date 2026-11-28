import { useEffect, useState, type JSX, type MutableRefObject } from 'react';
import { KeyRound } from 'lucide-react';
import {
  GEMINI_STT_MODEL,
  GEMINI_TRANSLATE_MODEL,
  GEMINI_TTS_MODEL,
  GEMINI_TTS_VOICES,
  LLM_PRESET_IDS,
  LLM_PRESETS,
  MALE_TTS_VOICES,
  MAX_MODEL_CHARS,
  OPENAI_TRANSLATE_MODEL,
  REASONING_EFFORTS,
  STT_OPENAI_MODELS,
  isGeminiHost,
  isLoopbackHost,
  isOpenAiHost,
  isReasoningEffort,
  isValidBaseUrl,
  providerLabel,
  type AssistantErrorCode,
  type AssistantPrefs,
  type AssistantPrefsPatch,
  type LlmPreset,
} from '../../../../shared/assistant';
import { useT } from '../../../../shared/i18n/I18nProvider';
import { rt } from '../../../ipc/client';
import { Banner, Card, FieldRow, ModelTag, logError } from '../shared/controls';
import { navigate } from '../shared/useHashRoute';
import { useAssistantPrefs } from './useAssistantPrefs';

type TestRun =
  | { kind: 'idle' }
  | { kind: 'running' }
  | { kind: 'ok'; ms: number }
  | { kind: 'error'; code: AssistantErrorCode };

type ModelsRun =
  | { kind: 'idle' }
  | { kind: 'running' }
  | { kind: 'done'; models: string[] }
  | { kind: 'empty' }
  | { kind: 'failed' };

const MODELS_DATALIST_ID = 'llm-models';

/** Options of a <select>: the known values plus the current one when it is not among them. */
function withCurrent(values: readonly string[], current: string): string[] {
  return values.includes(current) ? [...values] : [current, ...values];
}

/** The model used by each service: fixed by the provider or chosen here. */
export function ModelsSection(): JSX.Element | null {
  const t = useT();
  const { prefs, save, settled, saveFailed, mounted } = useAssistantPrefs();
  if (!prefs) return null;
  const gemini = prefs.provider === 'gemini';
  const fixed = t('settings.models.fixed', { provider: providerLabel(prefs.provider) });
  const voiceLabel = (v: string): string =>
    v === 'cedar' || v === 'Charon' ? `${v} (${t('settings.models.recommended')})` : v;

  return (
    <>
      {saveFailed && (
        <Banner tone="error" role="alert">
          {t('assistant.errors.unknown')}
        </Banner>
      )}

      <Card title={t('settings.models.translate')} desc={t('settings.models.translateDesc')}>
        <FieldRow
          label={t('settings.models.model')}
          hint={fixed}
          control={
            <ModelTag>
              {gemini ? GEMINI_TRANSLATE_MODEL.replace(/^models\//, '') : OPENAI_TRANSLATE_MODEL}
            </ModelTag>
          }
        />
      </Card>

      <Card title={t('settings.models.transcribe')} desc={t('settings.models.transcribeDesc')}>
        {gemini ? (
          <FieldRow
            label={t('settings.models.model')}
            hint={`${fixed} · ${t('assistant.stt.costGemini')}`}
            control={<ModelTag>{GEMINI_STT_MODEL}</ModelTag>}
          />
        ) : (
          <FieldRow
            label={t('settings.models.model')}
            htmlFor="model-stt"
            hint={t('assistant.stt.costOpenai')}
            control={
              <select
                id="model-stt"
                className="input select"
                value={prefs.sttOpenAiModel}
                onChange={(e): void => {
                  void save({ sttOpenAiModel: e.target.value });
                }}
              >
                {withCurrent(STT_OPENAI_MODELS, prefs.sttOpenAiModel).map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            }
          />
        )}
      </Card>

      <LlmCard prefs={prefs} save={save} settled={settled} mounted={mounted} />

      <Card title={t('settings.models.voice')} desc={t('settings.models.voiceDesc')}>
        <FieldRow
          label={t('settings.models.voiceName')}
          htmlFor="model-voice"
          hint={t(gemini ? 'assistant.tts.costGemini' : 'assistant.tts.cost')}
          control={
            <select
              id="model-voice"
              className="input select"
              value={gemini ? prefs.ttsGeminiVoice : prefs.ttsVoice}
              onChange={(e): void => {
                void save(
                  gemini ? { ttsGeminiVoice: e.target.value } : { ttsVoice: e.target.value },
                );
              }}
            >
              {(gemini
                ? withCurrent(GEMINI_TTS_VOICES, prefs.ttsGeminiVoice)
                : withCurrent(MALE_TTS_VOICES, prefs.ttsVoice)
              ).map((v) => (
                <option key={v} value={v}>
                  {voiceLabel(v)}
                </option>
              ))}
            </select>
          }
        />
        <FieldRow
          label={t('settings.models.model')}
          hint={fixed}
          control={<ModelTag>{gemini ? GEMINI_TTS_MODEL : prefs.ttsModel}</ModelTag>}
        />
      </Card>
    </>
  );
}

/** The text model (typed messages, their speech when not translating, suggestions). */
function LlmCard({
  prefs,
  save,
  settled,
  mounted,
}: {
  prefs: AssistantPrefs;
  save: (patch: AssistantPrefsPatch) => Promise<void>;
  settled: () => Promise<unknown>;
  mounted: MutableRefObject<boolean>;
}): JSX.Element {
  const t = useT();
  const { llm } = prefs;
  const [baseUrlDraft, setBaseUrlDraft] = useState(llm.baseUrl);
  const [modelDraft, setModelDraft] = useState(llm.model);
  const [models, setModels] = useState<ModelsRun>({ kind: 'idle' });
  const [test, setTest] = useState<TestRun>({ kind: 'idle' });

  // Keep the text drafts in step with the saved values (preset switch, pushes from main).
  useEffect(() => setBaseUrlDraft(llm.baseUrl), [llm.baseUrl]);
  useEffect(() => setModelDraft(llm.model), [llm.model]);

  const draftUrl = baseUrlDraft.trim();
  const draftUrlValid = draftUrl === '' || isValidBaseUrl(draftUrl);
  const shownUrl = draftUrlValid && draftUrl !== '' ? draftUrl : llm.baseUrl;
  const insecure =
    shownUrl.startsWith('http:') && isValidBaseUrl(shownUrl) && !isLoopbackHost(shownUrl);
  let keyText = t('settings.models.keyCustom');
  if (isOpenAiHost(llm.baseUrl)) keyText = t('settings.models.keyOpenai');
  else if (isGeminiHost(llm.baseUrl)) keyText = t('settings.models.keyGemini');

  const choosePreset = (preset: LlmPreset): void => {
    if (preset === llm.preset) return;
    setModels({ kind: 'idle' });
    setTest({ kind: 'idle' });
    // 'custom' keeps the current URL/model; the others fill them from the preset.
    void save(
      preset === 'custom' ? { llm: { preset } } : { llm: { preset, ...LLM_PRESETS[preset] } },
    );
  };

  const commitBaseUrl = (): void => {
    const v = baseUrlDraft.trim();
    if (v === llm.baseUrl || !isValidBaseUrl(v)) return;
    setModels({ kind: 'idle' });
    setTest({ kind: 'idle' });
    void save({ llm: { baseUrl: v } });
  };

  const commitModel = (): void => {
    const v = modelDraft.trim();
    if (v === llm.model || v.length > MAX_MODEL_CHARS) return;
    setTest({ kind: 'idle' });
    void save({ llm: { model: v } });
  };

  const loadModels = async (): Promise<void> => {
    setModels({ kind: 'running' });
    await settled();
    try {
      const r = await rt.listLlmModels();
      if (!mounted.current) return;
      if (!r.ok) setModels({ kind: 'failed' });
      else setModels(r.models.length > 0 ? { kind: 'done', models: r.models } : { kind: 'empty' });
    } catch (e) {
      logError('settings', 'listLlmModels', e);
      if (mounted.current) setModels({ kind: 'failed' });
    }
  };

  const runTest = async (): Promise<void> => {
    setTest({ kind: 'running' });
    await settled();
    try {
      const r = await rt.testLlm();
      if (!mounted.current) return;
      setTest(r.ok ? { kind: 'ok', ms: r.ms } : { kind: 'error', code: r.code });
    } catch (e) {
      logError('settings', 'testLlm', e);
      if (mounted.current) setTest({ kind: 'error', code: 'unknown' });
    }
  };

  const showOllamaHint =
    llm.preset === 'ollama' &&
    test.kind === 'error' &&
    (test.code === 'llm-unreachable' || test.code === 'llm-model-missing');

  return (
    <Card title={t('settings.models.llm')} desc={t('settings.models.llmDesc')}>
      <FieldRow label={t('settings.models.service')} hint={t('assistant.llm.cost')} stacked>
        <div className="segmented" role="group" aria-label={t('settings.models.service')}>
          {LLM_PRESET_IDS.map((preset) => (
            <button
              key={preset}
              type="button"
              className={`segmented__btn${llm.preset === preset ? ' segmented__btn--active' : ''}`}
              aria-pressed={llm.preset === preset}
              onClick={(): void => choosePreset(preset)}
            >
              {t(`assistant.llm.${preset}`)}
            </button>
          ))}
        </div>
      </FieldRow>

      <FieldRow label={t('settings.models.model')} htmlFor="llm-model" stacked>
        <div className="input-group">
          <input
            id="llm-model"
            className="input input--mono"
            type="text"
            spellCheck={false}
            maxLength={MAX_MODEL_CHARS}
            list={MODELS_DATALIST_ID}
            value={modelDraft}
            onChange={(e): void => setModelDraft(e.target.value)}
            onBlur={commitModel}
            onKeyDown={(e): void => {
              if (e.key === 'Enter') commitModel();
            }}
          />
          <button
            type="button"
            className="btn btn-secondary"
            disabled={models.kind === 'running'}
            onClick={(): void => {
              void loadModels();
            }}
          >
            {t('assistant.llm.loadModels')}
          </button>
        </div>
        <datalist id={MODELS_DATALIST_ID}>
          {models.kind === 'done' && models.models.map((m) => <option key={m} value={m} />)}
        </datalist>
        {models.kind === 'empty' && (
          <div className="field-hint">{t('assistant.llm.modelsEmpty')}</div>
        )}
        {models.kind === 'failed' && (
          <div className="inline-error">{t('assistant.llm.modelsFailed')}</div>
        )}
      </FieldRow>

      <FieldRow
        label={t('settings.models.key')}
        hint={keyText}
        control={
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={(): void => navigate({ kind: 'settings', section: 'keys' })}
          >
            <KeyRound size={14} aria-hidden="true" />
            {t('settings.models.manageKeys')}
          </button>
        }
      />

      <FieldRow
        label={t('settings.models.connection')}
        hint={
          test.kind === 'ok' ? (
            <span className="inline-ok" role="status">
              ✓ {t('assistant.llm.testOk', { ms: test.ms })}
            </span>
          ) : test.kind === 'error' ? (
            <span className="inline-error" role="alert">
              {t(`assistant.errors.${test.code}`)}
            </span>
          ) : undefined
        }
        control={
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={test.kind === 'running'}
            onClick={(): void => {
              void runTest();
            }}
          >
            {test.kind === 'running' && <span className="spinner" aria-hidden="true" />}
            {t('assistant.llm.test')}
          </button>
        }
      >
        {showOllamaHint && (
          <Banner tone="info">
            {t('assistant.llm.hintOllama', { model: llm.model || LLM_PRESETS.ollama.model })}
          </Banner>
        )}
      </FieldRow>

      {/* Server address and reasoning: rarely changed, so out of the way. */}
      <details className="disclosure" open={llm.preset === 'custom'}>
        <summary>{t('settings.models.advanced')}</summary>
        <div className="disclosure__body">
          <FieldRow label={t('assistant.llm.baseUrl')} htmlFor="llm-base-url" stacked>
            <input
              id="llm-base-url"
              className={`input input--mono${draftUrlValid ? '' : ' input--invalid'}`}
              type="url"
              spellCheck={false}
              value={baseUrlDraft}
              aria-invalid={!draftUrlValid}
              onChange={(e): void => setBaseUrlDraft(e.target.value)}
              onBlur={commitBaseUrl}
              onKeyDown={(e): void => {
                if (e.key === 'Enter') commitBaseUrl();
              }}
            />
            {insecure && (
              <Banner tone="warning" role="alert">
                {t('assistant.llm.insecureWarn')}
              </Banner>
            )}
          </FieldRow>
          <FieldRow
            label={t('assistant.llm.reasoning')}
            htmlFor="llm-reasoning"
            hint={t('assistant.llm.reasoningHint')}
            control={
              <select
                id="llm-reasoning"
                className="input select"
                value={llm.reasoningEffort}
                onChange={(e): void => {
                  const v = e.target.value;
                  if (isReasoningEffort(v)) void save({ llm: { reasoningEffort: v } });
                }}
              >
                {REASONING_EFFORTS.map((r) => (
                  <option key={r || 'default'} value={r}>
                    {r === '' ? t('assistant.llm.reasoningDefault') : r}
                  </option>
                ))}
              </select>
            }
          />
        </div>
      </details>
    </Card>
  );
}
