/*
 * STR-03 preview of the processing cost charged to the resident. Mirrors
 * public.calculate_processing_surcharge in Postgres, which is the authority: the database computes
 * the real amounts when a charge is prepared. This copy only lets the administrator see an example
 * while configuring the policy.
 */
export type FeeMode = 'condominium_absorbs' | 'resident_pays' | 'shared';

const ZERO_DECIMAL = new Set([
  'BIF',
  'CLP',
  'DJF',
  'GNF',
  'JPY',
  'KMF',
  'KRW',
  'MGA',
  'PYG',
  'RWF',
  'UGX',
  'VND',
  'VUV',
  'XAF',
  'XOF',
  'XPF',
]);

export const minorDigits = (currency: string) => (ZERO_DECIMAL.has(currency.toUpperCase()) ? 0 : 2);

/** Integer arithmetic in minor units avoids binary floating point drift. */
export function previewProcessingFee(input: {
  principal: number;
  currency: string;
  mode: FeeMode;
  residentSharePercent: number;
  providerPercentBps: number;
  providerFixed: number;
}) {
  const digits = minorDigits(input.currency);
  const scale = 10 ** digits;
  const principal = Math.round(input.principal * scale);
  const fixed = Math.round(input.providerFixed * scale);
  const bps = input.providerPercentBps;
  const share =
    input.mode === 'condominium_absorbs'
      ? 0
      : input.mode === 'resident_pays'
        ? 100
        : input.residentSharePercent;
  const fee = (gross: number) => Math.round((gross * bps) / 10000 + fixed);

  let surcharge = 0;
  if (share > 0) {
    let gross = Math.round((principal + fixed) / (1 - bps / 10000));
    for (let guard = 0; fee(gross) + principal > gross && guard < 100; guard += 1) gross += 1;
    const fullFee = gross - principal;
    surcharge = share >= 100 ? fullFee : Math.round((fullFee * share) / 100);
  }
  const gross = principal + surcharge;
  const estimatedFee = fee(gross);
  return {
    surcharge: surcharge / scale,
    gross: gross / scale,
    estimatedProviderFee: estimatedFee / scale,
    estimatedNet: (gross - estimatedFee) / scale,
  };
}
