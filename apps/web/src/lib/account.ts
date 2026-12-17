import type { Session } from '@supabase/supabase-js';
import {
  createReauthClient,
  createSessionBoundClient,
  forgetStoredSessionOf,
  supabase,
  updateAuthMetadataAs,
  updateAuthUserAs,
} from '../supabase';

/**
 * Release E — the signed-in person's own account. Every write here concerns the caller only:
 * the personal profile goes through `update_my_profile_v1` (own row, validated in Postgres) and
 * the e-mail, password and sessions through Supabase Auth's own verified flows. Nothing here
 * touches roles, memberships or condominium data.
 *
 * Every function that writes takes the `Session` Settings was opened with and acts with that
 * session's token from start to end. None of them reads the shared client's current session, which
 * another tab can replace with a different identity between two calls: comparing ids before each
 * call would still leave that gap open.
 */
export type SettingsLanguage = 'es' | 'en';

export type MyProfile = {
  user_id: string;
  email: string | null;
  full_name: string | null;
  phone: string | null;
  preferred_language: SettingsLanguage;
  updated_at: string | null;
};

export type ProfileDraft = { fullName: string; phone: string; language: SettingsLanguage };

export type ProfileFieldErrors = Partial<Record<'fullName' | 'phone', 'required' | 'invalid'>>;

const PHONE = /^\+?[0-9][0-9 ().-]*[0-9]$/;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Collapses inner whitespace the same way the database does before it compares or stores. */
export const normalizeName = (value: string) => value.trim().replace(/\s+/g, ' ');

/** The same rules `update_my_profile_v1` enforces, checked first so the form can explain them. */
export function validateProfileDraft(draft: ProfileDraft): ProfileFieldErrors {
  const errors: ProfileFieldErrors = {};
  const name = normalizeName(draft.fullName);
  if (!name) errors.fullName = 'required';
  else if (name.length < 2 || name.length > 120) errors.fullName = 'invalid';
  const phone = draft.phone.trim();
  if (phone && (phone.length < 5 || phone.length > 40 || !PHONE.test(phone))) {
    errors.phone = 'invalid';
  }
  return errors;
}

export function profileDraftFrom(profile: MyProfile): ProfileDraft {
  return {
    fullName: profile.full_name ?? '',
    phone: profile.phone ?? '',
    language: profile.preferred_language,
  };
}

export function profileDraftChanged(saved: ProfileDraft, draft: ProfileDraft) {
  return (
    normalizeName(saved.fullName) !== normalizeName(draft.fullName) ||
    saved.phone.trim() !== draft.phone.trim() ||
    saved.language !== draft.language
  );
}

export function isValidEmail(value: string) {
  return EMAIL.test(value.trim());
}

export function languageFromMetadata(metadata: unknown): SettingsLanguage {
  const value =
    metadata && typeof metadata === 'object'
      ? (metadata as Record<string, unknown>).preferred_language
      : undefined;
  return value === 'en' ? 'en' : 'es';
}

function requireClient() {
  if (!supabase) throw new Error('auth_unavailable');
  return supabase;
}

function normalizeProfile(value: unknown): MyProfile {
  const row = (value ?? {}) as Record<string, unknown>;
  return {
    user_id: String(row.user_id ?? ''),
    email: typeof row.email === 'string' ? row.email : null,
    full_name: typeof row.full_name === 'string' ? row.full_name : null,
    phone: typeof row.phone === 'string' ? row.phone : null,
    preferred_language: row.preferred_language === 'en' ? 'en' : 'es',
    updated_at: typeof row.updated_at === 'string' ? row.updated_at : null,
  };
}

export async function loadMyProfile(session: Session): Promise<MyProfile> {
  const result = await createSessionBoundClient(session).rpc('get_my_profile_v1');
  if (result.error) throw new Error(result.error.message);
  const profile = normalizeProfile(result.data);
  if (profile.user_id !== session.user.id) throw new Error('identity_mismatch');
  return profile;
}

/**
 * Saves the profile, then mirrors the name and language into Auth metadata so the top bar, the team
 * list and the next session read the same values. Both writes use the token of the session that
 * opened the form, so they land on the same person even if the browser switched accounts
 * meanwhile. The database write is the authoritative one: if only the mirror fails the result says
 * so and the caller can retry without losing anything.
 */
export async function saveMyProfile(
  session: Session,
  draft: ProfileDraft,
): Promise<{ profile: MyProfile; metadataSynced: boolean }> {
  const result = await createSessionBoundClient(session).rpc('update_my_profile_v1', {
    p_full_name: normalizeName(draft.fullName),
    p_phone: draft.phone.trim() || null,
    p_preferred_language: draft.language,
  });
  if (result.error) throw new Error(result.error.message);
  const profile = normalizeProfile(result.data);
  if (profile.user_id !== session.user.id) throw new Error('identity_mismatch');
  const mirrored = await updateAuthMetadataAs(session, {
    full_name: profile.full_name,
    preferred_language: profile.preferred_language,
  }).catch(() => null);
  if (mirrored?.id !== session.user.id) return { profile, metadataSynced: false };
  // Let the open app read the new metadata (top bar, language after a reload). A refresh writes
  // nothing of this person's, so it is harmless even if the browser now holds another session.
  const refreshed = await requireClient()
    .auth.refreshSession()
    .catch(() => ({ error: true }));
  return { profile, metadataSynced: !refreshed.error };
}

/** Supabase sends a confirmation link to the new address (and to the current one when double
 * confirmation is enabled); the address only changes once the link is opened. */
export async function requestEmailChange(newEmail: string) {
  const redirectTo = `${window.location.origin}/app/settings?tab=cuenta`;
  const result = await requireClient().auth.updateUser(
    { email: newEmail.trim().toLowerCase() },
    { emailRedirectTo: redirectTo },
  );
  if (result.error) throw result.error;
  return result.data.user;
}

export type PasswordChangeResult = { otherSessionsClosed: boolean };

/**
 * Proves the current password belongs to the identity of `session`, on a throw-away client
 * (`createReauthClient`): memory only, no refresh, its own storage key. It never touches the
 * session the app uses, and its own session is revoked before this returns.
 */
async function verifyCurrentPassword(session: Session, email: string, currentPassword: string) {
  const verifier = createReauthClient();
  try {
    const check = await verifier.auth.signInWithPassword({ email, password: currentPassword });
    if (check.error || !check.data.session) throw new Error('current_password_invalid');
    if (check.data.user?.id !== session.user.id) throw new Error('identity_mismatch');
  } finally {
    await verifier.auth.signOut({ scope: 'local' }).catch(() => undefined);
  }
}

/**
 * Changing the password from a signed-in session asks for the current one first: confirming it
 * proves the person at the keyboard owns the account, not only the open session.
 *
 * 1. The throw-away client only verifies the current password and the identity.
 * 2. The new password is set with the fixed token of the session that opened Settings
 *    (`PUT /auth/v1/user`), never with whatever session the browser holds now. Auth keeps the
 *    session that changes the password and revokes every other one in the same transaction, so
 *    this device stays signed in. The current password travels along, and Auth's own checks
 *    (password policy, `current_password`, reauthentication) decide.
 * 3. The other sessions are revoked again with that same token (`/logout?scope=others`), so the
 *    result never depends on a server setting.
 */
export async function changePassword(
  session: Session,
  currentPassword: string,
  next: string,
): Promise<PasswordChangeResult> {
  const email = session.user.email;
  if (!email) throw new Error('email_missing');
  await verifyCurrentPassword(session, email, currentPassword);
  const update = await updateAuthUserAs(session, {
    password: next,
    current_password: currentPassword,
  });
  if (!update.ok) throw new Error(update.error ?? 'password_update_failed');
  if (update.userId !== session.user.id) throw new Error('identity_mismatch');
  const revoke = await requireClient().auth.admin.signOut(session.access_token, 'others');
  return { otherSessionsClosed: !revoke.error };
}

export async function sendPasswordRecovery(email: string) {
  const result = await requireClient().auth.resetPasswordForEmail(email, {
    redirectTo: `${window.location.origin}/reset-password`,
  });
  if (result.error) throw result.error;
}

/** Revokes every other session of the person who opened Settings; this one stays open. */
export async function signOutOtherSessions(session: Session) {
  const result = await requireClient().auth.admin.signOut(session.access_token, 'others');
  if (result.error) throw result.error;
}

/** Reloads the app on the sign-in screen (kept apart so tests can observe it). */
export const appNavigation = { reload: () => window.location.reload() };

/**
 * Revokes every session of the person who opened Settings, this one included, then forgets this
 * browser's copy only if it still belongs to them and reloads. If the revocation fails nothing is
 * forgotten and the error reaches the caller.
 */
export async function signOutEverywhere(session: Session) {
  const result = await requireClient().auth.admin.signOut(session.access_token, 'global');
  if (result.error) throw result.error;
  forgetStoredSessionOf(session.user.id);
  appNavigation.reload();
}
