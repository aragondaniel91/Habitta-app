import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { FormActions, FormGrid } from '../../components/FormLayout';
import { Button, Field, Select } from '../../components/ui';
import { apiRequest } from '../../lib/api';

/*
 * Epic #515 M2: the official source of each currency's rate (by country, as data: BCV for
 * Venezuela) and how many days an approved rate stays valid. Without a rule, the source's default
 * applies (one day for VES/BCV), then the policy-wide limit. Conversion itself stays off unless the
 * condominium enables approved rates (M1).
 */
type RateSource = {
  code: string;
  country_code: string;
  currency_code: string;
  name: string;
  default_max_age_days: number;
};
type RateRule = { currency_code: string; source_code: string | null; max_age_days: number };

export function CurrencyRateRulesCard({
  condominiumId,
  session,
  acceptedCurrencies,
}: {
  condominiumId: string;
  session: Session;
  acceptedCurrencies: string[];
}) {
  const [sources, setSources] = useState<RateSource[]>([]);
  const [rules, setRules] = useState<RateRule[]>([]);
  const [currency, setCurrency] = useState('VES');
  const [sourceCode, setSourceCode] = useState('');
  const [maxAge, setMaxAge] = useState('1');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const base = `/v1/condominiums/${condominiumId}/receivables`;

  const load = useCallback(async () => {
    try {
      const [nextSources, nextRules] = await Promise.all([
        apiRequest<RateSource[]>(`${base}/rate-sources`, session),
        apiRequest<RateRule[]>(`${base}/currency-rate-rules`, session),
      ]);
      setSources(nextSources);
      setRules(nextRules);
    } catch {
      setSources([]);
    }
  }, [base, session]);

  useEffect(() => {
    void load();
  }, [load]);

  const currencySources = sources.filter((item) => item.currency_code === currency);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      await apiRequest(`${base}/currency-rate-rules`, session, {
        method: 'PUT',
        body: JSON.stringify({
          currencyCode: currency,
          sourceCode: sourceCode || null,
          maxAgeDays: Number(maxAge),
        }),
      });
      setMessage('Vigencia guardada. Aplica a pagos y saldos que se conviertan desde ahora.');
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No se pudo guardar la vigencia.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="financial-integrity-rate-rules ux-form" onSubmit={(event) => void save(event)}>
      <strong>Fuente oficial y vigencia de la tasa por moneda</strong>
      <p>
        Sin regla propia se usa la vigencia de la fuente oficial
        {sources.length
          ? ` (${sources.map((item) => `${item.code}: ${item.default_max_age_days} día(s)`).join(', ')})`
          : ''}
        .
      </p>
      <FormGrid columns={3}>
        <Field label="Moneda">
          <Select onChange={(event) => setCurrency(event.target.value)} value={currency}>
            {[...new Set([...acceptedCurrencies, 'VES'])].map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Fuente oficial">
          <Select onChange={(event) => setSourceCode(event.target.value)} value={sourceCode}>
            <option value="">Sin fuente fija</option>
            {currencySources.map((item) => (
              <option key={item.code} value={item.code}>
                {item.name} ({item.country_code})
              </option>
            ))}
          </Select>
        </Field>
        <Field hint="Entre 0 y 31 días." label="Vigencia (días)">
          <input
            className="input"
            max={31}
            min={0}
            onChange={(event) => setMaxAge(event.target.value)}
            type="number"
            value={maxAge}
          />
        </Field>
      </FormGrid>
      {rules.length ? (
        <ul className="financial-integrity-rate-rules__list">
          {rules.map((rule) => (
            <li key={rule.currency_code}>
              {rule.currency_code}: {rule.max_age_days} día(s)
              {rule.source_code ? ` · ${rule.source_code}` : ''}
            </li>
          ))}
        </ul>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      <FormActions>
        <Button disabled={busy} type="submit" variant="secondary">
          {busy ? 'Guardando…' : 'Guardar vigencia'}
        </Button>
      </FormActions>
    </form>
  );
}
