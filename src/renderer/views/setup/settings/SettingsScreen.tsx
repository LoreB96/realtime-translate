import { useEffect, useState, type JSX } from 'react';
import {
  AudioLines,
  Captions,
  Cpu,
  Headphones,
  KeyRound,
  Languages,
  LifeBuoy,
  MessageSquareText,
  RotateCcw,
  type LucideIcon,
} from 'lucide-react';
import { resolveAssistantPrefs } from '../../../../shared/assistant';
import { useT } from '../../../../shared/i18n/I18nProvider';
import { rt } from '../../../ipc/client';
import { useStore } from '../../../state/store';
import { useHealthSubscription } from '../../../state/useHealthSubscription';
import { logError } from '../shared/controls';
import { navigate, type SettingsSection } from '../shared/useHashRoute';
import { TroubleshootScreen } from '../troubleshoot/TroubleshootScreen';
import { Step6TestTranslation } from '../wizard/Step6TestTranslation';
import { AudioSection } from './AudioSection';
import { KeysSection } from './KeysSection';
import { LanguagesSection } from './LanguagesSection';
import { ModelsSection } from './ModelsSection';
import { SuggestionsSection, TranscriptionSection } from './assistantSections';

/** Left navigation, grouped. Order inside a group is the order shown. */
const GROUPS: { id: 'general' | 'ai' | 'help'; sections: SettingsSection[] }[] = [
  { id: 'general', sections: ['languages', 'audio', 'test'] },
  { id: 'ai', sections: ['keys', 'models', 'transcription', 'suggestions'] },
  { id: 'help', sections: ['troubleshoot'] },
];

const ICONS: Record<SettingsSection, LucideIcon> = {
  languages: Languages,
  audio: Headphones,
  test: AudioLines,
  keys: KeyRound,
  models: Cpu,
  transcription: Captions,
  suggestions: MessageSquareText,
  troubleshoot: LifeBuoy,
};

function SectionBody({ section }: { section: SettingsSection }): JSX.Element | null {
  switch (section) {
    case 'languages':
      return <LanguagesSection />;
    case 'audio':
      return <AudioSection />;
    case 'test':
      return <Step6TestTranslation mode="edit" />;
    case 'keys':
      return <KeysSection />;
    case 'models':
      return <ModelsSection />;
    case 'transcription':
      return <TranscriptionSection />;
    case 'suggestions':
      return <SuggestionsSection />;
    case 'troubleshoot':
      return <TroubleshootScreen embedded />;
  }
}

/**
 * Settings after the first-run setup: one window, a short grouped list on the left, one
 * section on the right. Every change saves immediately, so there is no Save/Back flow.
 */
export function SettingsScreen({ section }: { section: SettingsSection }): JSX.Element {
  const t = useT();
  useHealthSubscription();
  const health = useStore((s) => s.health);
  const devicesOk = useStore((s) =>
    Boolean(s.selectedMic && s.selectedToMeet && s.selectedFromMeet && s.selectedHeadset),
  );
  const [hasKey, setHasKey] = useState(true);

  useEffect(() => {
    document.title = `Realtime Translate · ${t('settings.title')}`;
  }, [t]);

  useEffect(() => {
    Promise.all([rt.loadPrefs(), rt.hasApiKey(), rt.getProviderKeyHint('gemini')])
      .then(([p, openAi, gemini]) => {
        const provider = resolveAssistantPrefs(p.assistant).provider;
        setHasKey(provider === 'gemini' ? gemini !== undefined : openAi);
      })
      .catch((e: unknown) => logError('settings', 'hasApiKey', e));
  }, [section]);

  /** Sections that need attention get a dot in the navigation. */
  const attention: Partial<Record<SettingsSection, boolean>> = {
    keys: !hasKey,
    audio: !devicesOk,
    troubleshoot: health.issues.length > 0,
  };

  return (
    <div className="setup-shell settings-layout">
      <nav className="settings-nav" aria-label={t('settings.title')}>
        <div className="settings-nav__title">{t('settings.title')}</div>
        {GROUPS.map((g) => (
          <div key={g.id} className="settings-nav__group">
            <div className="settings-nav__group-title">{t(`settings.group.${g.id}`)}</div>
            {g.sections.map((s) => {
              const Icon = ICONS[s];
              return (
                <button
                  key={s}
                  type="button"
                  className={`settings-nav__item${s === section ? ' settings-nav__item--active' : ''}`}
                  aria-current={s === section ? 'page' : undefined}
                  onClick={(): void => navigate({ kind: 'settings', section: s })}
                >
                  <Icon className="settings-nav__icon" size={16} aria-hidden="true" />
                  <span className="settings-nav__label">{t(`settings.nav.${s}`)}</span>
                  {attention[s] && (
                    <span className="settings-nav__dot" aria-label={t('settings.attention')} />
                  )}
                </button>
              );
            })}
          </div>
        ))}
        <div className="settings-nav__footer">
          <button
            type="button"
            className="settings-nav__item settings-nav__item--muted"
            onClick={(): void => navigate({ kind: 'wizard', step: 1 })}
          >
            <RotateCcw className="settings-nav__icon" size={15} aria-hidden="true" />
            <span className="settings-nav__label">{t('settings.wizard')}</span>
          </button>
        </div>
      </nav>

      <main className="settings-main">
        <div className="settings-main__scroll">
          <div className="settings-main__content" key={section}>
            <header className="settings-main__header">
              <h1 className="settings-main__title">{t(`settings.nav.${section}`)}</h1>
              <p className="settings-main__sub">{t(`settings.sub.${section}`)}</p>
            </header>
            <SectionBody section={section} />
          </div>
        </div>
      </main>
    </div>
  );
}
