/*
 * Website & Marketing: a promotion code carried from mihabitta.com (…/?signup=1&plan=…&promo=CODE)
 * is remembered in this browser and offered, pre-filled, at the commercial checkout. It is only a
 * suggestion: the customer still applies it explicitly and Postgres decides whether it is valid,
 * current and eligible for their plan and billing period.
 */
type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const STORAGE_KEY = 'habitta:promotion-intent';
const CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{2,31}$/;
const MAX_AGE_MS = 60 * 24 * 60 * 60 * 1000;

export function normalizePromotionCode(value: unknown) {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return CODE_PATTERN.test(code) ? code : null;
}

export function browserPromotionStorage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function capturePromotionIntent(
  search: string,
  storage: StorageLike | null,
  now: () => number = Date.now,
) {
  const code = normalizePromotionCode(new URLSearchParams(search).get('promo'));
  if (!code || !storage) return code;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify({ code, savedAt: now() }));
  } catch {
    // Without storage the customer can still type the code at checkout.
  }
  return code;
}

export function readPromotionIntent(storage: StorageLike | null, now: () => number = Date.now) {
  if (!storage) return null;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { code?: unknown; savedAt?: unknown };
    const code = normalizePromotionCode(parsed.code);
    if (!code || typeof parsed.savedAt !== 'number' || now() - parsed.savedAt > MAX_AGE_MS) {
      storage.removeItem(STORAGE_KEY);
      return null;
    }
    return code;
  } catch {
    return null;
  }
}

export function clearPromotionIntent(storage: StorageLike | null) {
  try {
    storage?.removeItem(STORAGE_KEY);
  } catch {
    // Nothing else depends on it.
  }
}

const PROMOTION_ERRORS: Array<[string, string, string]> = [
  [
    'promotion code does not apply to this plan',
    'Este código promocional no aplica a tu plan.',
    'This promotional code does not apply to your plan.',
  ],
  [
    'promotion code does not apply to this billing period',
    'Este código promocional no aplica a tu periodo de facturación.',
    'This promotional code does not apply to your billing period.',
  ],
  [
    'promotion code is invalid',
    'El código promocional no existe.',
    'That promotional code does not exist.',
  ],
  [
    'promotion code is not active',
    'El código promocional no está vigente.',
    'The promotional code is not currently valid.',
  ],
  [
    'promotion redemption limit reached',
    'El código promocional ya alcanzó su límite de usos.',
    'The promotional code has reached its usage limit.',
  ],
];

/** Wording for the promotion refusals Postgres raises at checkout; other messages pass through. */
export function promotionErrorMessage(message: string, language: 'es' | 'en' = 'es') {
  const match = PROMOTION_ERRORS.find(([source]) => message.includes(source));
  if (!match) return message;
  return language === 'en' ? match[2] : match[1];
}

/** Whether a checkout message is one of the known promotion refusals. */
export function isPromotionError(message: string) {
  return PROMOTION_ERRORS.some(([source]) => message.includes(source));
}
