// Synthetic payments for the Release A required tests: the base fixture has none pending, and the
// review queue and movements tests need more than one page. Uses the fixture's own payer and
// reviewer through the public RPCs (anon key + password); no service role and no extra privileges.
const supabaseUrl = process.env.E2E_SUPABASE_URL;
const anonKey = process.env.E2E_SUPABASE_ANON_KEY;
const password = process.env.E2E_FIXTURE_PASSWORD;

const fail = (message) => {
  throw new Error(`Release A seed refused: ${message}`);
};

if (!supabaseUrl || !anonKey || !password) {
  fail('E2E_SUPABASE_URL, E2E_SUPABASE_ANON_KEY and E2E_FIXTURE_PASSWORD are required');
}
const target = new URL(supabaseUrl);
if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.port !== '54321') {
  fail(`only the local Supabase API at localhost:54321 is allowed, received ${target.host}`);
}

const PENDING = 12;
const condominium = '22222222-2222-4222-8222-222222222221';
const unit = '33333333-3333-4333-8333-333333333331';
const method = '77777777-7777-4777-8777-777777777771';

const post = async (path, body, token) => {
  const response = await fetch(new URL(path, supabaseUrl), {
    method: 'POST',
    headers: {
      apikey: anonKey,
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) fail(`${path} returned ${response.status}: ${text}`);
  return JSON.parse(text);
};
const signIn = async (email) =>
  (await post('/auth/v1/token?grant_type=password', { email, password })).access_token;

const payer = await signIn('habitta-e2e-payer@example.invalid');
const reviewer = await signIn('habitta-e2e-reviewer@example.invalid');

for (let index = 1; index <= PENDING; index += 1) {
  const reference = `QA-RELEASE-A-${String(index).padStart(2, '0')}`;
  const draft = await post(
    '/rest/v1/rpc/create_payment_draft',
    {
      target: condominium,
      target_unit: unit,
      target_method: method,
      submitted_for: null,
      payment_on: '2026-08-06',
      amount: `${index}.00`,
      currency: 'USD',
      payer: 'Habitta E2E Payer',
      reference_value: reference,
      notes_value: `Pago sintético ${reference}`,
      key: `habitta-release-a-${reference}`,
    },
    payer,
  );
  await post(
    '/rest/v1/rpc/submit_payment',
    { target: condominium, target_payment: draft.id },
    payer,
  );
  if (index <= 2) {
    await post(
      '/rest/v1/rpc/payment_transition',
      {
        target: condominium,
        target_payment: draft.id,
        next_status: 'under_review',
        reason: null,
      },
      reviewer,
    );
  }
}

console.log(`Release A seed: ${PENDING} synthetic pending payments created.`);
