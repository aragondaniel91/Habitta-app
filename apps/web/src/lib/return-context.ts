/**
 * Epic #515, points 1 and 29: a cross-module jump (dashboard KPI, Unit -> CxC, Person -> Unit...)
 * remembers where it came from so the destination can offer "Volver a ...".
 *
 * The origin travels in the browser history entry (history.state), not in the URL: it survives
 * the destination consuming its own deep-link parameters, follows back/forward navigation, and is
 * never shared through a copied link. It is a navigation hint only; the origin page re-applies its
 * own authorization when it is shown again.
 */
export type ReturnContext = {
  /** Same-origin application path, including its query string. */
  path: string;
  /** Visible name of the origin module, e.g. "Dashboard". */
  label: string;
  /** Condominium the origin belongs to; another condominium never offers this return. */
  condominiumId?: string;
};

const STATE_KEY = 'habittaReturnTo';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_LABEL = 60;

function isAppPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 2048 &&
    /^\/app\/[A-Za-z0-9/_-]*(\?[^#\s]*)?$/.test(value) &&
    !value.startsWith('//')
  );
}

export function returnContextFromState(state: unknown): ReturnContext | null {
  if (!state || typeof state !== 'object') return null;
  const candidate = (state as Record<string, unknown>)[STATE_KEY];
  if (!candidate || typeof candidate !== 'object') return null;
  const { path, label, condominiumId } = candidate as Record<string, unknown>;
  if (!isAppPath(path) || typeof label !== 'string') return null;
  const trimmed = label.trim();
  if (!trimmed || trimmed.length > MAX_LABEL) return null;
  return typeof condominiumId === 'string' && UUID_RE.test(condominiumId)
    ? { path, label: trimmed, condominiumId }
    : { path, label: trimmed };
}

export function historyStateWithReturn(context: ReturnContext | null): Record<string, unknown> {
  return context && isAppPath(context.path) ? { [STATE_KEY]: context } : {};
}

export function createReturnContext(
  path: string,
  label: string,
  condominiumId?: string,
): ReturnContext | null {
  return returnContextFromState({ [STATE_KEY]: { path, label, condominiumId } });
}

/*
 * Per-entry navigation context (Codex review of PR #649).
 *
 * Deep-link filters and directory detail hints are consumed from the URL once applied, so a
 * refresh never resurrects a dismissed selection. The same values are kept in the entry's
 * history.state, bound to the condominium they were applied in, and are re-applied only when
 * the entry is re-entered with the browser's back/forward (popstate). A different condominium
 * never receives another condominium's filters or detail.
 */
const FILTERS_KEY = 'habittaEntryFilters';
const DETAIL_KEY = 'habittaEntryDetail';
const UUID = UUID_RE;

export type EntryDetailDestination = 'units' | 'people';

let restoringFromHistory = false;

/** App marks entries reached by popstate; any app-initiated navigation clears the mark. */
export function setHistoryRestore(value: boolean): void {
  restoringFromHistory = value;
}

export function isHistoryRestore(): boolean {
  return restoringFromHistory;
}

function currentState(): Record<string, unknown> {
  const state: unknown = typeof window === 'undefined' ? null : window.history.state;
  return state && typeof state === 'object' ? { ...(state as Record<string, unknown>) } : {};
}

function mergeEntryState(patch: Record<string, unknown>): void {
  if (typeof window === 'undefined') return;
  const { pathname, search, hash } = window.location;
  window.history.replaceState({ ...currentState(), ...patch }, '', `${pathname}${search}${hash}`);
}

function readEntry(key: string, condominiumId: string): Record<string, unknown> | null {
  const value = currentState()[key];
  if (!value || typeof value !== 'object') return null;
  const entry = value as Record<string, unknown>;
  return UUID.test(condominiumId) && entry.condominiumId === condominiumId ? entry : null;
}

/** Keep the filters a destination consumed from its URL with this history entry. */
export function rememberEntryFilters(search: string, condominiumId: string): void {
  if (!search || !UUID.test(condominiumId)) return;
  mergeEntryState({ [FILTERS_KEY]: { search, condominiumId } });
}

/**
 * The filter query a page should apply on mount: its URL when it carries one, otherwise the
 * filters remembered for this entry when it is re-entered through back/forward.
 */
export function entryFilterSearch(condominiumId: string): string {
  if (typeof window === 'undefined') return '';
  // The URL may also carry view selections (`?tab=`), which must not hide remembered filters.
  const params = new URLSearchParams(window.location.search);
  if (restoringFromHistory) {
    const entry = readEntry(FILTERS_KEY, condominiumId);
    if (typeof entry?.search === 'string') {
      for (const [key, value] of new URLSearchParams(entry.search)) {
        if (!params.has(key)) params.append(key, value);
      }
    }
  }
  const query = params.toString();
  return query ? `?${query}` : '';
}

/** Record (or clear) the unit/person detail open in this history entry. */
export function rememberEntryDetail(
  destination: EntryDetailDestination,
  id: string | null,
  condominiumId: string,
): void {
  if (!UUID.test(condominiumId)) return;
  mergeEntryState({
    [DETAIL_KEY]: id && UUID.test(id) ? { destination, id, condominiumId } : null,
  });
}

/** The detail remembered for this entry, only when re-entered through back/forward. */
export function rememberedEntryDetail(
  destination: EntryDetailDestination,
  condominiumId: string,
): string | null {
  if (!restoringFromHistory) return null;
  return entryDetail(destination, condominiumId);
}

function entryDetail(destination: EntryDetailDestination, condominiumId: string): string | null {
  const entry = readEntry(DETAIL_KEY, condominiumId);
  return entry?.destination === destination && typeof entry.id === 'string' && UUID.test(entry.id)
    ? entry.id
    : null;
}

/**
 * Full address of the current entry including what its URL already consumed, used as the
 * return target when the origin entry is no longer directly behind the current one.
 */
export function currentEntryHref(condominiumId: string): string {
  const { pathname, search } = window.location;
  const params = new URLSearchParams(search);
  const filters = readEntry(FILTERS_KEY, condominiumId);
  if (typeof filters?.search === 'string') {
    for (const [key, value] of new URLSearchParams(filters.search)) {
      if (!params.has(key)) params.append(key, value);
    }
  }
  for (const destination of ['units', 'people'] as const) {
    const field = destination === 'units' ? 'unit' : 'person';
    const id = pathname === `/app/${destination}` ? entryDetail(destination, condominiumId) : null;
    if (id && !params.has(field)) {
      params.set(field, id);
      if (UUID.test(condominiumId)) params.set('condominium', condominiumId);
    }
  }
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}
