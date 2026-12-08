import type { ButtonHTMLAttributes, HTMLAttributes, KeyboardEvent, ReactNode, Ref } from 'react';
import { Surface } from './ui';
import '../workspace-pattern.css';

type MetricTone = 'blue' | 'green' | 'neutral';

export function WorkspaceMetrics({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div {...props} className={['ux-metrics', className].filter(Boolean).join(' ')} />;
}

export function WorkspaceMetricCard({
  icon,
  label,
  value,
  detail,
  tone = 'blue',
}: {
  icon?: ReactNode;
  label: ReactNode;
  value: ReactNode;
  detail?: ReactNode;
  tone?: MetricTone;
}) {
  return (
    <Surface className="ux-metric-card" data-tone={tone}>
      {icon ? <span className="ux-metric-card__icon">{icon}</span> : null}
      <div className="ux-metric-card__content">
        <span className="ux-metric-card__label">{label}</span>
        <strong>{value}</strong>
        {detail ? <small>{detail}</small> : null}
      </div>
    </Surface>
  );
}

type WorkspaceSectionProps = HTMLAttributes<HTMLElement> & {
  title: ReactNode;
  description?: ReactNode;
  eyebrow?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
};

export function WorkspaceSection({
  title,
  description,
  eyebrow,
  icon,
  actions,
  children,
  className,
  ...props
}: WorkspaceSectionProps) {
  return (
    <section {...props} className={['ux-section-card', className].filter(Boolean).join(' ')}>
      <header className="ux-section-card__header">
        <div className="ux-section-card__heading">
          {icon ? <span className="ux-section-card__icon">{icon}</span> : null}
          <div>
            {eyebrow ? <span className="ux-section-card__eyebrow">{eyebrow}</span> : null}
            <h3>{title}</h3>
            {description ? <p>{description}</p> : null}
          </div>
        </div>
        {actions ? <div className="ux-section-card__actions">{actions}</div> : null}
      </header>
      {children ? <div className="ux-section-card__body">{children}</div> : null}
    </section>
  );
}

/** Arrow keys, Home and End move between tabs and select them (WAI-ARIA tabs pattern). */
export function moveTabFocus(event: KeyboardEvent<HTMLElement>) {
  const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
  if (!keys.includes(event.key)) return;
  const tabs = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')].filter(
    (tab) => !tab.disabled,
  );
  const current = tabs.findIndex((tab) => tab === document.activeElement);
  if (!tabs.length || current < 0) return;
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? tabs.length - 1
        : (current + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
  event.preventDefault();
  tabs[next]?.focus();
  tabs[next]?.click();
}

export function WorkspaceTabs({
  className,
  ref,
  onKeyDown,
  ...props
}: HTMLAttributes<HTMLDivElement> & { ref?: Ref<HTMLDivElement> }) {
  return (
    <div
      {...props}
      className={['ux-tabs', className].filter(Boolean).join(' ')}
      onKeyDown={onKeyDown ?? moveTabFocus}
      ref={ref}
      role={props.role ?? 'tablist'}
    />
  );
}

type WorkspaceTabProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  active?: boolean;
};

export function WorkspaceTab({ active = false, className, ...props }: WorkspaceTabProps) {
  return (
    <button
      // One tab stop per tab bar; arrows move within it.
      tabIndex={active ? 0 : -1}
      {...props}
      aria-selected={active}
      className={['ux-tab', className].filter(Boolean).join(' ')}
      data-active={active || undefined}
      role="tab"
      type={props.type ?? 'button'}
    />
  );
}

export function InlineNotice({
  tone = 'info',
  title,
  children,
  className,
  announce = false,
  role,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  tone?: 'info' | 'success' | 'error';
  title?: ReactNode;
  children: ReactNode;
  /** Opt in when a non-error notice confirms a completed user action. */
  announce?: boolean;
}) {
  return (
    <div
      {...props}
      className={['ux-inline-notice', className].filter(Boolean).join(' ')}
      data-tone={tone}
      aria-atomic={announce ? true : props['aria-atomic']}
      aria-live={announce ? 'polite' : props['aria-live']}
      role={role ?? (tone === 'error' ? 'alert' : announce ? 'status' : undefined)}
    >
      <div>
        {title ? <strong>{title}</strong> : null}
        <p>{children}</p>
      </div>
    </div>
  );
}

/*
 * Epic #515 point 24: the Gastos workspace pattern as shared primitives. A module composes
 *   KpiGrid/KpiCard (status cards that double as filters) -> DataWorkspace with a DataToolbar
 *   (search + selects) -> a table -> pagination, and opens details in a centered dialog.
 * Finance and People modules use these instead of re-declaring their own copies.
 */
export type KpiTone = 'blue' | 'green' | 'navy' | 'red' | 'amber';

export function KpiGrid({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return <section {...props} className={['ux-kpi-grid', className].filter(Boolean).join(' ')} />;
}

export function KpiCard({
  icon,
  label,
  value,
  detail,
  tone = 'blue',
  onClick,
  selected = false,
  className,
}: {
  icon?: ReactNode;
  label: ReactNode;
  value: ReactNode;
  detail?: ReactNode;
  tone?: KpiTone;
  /** When set, the card filters the list below it and reports its pressed state. */
  onClick?: (() => void) | undefined;
  selected?: boolean;
  className?: string;
}) {
  const content = (
    <>
      <span className="ux-kpi__top">
        {icon ? <span className="ux-kpi__icon">{icon}</span> : null}
        <small className="ux-kpi__label">{label}</small>
      </span>
      <strong className="ux-kpi__value">{value}</strong>
      {detail ? <span className="ux-kpi__detail">{detail}</span> : null}
    </>
  );
  const classes = ['ux-kpi', 'surface', onClick ? 'ux-kpi--interactive' : '', className]
    .filter(Boolean)
    .join(' ');
  if (onClick) {
    return (
      <button
        aria-pressed={selected}
        className={classes}
        data-tone={tone}
        onClick={onClick}
        type="button"
      >
        {content}
      </button>
    );
  }
  return (
    <div className={classes} data-tone={tone}>
      {content}
    </div>
  );
}

export function DataWorkspace({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <Surface {...props} className={['ux-data-workspace', className].filter(Boolean).join(' ')} />
  );
}

export function DataToolbar({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div {...props} className={['ux-data-toolbar', className].filter(Boolean).join(' ')} />;
}

export function DataTable({
  className,
  caption,
  children,
  ...props
}: HTMLAttributes<HTMLTableElement> & { caption: string }) {
  return (
    <div className="ux-data-table-wrap">
      <table {...props} className={['ux-data-table', className].filter(Boolean).join(' ')}>
        <caption className="sr-only">{caption}</caption>
        {children}
      </table>
    </div>
  );
}

export type ModuleTabItem<T extends string> = { id: T; label: string; badge?: ReactNode };

/**
 * Module-level tabs (WAI-ARIA tabs pattern): one tab stop, arrows/Home/End move and activate.
 * Pair with `useUrlTab` so the selection survives reloads, links and back/forward.
 */
export function ModuleTabs<T extends string>({
  label,
  idPrefix,
  tabs,
  active,
  onChange,
  className,
}: {
  label: string;
  idPrefix: string;
  tabs: readonly ModuleTabItem<T>[];
  active: T;
  onChange: (next: T) => void;
  className?: string;
}) {
  return (
    <WorkspaceTabs
      aria-label={label}
      className={['ux-module-tabs', className].filter(Boolean).join(' ')}
    >
      {tabs.map((tab) => (
        <WorkspaceTab
          active={tab.id === active}
          aria-controls={`${idPrefix}-panel-${tab.id}`}
          id={`${idPrefix}-tab-${tab.id}`}
          key={tab.id}
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
          {tab.badge !== undefined && tab.badge !== null ? (
            <span className="ux-tab__badge">{tab.badge}</span>
          ) : null}
        </WorkspaceTab>
      ))}
    </WorkspaceTabs>
  );
}

export function ModuleTabPanel({
  idPrefix,
  id,
  className,
  ...props
}: HTMLAttributes<HTMLDivElement> & { idPrefix: string; id: string }) {
  return (
    <div
      {...props}
      aria-labelledby={`${idPrefix}-tab-${id}`}
      className={['ux-module-panel', className].filter(Boolean).join(' ')}
      id={`${idPrefix}-panel-${id}`}
      role="tabpanel"
      tabIndex={0}
    />
  );
}
