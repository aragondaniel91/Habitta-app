/*
 * CR-B in the app. The signup screens only remember which current versions the person ticked;
 * the acceptance is recorded once there is a session (some signups confirm the email first), and
 * only when both the Worker and the database have acceptance enforced. With the system off (as in
 * production today) nothing is stored and nothing is claimed.
 */
import type { Session } from '@supabase/supabase-js';
import { apiBaseUrl, apiRequest } from './api';

export type LegalContext =
  'signup' | 'admin_invitation' | 'customer_invitation' | 'resident_invitation' | 'reacceptance';

export type CurrentLegalDocument = {
  id: string;
  kind: 'terms' | 'privacy';
  version: string;
  title: string;
  content_sha256: string;
};

export type LegalCurrent = {
  mode: 'off' | 'preview' | 'enforced';
  documents: CurrentLegalDocument[];
};

export const LEGAL_PAGE_URLS = {
  terms: 'https://mihabitta.com/terminos',
  privacy: 'https://mihabitta.com/privacidad',
} as const;

const PENDING_KEY = 'habitta-pending-legal-acceptance';

export async function fetchCurrentLegal(): Promise<LegalCurrent> {
  try {
    const response = await fetch(`${apiBaseUrl}/public/v1/legal/current?lang=es`);
    if (!response.ok) return { mode: 'off', documents: [] };
    return (await response.json()) as LegalCurrent;
  } catch {
    return { mode: 'off', documents: [] };
  }
}

/** Called when the person submits a signup form with the box ticked. */
export function rememberLegalAcceptance(
  context: LegalContext,
  current: LegalCurrent | null,
  invitationId?: string,
) {
  if (!current || current.mode !== 'enforced' || current.documents.length === 0) return;
  try {
    window.localStorage.setItem(
      PENDING_KEY,
      JSON.stringify({
        context,
        invitationId,
        documentIds: current.documents.map((d) => d.id),
        at: Date.now(),
      }),
    );
  } catch {
    // Storage blocked: the gate will ask again after sign-in.
  }
}

/** Records a remembered acceptance with the new session, if it is still about current versions. */
export async function flushRememberedAcceptance(session: Session) {
  let pending: {
    context: LegalContext;
    invitationId?: string;
    documentIds: string[];
    at: number;
  } | null = null;
  try {
    pending = JSON.parse(window.localStorage.getItem(PENDING_KEY) ?? 'null');
  } catch {
    pending = null;
  }
  if (!pending || Date.now() - pending.at > 7 * 24 * 3600 * 1000) {
    window.localStorage.removeItem(PENDING_KEY);
    return false;
  }
  try {
    await apiRequest('/v1/legal/acceptances', session, {
      method: 'POST',
      body: JSON.stringify({
        documentIds: pending.documentIds,
        context: pending.context,
        invitationId: pending.invitationId,
      }),
    });
    window.localStorage.removeItem(PENDING_KEY);
    return true;
  } catch {
    // A version changed in between: the gate shows the current texts instead.
    window.localStorage.removeItem(PENDING_KEY);
    return false;
  }
}

export type LegalStatus = {
  mode: 'off' | 'preview' | 'enforced';
  documents: {
    document_id: string;
    kind: 'terms' | 'privacy';
    version: string;
    title: string;
    needs_acceptance: boolean;
  }[];
};

export const fetchLegalStatus = (session: Session) =>
  apiRequest<LegalStatus>('/v1/legal/status', session);

export const acceptLegalDocuments = (session: Session, documentIds: string[]) =>
  apiRequest('/v1/legal/acceptances', session, {
    method: 'POST',
    body: JSON.stringify({ documentIds, context: 'reacceptance' }),
  });
