import { useEffect, useState, type JSX } from 'react';
import { useT } from '../../../../shared/i18n/I18nProvider';
import { rt } from '../../../ipc/client';
import { navigate } from '../shared/useHashRoute';
import { bothCablesPresent } from '../shared/cables';
import { Banner } from '../shared/controls';

export function Step3Cables({ mode }: { mode?: 'edit' | undefined }): JSX.Element {
  const t = useT();
  const [detected, setDetected] = useState<boolean | null>(null);
  const [toast, setToast] = useState<string | undefined>();
  const [howToOpen, setHowToOpen] = useState(false);

  useEffect(() => {
    rt.listDevices()
      .then((inv) => setDetected(bothCablesPresent(inv)))
      .catch((e: unknown) => {
        // eslint-disable-next-line no-console
        console.error('[step3] listDevices failed', e);
        setDetected(false); // surface as missing rather than wedging on null
      });
  }, []);

  const onRescan = async (): Promise<void> => {
    setToast(undefined);
    try {
      const inv = await rt.listDevices();
      const ok = bothCablesPresent(inv);
      setDetected(ok);
      if (!ok) setToast(t('setup.cables.rescanFailToast'));
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error('[step3] rescan failed', e);
      setDetected(false);
      setToast(t('setup.cables.rescanFailToast'));
    }
  };

  const proceed = (): void => {
    navigate(
      mode === 'edit' ? { kind: 'settings', section: 'audio' } : { kind: 'wizard', step: 4 },
    );
  };
  const back = (): void => {
    navigate(
      mode === 'edit' ? { kind: 'settings', section: 'audio' } : { kind: 'wizard', step: 2 },
    );
  };

  if (detected === null) {
    return (
      <div className="setup-loading" role="status">
        <span className="spinner" aria-hidden="true" />
        {t('setup.cables.detecting')}
      </div>
    );
  }

  return (
    <>
      <div className="setup-step-meta">
        {t('setup.stepLabel', { n: 3, total: 6 })} — {t('setup.cables.label')}
      </div>
      {detected ? (
        <>
          <h1 className="setup-heading">{t('setup.cables.detectedHeading')}</h1>
          <p className="setup-sub">{t('setup.cables.detectedSub')}</p>
        </>
      ) : (
        <>
          <h1 className="setup-heading">{t('setup.cables.missingHeading')}</h1>
          <p className="setup-sub">{t('setup.cables.missingSub')}</p>
          <div className="stack stack--lg">
            <div className="btn-group">
              <button
                type="button"
                className="btn btn-primary"
                onClick={(): void => {
                  void rt.openExternalUrl('https://vb-audio.com/Cable/index.htm#DownloadCableAB');
                  setHowToOpen(true);
                }}
              >
                {t('setup.cables.downloadButton')}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={(): void => {
                  void onRescan();
                }}
              >
                {t('setup.cables.rescanButton')}
              </button>
            </div>
            {toast && (
              <Banner tone="warning" role="alert">
                {toast}
              </Banner>
            )}

            <details
              className="disclosure"
              open={howToOpen}
              onToggle={(e): void => setHowToOpen((e.currentTarget as HTMLDetailsElement).open)}
            >
              <summary>{t('setup.cables.howToToggle')}</summary>
              <ol className="disclosure__body steps-list">
                <li>{t('setup.cables.installStep1')}</li>
                <li>{t('setup.cables.installStep2')}</li>
                <li>{t('setup.cables.installStep3')}</li>
                <li>{t('setup.cables.installStep4')}</li>
              </ol>
            </details>
          </div>
        </>
      )}

      <div className="setup-footer">
        <button type="button" className="btn btn-ghost" onClick={back}>
          {t('common.back')}
        </button>
        <button type="button" className="btn btn-primary" disabled={!detected} onClick={proceed}>
          {mode === 'edit' ? t('common.saveAndBack') : t('common.next')}
        </button>
      </div>
    </>
  );
}
