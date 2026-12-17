import { createContext, useContext } from 'react';

/**
 * Release E — the wording of the shared chrome (close buttons, confirmation dialogs) in the
 * language of the surrounding screen. Spanish is the default, so every screen outside a provider
 * keeps exactly the text it had; Configuración provides the person's preferred language.
 */
export type UiLanguage = 'es' | 'en';

const UI_CHROME = {
  es: {
    close: 'Cerrar',
    closePanel: 'Cerrar panel',
    closeDialog: 'Cerrar diálogo',
    cancel: 'Cancelar',
    processing: 'Procesando…',
    confirmationRequired: 'Confirmación requerida',
    irreversible: 'Esta acción no se puede deshacer.',
  },
  en: {
    close: 'Close',
    closePanel: 'Close panel',
    closeDialog: 'Close dialog',
    cancel: 'Cancel',
    processing: 'Processing…',
    confirmationRequired: 'Confirmation required',
    irreversible: 'This action cannot be undone.',
  },
} as const satisfies Record<UiLanguage, Record<string, string>>;

export type UiChromeKey = keyof (typeof UI_CHROME)['es'];

export const UiLanguageContext = createContext<UiLanguage>('es');

export function uiChrome(language: UiLanguage, key: UiChromeKey) {
  return UI_CHROME[language][key];
}

export function useUiChrome() {
  const language = useContext(UiLanguageContext);
  return (key: UiChromeKey) => uiChrome(language, key);
}
