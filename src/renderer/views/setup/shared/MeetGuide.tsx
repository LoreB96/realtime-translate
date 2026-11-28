import type { JSX } from 'react';
import { useT } from '../../../../shared/i18n/I18nProvider';

/** Text walkthrough uses the current endpoint names, including after a driver update. */
export function MeetGuide({ mic, speaker }: { mic: string; speaker: string }): JSX.Element {
  const t = useT();
  const steps = [
    { n: 1, text: t('setup.meet.step1') },
    { n: 2, text: t('setup.meet.step2') },
    { n: 3, text: t('setup.meet.step3') },
    { n: 4, text: t('setup.meet.step4', { mic }) },
    { n: 5, text: t('setup.meet.step5', { speaker }) },
  ];
  return (
    <div className="meet-guide">
      {steps.map((s) => (
        <div key={s.n} className="meet-guide__step">
          <div className="meet-guide__caption">
            <span className="meet-guide__num" aria-hidden="true">{s.n}</span>
            <span>{s.text}</span>
          </div>
        </div>
      ))}
    </div>
  );
}
