import { useSyncExternalStore } from 'react';

/**
 * Remembers, for this page load only, that the last sign-out was caused by inactivity so the
 * sign-in screen can explain why the user is there. It is intentionally not persisted: a reload
 * starts clean and nothing about the previous session survives in storage.
 */
let signedOutForInactivity = false;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function markInactivitySignOut() {
  if (signedOutForInactivity) return;
  signedOutForInactivity = true;
  emit();
}

export function clearInactivitySignOut() {
  if (!signedOutForInactivity) return;
  signedOutForInactivity = false;
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useInactivitySignOutNotice(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => signedOutForInactivity,
    () => false,
  );
}

export const INACTIVITY_SIGN_OUT_MESSAGE =
  'Cerramos tu sesión después de 10 minutos sin actividad para proteger tu información. Vuelve a iniciar sesión para continuar.';
