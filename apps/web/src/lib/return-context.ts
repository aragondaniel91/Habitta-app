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
};

const STATE_KEY = 'habittaReturnTo';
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
  const { path, label } = candidate as Record<string, unknown>;
  if (!isAppPath(path) || typeof label !== 'string') return null;
  const trimmed = label.trim();
  if (!trimmed || trimmed.length > MAX_LABEL) return null;
  return { path, label: trimmed };
}

export function historyStateWithReturn(context: ReturnContext | null): Record<string, unknown> {
  return context && isAppPath(context.path) ? { [STATE_KEY]: context } : {};
}

export function createReturnContext(path: string, label: string): ReturnContext | null {
  return returnContextFromState({ [STATE_KEY]: { path, label } });
}
