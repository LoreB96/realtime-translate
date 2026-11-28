import { useEffect, useState, type JSX } from 'react';
import { ExternalLink } from 'lucide-react';
import { providerLabel, type SttStatus } from '../../../../shared/assistant';
import { useT } from '../../../../shared/i18n/I18nProvider';
import { rt } from '../../../ipc/client';
import { Badge, Banner, Card, FieldRow, ToggleRow, logError, type Tone } from '../shared/controls';
import { useAssistantPrefs } from './useAssistantPrefs';

const STT_TONE: Record<SttStatus['state'], Tone> = {
  off: 'neutral',
  listening: 'ok',
  error: 'error',
};

export function TranscriptionSection(): JSX.Element | null {
  const t = useT();
  const { prefs, save, saveFailed, mounted } = useAssistantPrefs();
  const [stt, setStt] = useState<SttStatus | null>(null);

  useEffect(() => {
    let gotPush = false;
    const off = rt.onSttStatus((s) => {
      gotPush = true;
      setStt(s);
    });
    rt.getSttStatus()
      .then((s) => {
        if (mounted.current && !gotPush) setStt(s);
      })
      .catch((e: unknown) => logError('settings', 'getSttStatus', e));
    return off;
  }, [mounted]);

  if (!prefs) return null;
  const sttState = stt?.state ?? 'off';
  const sttError = stt?.state === 'error' ? stt.errorCode : undefined;

  return (
    <>
      {saveFailed && (
        <Banner tone="error" role="alert">
          {t('assistant.errors.unknown')}
        </Banner>
      )}

      <Card
        title={t('settings.transcription.live')}
        desc={t('settings.transcription.liveDesc')}
        aside={
          <Badge tone={STT_TONE[sttState]} dot>
            {t(`assistant.stt.state.${sttState}`)}
          </Badge>
        }
      >
        <ToggleRow
          label={t('assistant.stt.engine')}
          hint={t('settings.transcription.engineHint', { provider: providerLabel(prefs.provider) })}
          checked={prefs.sttEngine !== 'off'}
          onChange={(on): void => {
            void save({ sttEngine: on ? prefs.provider : 'off' });
          }}
        >
          {sttError && (
            <Banner
              tone="error"
              role="alert"
              action={
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={(): void => {
                    rt.retryStt().catch((e: unknown) => logError('settings', 'retryStt', e));
                  }}
                >
                  {t('assistant.stt.retry')}
                </button>
              }
            >
              {t(`assistant.errors.${sttError}`)}
            </Banner>
          )}
        </ToggleRow>
        <ToggleRow
          label={t('assistant.stt.inputTranscript')}
          hint={t('assistant.stt.inputTranscriptHint')}
          checked={prefs.translateInputTranscript}
          onChange={(v): void => {
            void save({ translateInputTranscript: v });
          }}
        />
        <ToggleRow
          label={t('assistant.stt.theirSpeech')}
          hint={t('assistant.stt.theirSpeechHint')}
          checked={prefs.translateTheirSpeech}
          onChange={(v): void => {
            void save({ translateTheirSpeech: v });
          }}
        />
      </Card>

      <Card
        title={t('settings.transcription.window')}
        desc={t('settings.transcription.windowDesc')}
      >
        <ToggleRow
          label={t('assistant.stt.openOnLaunch')}
          checked={prefs.transcriptOpenOnLaunch}
          onChange={(v): void => {
            void save({ transcriptOpenOnLaunch: v });
          }}
        />
        <FieldRow
          label={t('settings.transcription.openNowLabel')}
          control={
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={(): void => {
                rt.openTranscriptView().catch((e: unknown) =>
                  logError('settings', 'openTranscriptView', e),
                );
              }}
            >
              {t('assistant.stt.openNow')}
              <ExternalLink size={13} aria-hidden="true" />
            </button>
          }
        />
      </Card>
    </>
  );
}

export function SuggestionsSection(): JSX.Element | null {
  const t = useT();
  const { prefs, save, saveFailed } = useAssistantPrefs();
  if (!prefs) return null;
  return (
    <>
      {saveFailed && (
        <Banner tone="error" role="alert">
          {t('assistant.errors.unknown')}
        </Banner>
      )}

      <Card title={t('settings.suggestions.replies')} desc={t('assistant.suggest.hint')}>
        <ToggleRow
          label={t('assistant.suggest.enabled')}
          checked={prefs.suggestionsEnabled}
          onChange={(v): void => {
            void save({ suggestionsEnabled: v });
          }}
        />
        <ToggleRow
          label={t('assistant.suggest.auto')}
          checked={prefs.autoSuggest}
          disabled={!prefs.suggestionsEnabled}
          onChange={(v): void => {
            void save({ autoSuggest: v });
          }}
        />
      </Card>

      <Card title={t('settings.suggestions.voice')} desc={t('settings.suggestions.voiceDesc')}>
        <ToggleRow
          label={t('assistant.tts.monitor')}
          hint={
            <span className={prefs.ttsMonitor ? 'text-warn' : undefined}>
              {t('assistant.tts.monitorWarn')}
            </span>
          }
          checked={prefs.ttsMonitor}
          onChange={(v): void => {
            void save({ ttsMonitor: v });
          }}
        />
      </Card>
    </>
  );
}
