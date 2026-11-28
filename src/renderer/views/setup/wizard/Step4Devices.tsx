import { useEffect, type JSX } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import { useStore } from '../../../state/store';
import { Banner } from '../shared/controls';
import { useT } from '../../../../shared/i18n/I18nProvider';
import { rt } from '../../../ipc/client';
import { navigate } from '../shared/useHashRoute';
import { LANGUAGES, type LanguageCode } from '../../../../shared/languages';

export function Step4Devices({ mode }: { mode?: 'edit' | undefined }): JSX.Element {
  const t = useT();
  const {
    devices,
    sourceLang,
    targetLang,
    selectedMic,
    selectedToMeet,
    selectedFromMeet,
    selectedHeadset,
    setDevices,
    setSourceLang,
    setTargetLang,
    setSelectedMic,
    setSelectedToMeet,
    setSelectedFromMeet,
    setSelectedHeadset,
  } = useStore();

  useEffect(() => {
    rt.listDevices()
      .then((d) => {
        setDevices(d);
        setSelectedToMeet(d.cableA?.playback?.deviceId ?? '');
        setSelectedFromMeet(d.cableB?.recording?.deviceId ?? '');
      })
      .catch((e: unknown) => {
        // eslint-disable-next-line no-console
        console.error('[step4] listDevices failed', e);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const allFilled = Boolean(
    selectedMic &&
    selectedHeadset &&
    selectedToMeet &&
    selectedFromMeet &&
    selectedToMeet === devices?.cableA?.playback?.deviceId &&
    selectedFromMeet === devices?.cableB?.recording?.deviceId,
  );

  const back = (): void => {
    navigate(
      mode === 'edit' ? { kind: 'settings', section: 'audio' } : { kind: 'wizard', step: 3 },
    );
  };
  const proceed = (): void => {
    navigate(
      mode === 'edit' ? { kind: 'settings', section: 'audio' } : { kind: 'wizard', step: 5 },
    );
  };

  const placeholder = t('setup.devices.selectPlaceholder');
  const recommended = t('setup.devices.recommended');

  const toMeetOptions = devices?.cableA?.playback ? [devices.cableA.playback] : [];
  const fromMeetOptions = devices?.cableB?.recording ? [devices.cableB.recording] : [];

  const cableAMismatch = Boolean(
    devices?.cableA?.playback &&
    selectedToMeet &&
    selectedToMeet !== devices.cableA.playback.deviceId,
  );
  const cableBMismatch = Boolean(
    devices?.cableB?.recording &&
    selectedFromMeet &&
    selectedFromMeet !== devices.cableB.recording.deviceId,
  );
  const showStaleBanner = cableAMismatch || cableBMismatch;

  const useRecommendedCables = (): void => {
    if (devices?.cableA?.playback) setSelectedToMeet(devices.cableA.playback.deviceId);
    if (devices?.cableB?.recording) setSelectedFromMeet(devices.cableB.recording.deviceId);
  };

  return (
    <>
      <div className="setup-step-meta">
        {t('setup.stepLabel', { n: 4, total: 6 })} — {t('setup.devices.label')}
      </div>
      <h1 className="setup-heading">{t('setup.devices.heading')}</h1>
      <p className="setup-sub">{t('setup.devices.sub')}</p>

      {showStaleBanner && (
        <Banner
          tone="warning"
          action={
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={useRecommendedCables}
            >
              {t('setup.devices.useRecommended')}
            </button>
          }
        >
          {t('setup.devices.staleCableWarning')}
        </Banner>
      )}

      <div className="panel stack stack--lg">
        <DeviceField
          id="dev-mic"
          label={t('setup.devices.mic')}
          hint={t('setup.devices.micHint')}
          value={selectedMic}
          onChange={setSelectedMic}
          options={devices?.inputs ?? []}
          placeholder={placeholder}
        />
        <DeviceField
          id="dev-to-meet"
          label={t('setup.devices.toMeet')}
          hint={t('setup.devices.toMeetHint')}
          value={selectedToMeet}
          onChange={setSelectedToMeet}
          options={toMeetOptions}
          placeholder={placeholder}
          recommendedId={devices?.cableA?.playback?.deviceId}
          recommendedLabel={recommended}
        />
        <DeviceField
          id="dev-from-meet"
          label={t('setup.devices.fromMeet')}
          hint={t('setup.devices.fromMeetHint')}
          value={selectedFromMeet}
          onChange={setSelectedFromMeet}
          options={fromMeetOptions}
          placeholder={placeholder}
          recommendedId={devices?.cableB?.recording?.deviceId}
          recommendedLabel={recommended}
        />
        <DeviceField
          id="dev-headset"
          label={t('setup.devices.headset')}
          hint={t('setup.devices.headsetHint')}
          value={selectedHeadset}
          onChange={setSelectedHeadset}
          options={devices?.outputs ?? []}
          placeholder={placeholder}
        />

        <div className="device-field">
          <span className="field-label">{t('setup.devices.languagesLabel')}</span>
          <div className="lang-pair lang-pair--inline">
            <select
              className="input select"
              aria-label={t('settings.languages.you')}
              value={sourceLang}
              onChange={(e): void => setSourceLang(e.target.value as LanguageCode)}
            >
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
            <ArrowLeftRight className="lang-pair__icon" size={16} aria-hidden="true" />
            <select
              className="input select"
              aria-label={t('settings.languages.them')}
              value={targetLang}
              onChange={(e): void => setTargetLang(e.target.value as LanguageCode)}
            >
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <div className="setup-footer">
        <button className="btn btn-ghost" onClick={back}>
          {t('common.back')}
        </button>
        <button className="btn btn-primary" disabled={!allFilled} onClick={proceed}>
          {mode === 'edit' ? t('common.saveAndBack') : t('common.next')}
        </button>
      </div>
    </>
  );
}

export function DeviceField({
  id,
  label,
  hint,
  value,
  onChange,
  options,
  placeholder,
  recommendedId,
  recommendedLabel,
}: {
  id: string;
  label: string;
  hint?: string;
  value: string | undefined;
  onChange: (id: string) => void;
  options: { deviceId: string; label: string }[];
  placeholder: string;
  recommendedId?: string | undefined;
  recommendedLabel?: string | undefined;
}): JSX.Element {
  const recommendedOption = recommendedId
    ? options.find((o) => o.deviceId === recommendedId)
    : undefined;
  return (
    <div className="device-field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      {hint && <div className="field-hint">{hint}</div>}
      <select
        id={id}
        className="input select"
        value={value ?? ''}
        onChange={(e): void => onChange(e.target.value)}
      >
        <option value="">{placeholder}</option>
        {recommendedOption && (
          <option value={recommendedOption.deviceId}>
            {recommendedOption.label} {recommendedLabel ?? ''}
          </option>
        )}
        {options
          .filter((o) => o.deviceId !== recommendedId)
          .map((d) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label}
            </option>
          ))}
      </select>
    </div>
  );
}
