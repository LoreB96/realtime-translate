import type { JSX, ReactNode } from 'react';
import { Check, CircleAlert, Info, TriangleAlert } from 'lucide-react';

export function logError(scope: string, what: string, e: unknown): void {
  // eslint-disable-next-line no-console
  console.error(`[${scope}] ${what} failed`, e);
}

/** A titled group of settings. */
export function Card({
  title,
  desc,
  aside,
  children,
}: {
  title: string;
  desc?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
}): JSX.Element {
  return (
    <section className="card">
      <header className="card__header">
        <div className="card__heading">
          <h2 className="card__title">{title}</h2>
          {desc !== undefined && <p className="card__desc">{desc}</p>}
        </div>
        {aside !== undefined && <div className="card__aside">{aside}</div>}
      </header>
      <div className="card__body">{children}</div>
    </section>
  );
}

/**
 * One setting: label and hint on the left, the control on the right. `stacked` puts the
 * control under the label, for wide controls (inputs with buttons, segmented choices).
 */
export function FieldRow({
  label,
  hint,
  htmlFor,
  control,
  stacked = false,
  disabled = false,
  children,
}: {
  label: string;
  hint?: ReactNode;
  htmlFor?: string;
  control?: ReactNode;
  stacked?: boolean;
  disabled?: boolean;
  children?: ReactNode;
}): JSX.Element {
  return (
    <div
      className={`field-row${stacked ? ' field-row--stacked' : ''}${disabled ? ' field-row--disabled' : ''}`}
    >
      <div className="field-row__text">
        {htmlFor !== undefined ? (
          <label className="field-row__label" htmlFor={htmlFor}>
            {label}
          </label>
        ) : (
          <span className="field-row__label">{label}</span>
        )}
        {hint !== undefined && <div className="field-row__hint">{hint}</div>}
      </div>
      {control !== undefined && <div className="field-row__control">{control}</div>}
      {children}
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  disabled?: boolean;
}): JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`switch${checked ? ' switch--on' : ''}`}
      onClick={(): void => onChange(!checked)}
    >
      <span className="switch__knob" />
    </button>
  );
}

/** A setting that is on or off. */
export function ToggleRow({
  label,
  hint,
  checked,
  onChange,
  disabled = false,
  children,
}: {
  label: string;
  hint?: ReactNode;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  children?: ReactNode;
}): JSX.Element {
  return (
    <FieldRow
      label={label}
      hint={hint}
      disabled={disabled}
      control={<Toggle checked={checked} onChange={onChange} label={label} disabled={disabled} />}
    >
      {children}
    </FieldRow>
  );
}

export type Tone = 'ok' | 'warn' | 'error' | 'neutral' | 'accent';

export function Badge({
  tone,
  dot = false,
  children,
}: {
  tone: Tone;
  dot?: boolean;
  children: ReactNode;
}): JSX.Element {
  return (
    <span className={`badge badge--${tone}`}>
      {dot && <span className="badge__dot" aria-hidden="true" />}
      {children}
    </span>
  );
}

const BANNER_ICONS = { info: Info, ok: Check, warning: TriangleAlert, error: CircleAlert } as const;

export function Banner({
  tone,
  children,
  action,
  role,
}: {
  tone: keyof typeof BANNER_ICONS;
  children: ReactNode;
  action?: ReactNode;
  role?: 'alert' | 'note' | 'status' | undefined;
}): JSX.Element {
  const Icon = BANNER_ICONS[tone];
  return (
    <div className={`banner banner--${tone}`} role={role}>
      <Icon className="banner__icon" size={16} aria-hidden="true" />
      <div className="banner__body">{children}</div>
      {action !== undefined && <div className="banner__action">{action}</div>}
    </div>
  );
}

/** Large radio choices with a title and a short description. */
export function ChoiceCards<T extends string>({
  name,
  value,
  options,
  onChange,
  label,
}: {
  name: string;
  value: T;
  options: { value: T; title: string; desc: string }[];
  onChange: (value: T) => void;
  label: string;
}): JSX.Element {
  return (
    <div className="choice-grid" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <label key={o.value} className={`choice${o.value === value ? ' choice--checked' : ''}`}>
          <input
            type="radio"
            className="choice__input"
            name={name}
            value={o.value}
            checked={o.value === value}
            onChange={(): void => onChange(o.value)}
          />
          <span className="choice__radio" aria-hidden="true" />
          <span className="choice__text">
            <span className="choice__title">{o.title}</span>
            <span className="choice__desc">{o.desc}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

/** A model id shown as fixed text. */
export function ModelTag({ children }: { children: ReactNode }): JSX.Element {
  return <code className="model-tag">{children}</code>;
}
