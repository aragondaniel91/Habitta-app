/*
 * Release E — the password change, the session revocations and Mi cuenta's save act as the person
 * who opened Settings from start to end. The shared Supabase client is modelled as having switched
 * to another identity (as a sign-in in another tab would do): none of these flows may read it,
 * write through it or sign it out. All data is synthetic.
 */
import type { Session } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ANA = '11111111-1111-4111-8111-111111111111';
const OTHER = '33333333-3333-4333-8333-333333333333';

const mocks = vi.hoisted(() => {
  const shared = {
    rpc: vi.fn(),
    auth: {
      getSession: vi.fn(),
      signInWithPassword: vi.fn(),
      updateUser: vi.fn(),
      signOut: vi.fn(),
      refreshSession: vi.fn(),
      resetPasswordForEmail: vi.fn(),
      admin: { signOut: vi.fn() },
    },
  };
  const verifier = {
    auth: {
      signInWithPassword: vi.fn(),
      updateUser: vi.fn(),
      signOut: vi.fn(),
      admin: { signOut: vi.fn() },
    },
  };
  const bound = { rpc: vi.fn() };
  return {
    shared,
    verifier,
    bound,
    createReauthClient: vi.fn(() => verifier),
    createSessionBoundClient: vi.fn(() => bound),
    updateAuthMetadataAs: vi.fn(),
    updateAuthUserAs: vi.fn(),
    forgetStoredSessionOf: vi.fn(),
  };
});

vi.mock('../supabase', () => ({
  supabase: mocks.shared,
  createReauthClient: mocks.createReauthClient,
  createSessionBoundClient: mocks.createSessionBoundClient,
  updateAuthMetadataAs: mocks.updateAuthMetadataAs,
  updateAuthUserAs: mocks.updateAuthUserAs,
  forgetStoredSessionOf: mocks.forgetStoredSessionOf,
}));

import {
  appNavigation,
  changePassword,
  saveMyProfile,
  signOutEverywhere,
  signOutOtherSessions,
} from './account';

const anaSession = {
  access_token: 'ana-token',
  user: { id: ANA, email: 'ana@example.test' },
} as unknown as Session;

const { shared, verifier, bound } = mocks;

/** Nothing may go through the shared client, which now belongs to someone else. */
function expectSharedClientUntouched({ allowRefresh = false } = {}) {
  expect(shared.rpc).not.toHaveBeenCalled();
  expect(shared.auth.getSession).not.toHaveBeenCalled();
  expect(shared.auth.signInWithPassword).not.toHaveBeenCalled();
  expect(shared.auth.updateUser).not.toHaveBeenCalled();
  expect(shared.auth.signOut).not.toHaveBeenCalled();
  if (!allowRefresh) expect(shared.auth.refreshSession).not.toHaveBeenCalled();
}

beforeEach(() => {
  // The shared client now holds another identity's session.
  shared.auth.getSession.mockResolvedValue({
    data: { session: { access_token: 'other-token', user: { id: OTHER } } },
    error: null,
  });
  shared.auth.admin.signOut.mockResolvedValue({ data: null, error: null });
  shared.auth.refreshSession.mockResolvedValue({ data: {}, error: null });
  verifier.auth.signInWithPassword.mockResolvedValue({
    data: { user: { id: ANA }, session: { access_token: 'verified-token' } },
    error: null,
  });
  verifier.auth.updateUser.mockResolvedValue({ data: { user: { id: ANA } }, error: null });
  verifier.auth.signOut.mockResolvedValue({ error: null });
  verifier.auth.admin.signOut.mockResolvedValue({ data: null, error: null });
  mocks.updateAuthUserAs.mockResolvedValue({ ok: true, status: 200, userId: ANA, error: null });
  vi.spyOn(appNavigation, 'reload').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('changePassword', () => {
  it('verifies on the throw-away client, then changes and revokes with the original token', async () => {
    const result = await changePassword(anaSession, 'Clave-Actual-2025', 'Clave-Nueva-2026');

    expect(result).toEqual({ otherSessionsClosed: true });
    // The throw-away client only verifies the current password and the identity…
    expect(verifier.auth.signInWithPassword).toHaveBeenCalledWith({
      email: 'ana@example.test',
      password: 'Clave-Actual-2025',
    });
    expect(verifier.auth.updateUser).not.toHaveBeenCalled();
    expect(verifier.auth.admin.signOut).not.toHaveBeenCalled();
    // …and its session is closed before the password changes.
    expect(verifier.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(verifier.auth.signOut.mock.invocationCallOrder[0]!).toBeLessThan(
      mocks.updateAuthUserAs.mock.invocationCallOrder[0]!,
    );
    // The password changes with the session that opened Settings, so Auth keeps this device.
    expect(mocks.updateAuthUserAs).toHaveBeenCalledWith(anaSession, {
      password: 'Clave-Nueva-2026',
      current_password: 'Clave-Actual-2025',
    });
    // The other sessions are revoked with that same token, never with the shared session.
    expect(shared.auth.admin.signOut).toHaveBeenCalledWith('ana-token', 'others');
    expect(shared.auth.admin.signOut).not.toHaveBeenCalledWith('other-token', expect.anything());
    expectSharedClientUntouched();
  });

  it('stops before changing anything when the password opens another identity', async () => {
    verifier.auth.signInWithPassword.mockResolvedValue({
      data: { user: { id: OTHER }, session: { access_token: 'other-verified' } },
      error: null,
    });

    await expect(
      changePassword(anaSession, 'Clave-Actual-2025', 'Clave-Nueva-2026'),
    ).rejects.toThrow('identity_mismatch');
    expect(mocks.updateAuthUserAs).not.toHaveBeenCalled();
    expect(shared.auth.admin.signOut).not.toHaveBeenCalled();
    // Only the throw-away verification session is closed; the app's session is never signed out.
    expect(verifier.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expectSharedClientUntouched();
  });

  it('changes nothing with a wrong current password', async () => {
    verifier.auth.signInWithPassword.mockResolvedValue({
      data: { user: null, session: null },
      error: { message: 'Invalid login credentials' },
    });

    await expect(
      changePassword(anaSession, 'Clave-Errada-2025', 'Clave-Nueva-2026'),
    ).rejects.toThrow('current_password_invalid');
    expect(mocks.updateAuthUserAs).not.toHaveBeenCalled();
    expect(shared.auth.admin.signOut).not.toHaveBeenCalled();
    expectSharedClientUntouched();
  });

  it('passes on Auth’s refusals, reauthentication included, and revokes nothing', async () => {
    for (const error of [
      'same_password New password should be different from the old password.',
      'reauthentication_needed Password update requires reauthentication',
      'current_password_mismatch Current password required when setting new password.',
    ]) {
      mocks.updateAuthUserAs.mockResolvedValueOnce({ ok: false, status: 400, userId: null, error });
      await expect(
        changePassword(anaSession, 'Clave-Actual-2025', 'Clave-Nueva-2026'),
      ).rejects.toThrow(error);
    }
    expect(shared.auth.admin.signOut).not.toHaveBeenCalled();
    expectSharedClientUntouched();
  });

  it('refuses an answer for another user', async () => {
    mocks.updateAuthUserAs.mockResolvedValue({ ok: true, status: 200, userId: OTHER, error: null });
    await expect(
      changePassword(anaSession, 'Clave-Actual-2025', 'Clave-Nueva-2026'),
    ).rejects.toThrow('identity_mismatch');
    expect(shared.auth.admin.signOut).not.toHaveBeenCalled();
  });

  it('reports a failed revocation instead of hiding it', async () => {
    shared.auth.admin.signOut.mockResolvedValue({
      data: null,
      error: { status: 401, message: 'JWT expired' },
    });

    const result = await changePassword(anaSession, 'Clave-Actual-2025', 'Clave-Nueva-2026');

    expect(result).toEqual({ otherSessionsClosed: false });
    expectSharedClientUntouched();
  });

  it('survives a failure while closing the verification session', async () => {
    verifier.auth.signOut.mockRejectedValue(new Error('network'));
    await expect(
      changePassword(anaSession, 'Clave-Actual-2025', 'Clave-Nueva-2026'),
    ).resolves.toEqual({ otherSessionsClosed: true });
  });
});

describe('session revocation', () => {
  it('closes the other sessions of the person who opened Settings', async () => {
    await signOutOtherSessions(anaSession);
    expect(shared.auth.admin.signOut).toHaveBeenCalledWith('ana-token', 'others');
    expectSharedClientUntouched();
  });

  it('surfaces a failed revocation of the other sessions', async () => {
    shared.auth.admin.signOut.mockResolvedValue({ data: null, error: new Error('offline') });
    await expect(signOutOtherSessions(anaSession)).rejects.toThrow('offline');
  });

  it('signs out everywhere as that person and forgets only their stored session', async () => {
    await signOutEverywhere(anaSession);
    expect(shared.auth.admin.signOut).toHaveBeenCalledWith('ana-token', 'global');
    expect(mocks.forgetStoredSessionOf).toHaveBeenCalledWith(ANA);
    expect(appNavigation.reload).toHaveBeenCalledTimes(1);
    // The shared client is never asked to sign out: it may already hold another identity.
    expectSharedClientUntouched();
  });

  it('keeps everything in place when the global revocation fails', async () => {
    shared.auth.admin.signOut.mockResolvedValue({ data: null, error: new Error('offline') });
    await expect(signOutEverywhere(anaSession)).rejects.toThrow('offline');
    expect(mocks.forgetStoredSessionOf).not.toHaveBeenCalled();
    expect(appNavigation.reload).not.toHaveBeenCalled();
    expectSharedClientUntouched();
  });
});

describe('saveMyProfile', () => {
  const draft = { fullName: 'Ana Admin', phone: '+58 212 555 0100', language: 'en' as const };
  const savedRow = {
    user_id: ANA,
    email: 'ana@example.test',
    full_name: 'Ana Admin',
    phone: '+58 212 555 0100',
    preferred_language: 'en',
    updated_at: '2026-12-17T00:00:00Z',
  };

  beforeEach(() => {
    bound.rpc.mockResolvedValue({ data: savedRow, error: null });
    mocks.updateAuthMetadataAs.mockResolvedValue({ id: ANA });
  });

  it('writes the profile and its Auth mirror with the same session token', async () => {
    const result = await saveMyProfile(anaSession, draft);

    expect(result.metadataSynced).toBe(true);
    expect(mocks.createSessionBoundClient).toHaveBeenCalledWith(anaSession);
    expect(bound.rpc).toHaveBeenCalledWith('update_my_profile_v1', {
      p_full_name: 'Ana Admin',
      p_phone: '+58 212 555 0100',
      p_preferred_language: 'en',
    });
    expect(mocks.updateAuthMetadataAs).toHaveBeenCalledWith(anaSession, {
      full_name: 'Ana Admin',
      preferred_language: 'en',
    });
    // The open app only refreshes to read the new metadata; nothing is written through it.
    expectSharedClientUntouched({ allowRefresh: true });
  });

  it('does not mirror metadata when the database answered for someone else', async () => {
    bound.rpc.mockResolvedValue({ data: { ...savedRow, user_id: OTHER }, error: null });
    await expect(saveMyProfile(anaSession, draft)).rejects.toThrow('identity_mismatch');
    expect(mocks.updateAuthMetadataAs).not.toHaveBeenCalled();
    expectSharedClientUntouched();
  });

  it('reports a partial save when Auth refuses or answers for another user', async () => {
    mocks.updateAuthMetadataAs.mockResolvedValue({ id: OTHER });
    await expect(saveMyProfile(anaSession, draft)).resolves.toMatchObject({
      metadataSynced: false,
    });
    mocks.updateAuthMetadataAs.mockResolvedValue(null);
    await expect(saveMyProfile(anaSession, draft)).resolves.toMatchObject({
      metadataSynced: false,
    });
    mocks.updateAuthMetadataAs.mockRejectedValue(new Error('offline'));
    await expect(saveMyProfile(anaSession, draft)).resolves.toMatchObject({
      metadataSynced: false,
    });
    expect(shared.auth.refreshSession).not.toHaveBeenCalled();
    expectSharedClientUntouched();
  });
});
