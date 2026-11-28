import { useEffect, useState, type JSX } from 'react';
import { resolveAssistantPrefs, type CloudProvider } from '../../../../shared/assistant';
import { useT } from '../../../../shared/i18n/I18nProvider';
import { rt } from '../../../ipc/client';
import { ApiKeyRow, ProviderChoice } from '../settings/KeysSection';
import { logError } from '../shared/controls';
import { navigate } from '../shared/useHashRoute';

export function Step2ApiKey({ mode }: { mode?: 'edit' | undefined }): JSX.Element {
  const t = useT();
  const [provider, setProvider] = useState<CloudProvider>('openai');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    rt.loadPrefs()
      .then((p) => setProvider(resolveAssistantPrefs(p.assistant).provider))
      .catch((e: unknown) => logError('step2', 'loadPrefs', e));
  }, []);

  const chooseProvider = (p: CloudProvider): void => {
    setProvider(p);
    setReady(false);
    rt.setAssistantPrefs({ provider: p }).catch((e: unknown) =>
      logError('step2', 'setAssistantPrefs', e),
    );
  };

  const back = (): void => {
    navigate(mode === 'edit' ? { kind: 'settings', section: 'keys' } : { kind: 'wizard', step: 1 });
  };
  const goNext = (): void => {
    navigate(mode === 'edit' ? { kind: 'settings', section: 'keys' } : { kind: 'wizard', step: 3 });
  };

  return (
    <>
      <div className="setup-step-meta">
        {t('setup.stepLabel', { n: 2, total: 6 })} — {t('setup.key.label')}
      </div>
      <h1 className="setup-heading">
        {t(provider === 'gemini' ? 'setup.key.headingGemini' : 'setup.key.heading')}
      </h1>
      <p className="setup-sub">
        {t(provider === 'gemini' ? 'setup.key.subGemini' : 'setup.key.sub')}
      </p>

      <div className="stack stack--lg">
        <ProviderChoice value={provider} onChange={chooseProvider} />

        <div className="panel">
          <ApiKeyRow key={provider} id={provider} required onSavedChange={setReady} />
        </div>

        {provider === 'openai' && (
          <details className="disclosure">
            <summary>{t('setup.key.howToToggle')}</summary>
            <ol className="disclosure__body steps-list">
              <li>{t('setup.key.howToStep1')}</li>
              <li>{t('setup.key.howToStep2')}</li>
              <li>{t('setup.key.howToStep3')}</li>
            </ol>
          </details>
        )}
      </div>

      <div className="setup-footer">
        <button type="button" className="btn btn-ghost" onClick={back}>
          {t('common.back')}
        </button>
        <button type="button" className="btn btn-primary" onClick={goNext} disabled={!ready}>
          {mode === 'edit' ? t('common.saveAndBack') : t('common.next')}
        </button>
      </div>
    </>
  );
}
