import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { ChevronDownIcon } from '../../components/icons';
import { SETTINGS_GROUPS, type SettingsSection } from '../../lib/settings-access';
import { useSettingsI18n } from './i18n';

/**
 * Release E: grouped navigation instead of one long row of tabs. On wide screens it is a column of
 * three labelled groups; on narrow screens it collapses behind a single "current section" button so
 * the page never scrolls sideways. Arrow keys, Home and End move between sections.
 */
export function SettingsNav({
  sections,
  active,
  onSelect,
}: {
  sections: readonly SettingsSection[];
  active: SettingsSection;
  onSelect: (section: SettingsSection) => void;
}) {
  const { t, sectionLabel, sectionHint, groupLabel } = useSettingsI18n();
  const [open, setOpen] = useState(false);
  const listId = useId();
  const navRef = useRef<HTMLElement>(null);
  const groups = SETTINGS_GROUPS.map((group) => ({
    ...group,
    sections: group.sections.filter((section) => sections.includes(section)),
  })).filter((group) => group.sections.length > 0);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const buttons = Array.from(
      navRef.current?.querySelectorAll<HTMLButtonElement>('[data-settings-section]') ?? [],
    );
    const index = buttons.indexOf(event.currentTarget);
    const targets: Record<string, number> = {
      ArrowDown: index + 1,
      ArrowRight: index + 1,
      ArrowUp: index - 1,
      ArrowLeft: index - 1,
      Home: 0,
      End: buttons.length - 1,
    };
    const next = targets[event.key];
    if (next === undefined || !buttons.length) return;
    event.preventDefault();
    buttons[(next + buttons.length) % buttons.length]?.focus();
  };

  return (
    <nav
      aria-label={t('nav.label')}
      className="settings-nav"
      data-open={open || undefined}
      ref={navRef}
    >
      <button
        aria-controls={listId}
        aria-expanded={open}
        className="settings-nav__toggle"
        onClick={() => setOpen((current) => !current)}
        type="button"
      >
        <span>
          <small>{t('nav.toggle')}</small>
          <strong>{sectionLabel(active)}</strong>
        </span>
        <ChevronDownIcon size={18} />
      </button>
      <div className="settings-nav__groups" id={listId}>
        {groups.map((group) => (
          <section className="settings-nav__group" key={group.id}>
            <h2 className="settings-nav__group-title" id={`${listId}-${group.id}`}>
              {groupLabel(group.id)}
            </h2>
            <ul aria-labelledby={`${listId}-${group.id}`}>
              {group.sections.map((section) => (
                <li key={section}>
                  <button
                    aria-current={section === active ? 'page' : undefined}
                    className="settings-nav__item"
                    data-settings-section={section}
                    onClick={() => {
                      onSelect(section);
                      setOpen(false);
                    }}
                    onKeyDown={onKeyDown}
                    type="button"
                  >
                    <strong>{sectionLabel(section)}</strong>
                    <small>{sectionHint(section)}</small>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </nav>
  );
}
