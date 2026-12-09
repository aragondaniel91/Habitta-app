import { describe, expect, it } from 'vitest';
import { previewProcessingFee } from './processing-fee';

describe('processing fee preview (STR-03)', () => {
  it('reproduces the founder example: USD 50 with 2.9% + 0.30 paid by the resident', () => {
    expect(
      previewProcessingFee({
        principal: 50,
        currency: 'USD',
        mode: 'resident_pays',
        residentSharePercent: 100,
        providerPercentBps: 290,
        providerFixed: 0.3,
      }),
    ).toEqual({ surcharge: 1.8, gross: 51.8, estimatedProviderFee: 1.8, estimatedNet: 50 });
  });

  it('matches the database for a shared policy and an absorbed one', () => {
    expect(
      previewProcessingFee({
        principal: 50,
        currency: 'USD',
        mode: 'shared',
        residentSharePercent: 50,
        providerPercentBps: 290,
        providerFixed: 0.3,
      }).surcharge,
    ).toBe(0.9);
    expect(
      previewProcessingFee({
        principal: 50,
        currency: 'USD',
        mode: 'condominium_absorbs',
        residentSharePercent: 0,
        providerPercentBps: 290,
        providerFixed: 0.3,
      }),
    ).toMatchObject({ surcharge: 0, gross: 50 });
  });

  it('rounds zero-decimal currencies to whole units', () => {
    expect(
      previewProcessingFee({
        principal: 5000,
        currency: 'JPY',
        mode: 'resident_pays',
        residentSharePercent: 100,
        providerPercentBps: 360,
        providerFixed: 0,
      }).surcharge,
    ).toBe(187);
  });
});
