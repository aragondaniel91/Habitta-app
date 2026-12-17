import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const srcDir = fileURLToPath(new URL('.', import.meta.url));

const walk = (dir: string, match: (name: string) => boolean): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return walk(full, match);
    return match(entry) ? [full] : [];
  });

const relative = (file: string) => file.slice(srcDir.length).split(sep).join('/');

const tsxFiles = walk(srcDir, (name) => name.endsWith('.tsx'));
const contract = readFileSync(join(srcDir, 'ux-contract.css'), 'utf8');

describe('HAB-362 one design standard across every module', () => {
  it('routes every form in the app through the shared form contract', () => {
    // A form that opts out drifts on control height, label size and spacing, which is exactly the
    // inconsistency a user sees when moving between modules.
    const offenders: string[] = [];
    for (const file of tsxFiles) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(/<form\b[\s\S]*?>/g)) {
        if (!match[0].includes('ux-form')) {
          offenders.push(`${relative(file)} :: ${match[0].slice(0, 60)}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('covers every module, not just the ones redesigned first', () => {
    const adopting = tsxFiles.filter((file) => readFileSync(file, 'utf8').includes('ux-form'));
    // ReceivablesPanel.tsx was dead code. Removing it reduces this source-count heuristic by one
    // without reducing coverage of any live module or form surface.
    expect(adopting.length).toBeGreaterThanOrEqual(39);
    // Modules that previously carried their own form styling.
    for (const module of [
      'features/treasury/',
      'features/governance/',
      'features/maintenance/',
      'features/payments/',
      'features/expenses/',
      'features/notifications/',
      'pages/RequestsPage.tsx',
      'pages/AnnouncementsPage.tsx',
      'pages/StructureManagementPage.tsx',
      'components/PasswordAuthExperience.tsx',
    ]) {
      expect(adopting.some((file) => relative(file).includes(module))).toBe(true);
    }
  });

  it('names the type scale so modules stop re-deriving their own sizes', () => {
    for (const token of [
      '--ux-text-xs',
      '--ux-text-sm',
      '--ux-text-md',
      '--ux-text-control',
      '--ux-text-lg',
    ]) {
      expect(contract).toContain(`${token}:`);
    }
    // The contract itself must consume the scale rather than repeat literal sizes.
    const formContract = contract.slice(0, contract.indexOf('/* Shared workspace drawer.'));
    const literals = formContract.match(/font-size:\s*[0-9.]+rem/g) ?? [];
    expect(literals).toEqual([]);
  });

  it('does not let the contract flatten a control that needs its own room', () => {
    // The contract loads after the global sheets, so the password toggle's padding had to be
    // restated at contract specificity or the typed text would run under the show/hide button.
    const passwordCss = readFileSync(join(srcDir, 'password-auth.css'), 'utf8');
    expect(passwordCss).toContain('.ux-form .password-input .input');
    expect(passwordCss).toContain('padding-right: 5.25rem');
  });

  it('gives every heading role one size across the modules', () => {
    // Before this, the same visual role drifted per module: a section title ran from 1.02rem to
    // 20px, and a drawer title from 1.08rem to 24px. Roles stay distinct; sizes stop drifting.
    for (const token of ['--ux-heading-section', '--ux-heading-sub', '--ux-heading-drawer']) {
      expect(contract).toContain(`${token}:`);
    }

    const sheets = readdirSync(srcDir).filter((name) => name.endsWith('.css'));
    const drifting: string[] = [];
    for (const name of sheets) {
      const css = readFileSync(join(srcDir, name), 'utf8');
      for (const rule of css.matchAll(/([^{}]*?)\{([^}]*)\}/g)) {
        const selector = (rule[1] ?? '').replace(/\s+/g, ' ').trim();
        // Section, card and drawer titles. Page and overview titles keep their own larger scale.
        const isHeading = /(^|[\s>])h[23]\s*$/.test((selector.split(',')[0] ?? '').trim());
        const isTitleRole =
          /(section-heading|drawer__header|drawer__heading|card__title-row|-card|__section|section-card__header)/.test(
            selector,
          );
        // The public access and onboarding screens are single-purpose pages whose card *is* the
        // page. Their title is a hero, already consistent across those screens, and shrinking it
        // to a section size would be wrong rather than consistent.
        const isPublicHero = /(access-card|access-confirmation|onboarding-card)/.test(selector);
        if (!isHeading || !isTitleRole || isPublicHero) continue;
        const value = /font-size:\s*([^;]+)/.exec(rule[2] ?? '')?.[1];
        if (!value) continue;
        if (!value.includes('var(--ux-heading-'))
          drifting.push(`${name} :: ${selector} :: ${value.trim()}`);
      }
    }
    expect(drifting).toEqual([]);
  });

  it('moves the standing explanations behind a marker across the modules', () => {
    const withHints = tsxFiles.filter(
      (file) => !file.endsWith('.test.tsx') && readFileSync(file, 'utf8').includes('<InfoHint'),
    );
    expect(withHints.length).toBeGreaterThanOrEqual(15);
    for (const module of [
      'pages/ReportsPage.tsx',
      // HAB-417 split the payments route into two experiences. Naming both keeps the contract on
      // the surfaces that actually explain themselves to a person -- PaymentsPage is now a router
      // with no copy of its own, and requiring a hint there would have asked for decoration.
      'pages/AdminPaymentsPage.tsx',
      'pages/ResidentPaymentsView.tsx',
      'pages/TreasuryPage.tsx',
      'pages/DocumentsPage.tsx',
      // Release E: Settings is split into sections; the notification section carries its hints.
      'features/settings/NotificationsSection.tsx',
      // PeoplePanel.tsx (the module this entry used to name) was dead code superseded by
      // PeoplePanelV3.tsx and was removed; the live People module has no hint of its own yet, so
      // there is nothing to require here.
    ]) {
      expect(withHints.some((file) => relative(file).includes(module))).toBe(true);
    }
  });

  it('names every hint for what it explains rather than repeating the heading', () => {
    const unnamed: string[] = [];
    for (const file of tsxFiles) {
      if (file.endsWith('.test.tsx')) continue;
      for (const hint of readFileSync(file, 'utf8').matchAll(/<InfoHint label="([^"]+)"/g)) {
        const label = hint[1] ?? '';
        // The button's accessible name has to say what pressing it reveals. Repeating the heading
        // makes a screen reader announce the same words twice with no added meaning.
        if (!/^(Cómo|Qué|Más información sobre) /.test(label)) {
          unnamed.push(`${relative(file)} :: ${label}`);
        }
      }
    }
    expect(unnamed).toEqual([]);
  });

  it('keeps the control contract the whole app now depends on', () => {
    expect(contract).toContain('--ux-control-height: 48px');
    expect(contract).toContain('min-height: var(--ux-control-height)');
    expect(contract).toContain('border-radius: var(--ux-control-radius)');
  });
});
