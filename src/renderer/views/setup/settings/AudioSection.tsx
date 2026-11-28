import { useEffect, useState, type JSX } from 'react';
import { RefreshCw } from 'lucide-react';
import { useT } from '../../../../shared/i18n/I18nProvider';
import { rt } from '../../../ipc/client';
import { useStore } from '../../../state/store';
import { bothCablesPresent } from '../shared/cables';
import { CallDeviceNames } from '../shared/CallDeviceNames';
import { Badge, Banner, Card, logError } from '../shared/controls';
import { MeetGuide } from '../shared/MeetGuide';
import { useCallDeviceLabels } from '../shared/useCallDeviceLabels';
import { DeviceField } from '../wizard/Step4Devices';

/**
 * Virtual cables, the four audio devices and the call-app setup on one page. Main pauses
 * call audio while this section is open and re-applies the devices when you leave it.
 */
export function AudioSection(): JSX.Element {
  const t = useT();
  const labels = useCallDeviceLabels();
  const {
    devices,
    selectedMic,
    selectedToMeet,
    selectedFromMeet,
    selectedHeadset,
    setDevices,
    setSelectedMic,
    setSelectedToMeet,
    setSelectedFromMeet,
    setSelectedHeadset,
  } = useStore();
  const [scanning, setScanning] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  const scan = async (): Promise<void> => {
    setScanning(true);
    try {
      setDevices(await rt.listDevices());
      // Main may have re-found a saved device under a new id while listing: show it.
      await useStore.getState().hydrate();
    } catch (e) {
      logError('settings', 'listDevices', e);
    } finally {
      setScanning(false);
    }
  };

  useEffect(() => {
    void scan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cablesOk = devices ? bothCablesPresent(devices) : null;
  const placeholder = t('setup.devices.selectPlaceholder');
  const recommended = t('setup.devices.recommended');

  const toMeetOptions = devices?.cableA?.playback ? [devices.cableA.playback] : [];
  const fromMeetOptions = devices?.cableB?.recording ? [devices.cableB.recording] : [];

  const staleCables =
    Boolean(
      devices?.cableA?.playback &&
      selectedToMeet &&
      selectedToMeet !== devices.cableA.playback.deviceId,
    ) ||
    Boolean(
      devices?.cableB?.recording &&
      selectedFromMeet &&
      selectedFromMeet !== devices.cableB.recording.deviceId,
    );

  return (
    <>
      <Banner tone="info" role="note">
        {t('settings.audio.liveNote')}
      </Banner>

      <Card
        title={t('settings.audio.cables')}
        desc={t('settings.audio.cablesDesc')}
        aside={
          <div className="btn-group">
            {cablesOk === null ? (
              <Badge tone="neutral">{t('setup.cables.detecting')}</Badge>
            ) : (
              <Badge tone={cablesOk ? 'ok' : 'warn'} dot>
                {t(cablesOk ? 'settings.audio.cablesOk' : 'settings.audio.cablesMissing')}
              </Badge>
            )}
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={scanning}
              onClick={(): void => {
                void scan();
              }}
            >
              <RefreshCw
                size={13}
                className={scanning ? 'icon-spin' : undefined}
                aria-hidden="true"
              />
              {t('settings.audio.rescan')}
            </button>
          </div>
        }
      >
        {cablesOk === false ? (
          <ol className="steps-list">
            <li>{t('setup.cables.installStep1')}</li>
            <li>{t('setup.cables.installStep2')}</li>
            <li>{t('setup.cables.installStep3')}</li>
            <li>{t('setup.cables.installStep4')}</li>
          </ol>
        ) : null}
      </Card>

      <Card title={t('settings.audio.devices')} desc={t('settings.audio.devicesDesc')}>
        {staleCables && (
          <Banner
            tone="warning"
            action={
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={(): void => {
                  if (devices?.cableA?.playback)
                    setSelectedToMeet(devices.cableA.playback.deviceId);
                  if (devices?.cableB?.recording)
                    setSelectedFromMeet(devices.cableB.recording.deviceId);
                }}
              >
                {t('setup.devices.useRecommended')}
              </button>
            }
          >
            {t('setup.devices.staleCableWarning')}
          </Banner>
        )}
        <div className="device-grid">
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
            id="dev-headset"
            label={t('setup.devices.headset')}
            hint={t('setup.devices.headsetHint')}
            value={selectedHeadset}
            onChange={setSelectedHeadset}
            options={devices?.outputs ?? []}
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
        </div>
      </Card>

      <Card
        title={t('settings.audio.callApp')}
        desc={t('settings.audio.callAppDesc')}
        aside={
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            aria-expanded={guideOpen}
            onClick={(): void => setGuideOpen((v) => !v)}
          >
            {guideOpen ? t('settings.audio.hideGuide') : t('settings.audio.showGuide')}
          </button>
        }
      >
        <CallDeviceNames
          mic={labels.mic}
          speaker={labels.speaker}
          heading={t('setup.meet.devicesHeading')}
        />
        {guideOpen && (
          <div className="stack">
            <Banner tone="warning" role="note">
              {t('setup.meet.noiseWarning')}
            </Banner>
            <MeetGuide mic={labels.mic} speaker={labels.speaker} />
          </div>
        )}
      </Card>
    </>
  );
}
