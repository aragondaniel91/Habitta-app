import { useEffect, useState } from 'react';
import { fetchCurrentLegal, LEGAL_PAGE_URLS, type LegalCurrent } from '../lib/legal';

/*
 * The text next to the four signup checkboxes, with links to the legal pages (CR-B). While the
 * documents are drafts (CR-D01) the links still lead to the public pages, which say so; nothing
 * here presents a draft as a binding contract.
 */
export function useCurrentLegal() {
  const [current, setCurrent] = useState<LegalCurrent | null>(null);
  useEffect(() => {
    let cancelled = false;
    void fetchCurrentLegal().then((value) => {
      if (!cancelled) setCurrent(value);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return current;
}

export function LegalConsentLabel({
  current,
  prefix = 'Acepto',
}: {
  current: LegalCurrent | null;
  prefix?: string;
}) {
  const versions = new Map(current?.documents.map((d) => [d.kind, d.version]) ?? []);
  const versionLabel = (kind: 'terms' | 'privacy') =>
    versions.has(kind) ? ` (versión ${versions.get(kind)})` : '';
  return (
    <span>
      {prefix} los{' '}
      <a href={LEGAL_PAGE_URLS.terms} rel="noopener noreferrer" target="_blank">
        términos y condiciones{versionLabel('terms')}
      </a>{' '}
      y la{' '}
      <a href={LEGAL_PAGE_URLS.privacy} rel="noopener noreferrer" target="_blank">
        política de privacidad{versionLabel('privacy')}
      </a>{' '}
      de Habitta.
    </span>
  );
}
