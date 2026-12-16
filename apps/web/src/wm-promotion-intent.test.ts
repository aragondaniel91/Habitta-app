import { describe, expect, it } from 'vitest';
import {
  capturePromotionIntent,
  clearPromotionIntent,
  normalizePromotionCode,
  promotionErrorMessage,
  readPromotionIntent,
} from './lib/promotionIntent';

const memoryStorage = () => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
};

describe('Website & Marketing promotion intent', () => {
  it('keeps a well-formed code from the website signup link', () => {
    const storage = memoryStorage();
    expect(
      capturePromotionIntent('?signup=1&plan=esencial&period=monthly&promo=lanzamiento', storage),
    ).toBe('LANZAMIENTO');
    expect(readPromotionIntent(storage)).toBe('LANZAMIENTO');
    clearPromotionIntent(storage);
    expect(readPromotionIntent(storage)).toBeNull();
  });

  it('ignores malformed codes and forgets stale ones', () => {
    const storage = memoryStorage();
    expect(capturePromotionIntent('?promo=<script>', storage)).toBeNull();
    expect(readPromotionIntent(storage)).toBeNull();
    expect(normalizePromotionCode('ab')).toBeNull();
    capturePromotionIntent('?promo=VERANO', storage, () => 0);
    expect(readPromotionIntent(storage, () => 61 * 24 * 60 * 60 * 1000)).toBeNull();
  });

  it('explains eligibility refusals in Spanish and leaves other messages untouched', () => {
    expect(promotionErrorMessage('promotion code does not apply to this plan')).toBe(
      'Este código promocional no aplica a tu plan.',
    );
    expect(promotionErrorMessage('commercial terms changed; refresh checkout preview')).toBe(
      'commercial terms changed; refresh checkout preview',
    );
  });
});
