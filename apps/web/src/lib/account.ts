import type { Session } from '@supabase/supabase-js';
import { supabase } from '../supabase';

/**
 * Release E — the signed-in person's own account. Every write here concerns the caller only:
 * the personal profile goes through `update_my_profile_v1` (own row, validated in Postgres) and
 * the e-mail, password and sessions through Supabase Auth's own verified flows. Nothing here
 * touches roles, memberships or condominium data.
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

export async function loadMyProfile(): Promise<MyProfile> {
  const result = await requireClient().rpc('get_my_profile_v1');
  if (result.error) throw new Error(result.error.message);
  return normalizeProfile(result.data);
}

/**
 * Saves the profile, then mirrors the name and language into Auth metadata so the top bar, the team
 * list and the next session read the same values. The database write is the authoritative one: if
 * only the mirror fails the result says so and the caller can retry without losing anything.
 */
export async function saveMyProfile(
  draft: ProfileDraft,
): Promise<{ profile: MyProfile; metadataSynced: boolean }> {
  const client = requireClient();
  const result = await client.rpc('update_my_profile_v1', {
    p_full_name: normalizeName(draft.fullName),
    p_phone: draft.phone.trim() || null,
    p_preferred_language: draft.language,
  });
  if (result.error) throw new Error(result.error.message);
  const profile = normalizeProfile(result.data);
  const mirror = await client.auth.updateUser({
    data: { full_name: profile.full_name, preferred_language: profile.preferred_language },
  });
  return { profile, metadataSynced: !mirror.error };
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

/**
 * Changing the password from a signed-in session asks for the current one first: confirming it
 * proves the person at the keyboard owns the account, not only the open session. The other
 * sessions are closed afterwards, as the recovery flow already does.
 */
export async function changePassword(session: Session, currentPassword: string, next: string) {
  const client = requireClient();
  const email = session.user.email;
  if (!email) throw new Error('email_missing');
  const check = await client.auth.signInWithPassword({ email, password: currentPassword });
  if (check.error) throw new Error('current_password_invalid');
  if (check.data.user?.id !== session.user.id) {
    // Never continue on a different identity than the one that opened Settings.
    await client.auth.signOut({ scope: 'local' });
    throw new Error('identity_mismatch');
  }
  const update = await client.auth.updateUser({ password: next });
  if (update.error) throw update.error;
  await client.auth.signOut({ scope: 'others' });
}

export async function sendPasswordRecovery(email: string) {
  const result = await requireClient().auth.resetPasswordForEmail(email, {
    redirectTo: `${window.location.origin}/reset-password`,
  });
  if (result.error) throw result.error;
}

export async function signOutOtherSessions() {
  const result = await requireClient().auth.signOut({ scope: 'others' });
  if (result.error) throw result.error;
}

export async function signOutEverywhere() {
  const result = await requireClient().auth.signOut({ scope: 'global' });
  if (result.error) throw result.error;
}
