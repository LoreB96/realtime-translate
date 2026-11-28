import { useEffect, useState, type JSX } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import { SUPPORTED_LOCALES, type Locale } from '../../../../shared/i18n';
import { useT } from '../../../../shared/i18n/I18nProvider';
import { LANGUAGES, type LanguageCode } from '../../../../shared/languages';
import { LOCALE_LABELS } from '../../../components/LanguageDropdown';
import { rt } from '../../../ipc/client';
import { useStore } from '../../../state/store';
import { Card, FieldRow, logError } from '../shared/controls';

/** The two languages of the call and the language of this app. Changes save immediately. */
export function LanguagesSection(): JSX.Element {
  const t = useT();
  const { sourceLang, targetLang, setSourceLang, setTargetLang } = useStore();
  const [locale, setLocale] = useState<Locale | undefined>();

  useEffect(() => {
    rt.resolveLocale()
      .then(setLocale)
      .catch((e: unknown) => logError('settings', 'resolveLocale', e));
  }, []);

  const options = LANGUAGES.map((l) => (
    <option key={l.code} value={l.code}>
      {l.label}
    </option>
  ));

  return (
    <>
      <Card title={t('settings.languages.call')} desc={t('settings.languages.callDesc')}>
        <div className="lang-pair">
          <div className="lang-pair__field">
            <label className="field-label" htmlFor="lang-you">
              {t('settings.languages.you')}
            </label>
            <select
              id="lang-you"
              className="input select"
              value={sourceLang}
              onChange={(e): void => setSourceLang(e.target.value as LanguageCode)}
            >
              {options}
            </select>
          </div>
          <ArrowLeftRight className="lang-pair__icon" size={16} aria-hidden="true" />
          <div className="lang-pair__field">
            <label className="field-label" htmlFor="lang-them">
              {t('settings.languages.them')}
            </label>
            <select
              id="lang-them"
              className="input select"
              value={targetLang}
              onChange={(e): void => setTargetLang(e.target.value as LanguageCode)}
            >
              {options}
            </select>
          </div>
        </div>
      </Card>

      <Card title={t('settings.languages.ui')}>
        <FieldRow
          label={t('settings.languages.uiLabel')}
          htmlFor="ui-locale"
          hint={t('settings.languages.uiHint')}
          control={
            <select
              id="ui-locale"
              className="input select"
              value={locale ?? ''}
              disabled={locale === undefined}
              onChange={(e): void => {
                const next = e.target.value as Locale;
                // Wait for the prefs write before reloading, or the reload reads the old value.
                rt.saveUiLanguage(next)
                  .then(() => window.location.reload())
                  .catch((err: unknown) => logError('settings', 'saveUiLanguage', err));
              }}
            >
              {SUPPORTED_LOCALES.map((l) => (
                <option key={l} value={l}>
                  {LOCALE_LABELS[l].name}
                </option>
              ))}
            </select>
          }
        />
      </Card>
    </>
  );
}
