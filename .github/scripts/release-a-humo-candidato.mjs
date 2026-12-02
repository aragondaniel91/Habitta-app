// Prueba básica del Worker del candidato sobre la base que dejó la aplicación anterior (sin reinicio).
// Solo imprime códigos HTTP y conteos; nunca tokens. Datos y usuarios sintéticos del fixture local.
const supabase = process.env.E2E_SUPABASE_URL;
const anon = process.env.E2E_SUPABASE_ANON_KEY;
const password = process.env.E2E_FIXTURE_PASSWORD;
const api = process.env.E2E_API_BASE_URL ?? 'http://127.0.0.1:8787';
const primary = '22222222-2222-4222-8222-222222222221';
const isolation = '22222222-2222-4222-8222-222222222222';
for (const [k, v] of Object.entries({ supabase, anon, password }))
  if (!v) throw new Error(`falta ${k}`);
for (const u of [supabase, api]) {
  const h = new URL(u).hostname;
  if (h !== '127.0.0.1' && h !== 'localhost') throw new Error('solo destinos locales');
}

const login = async (email) => {
  const r = await fetch(`${supabase}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: anon, 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!r.ok) throw new Error(`login ${email.split('@')[0]}: ${r.status}`);
  return (await r.json()).access_token;
};
const get = async (token, path) =>
  (await fetch(`${api}${path}`, { headers: { authorization: `Bearer ${token}` } })).status;

const admin = await login('habitta-e2e-admin@example.invalid');
const other = await login('habitta-e2e-isolation@example.invalid');
const checks = [
  [
    'admin: indicadores de su condominio',
    await get(admin, `/v1/condominiums/${primary}/payments/summary`),
    (s) => s === 200,
  ],
  [
    'admin: indicadores de otro condominio',
    await get(admin, `/v1/condominiums/${isolation}/payments/summary`),
    (s) => s === 403 || s === 404,
  ],
  [
    'aislado: indicadores del condominio principal',
    await get(other, `/v1/condominiums/${primary}/payments/summary`),
    (s) => s === 403 || s === 404,
  ],
  [
    'aislado: cola del condominio principal',
    await get(other, `/v1/condominiums/${primary}/payments/review-queue`),
    (s) => s === 403 || s === 404,
  ],
];
let bad = 0;
for (const [name, status, ok] of checks) {
  const pass = ok(status);
  if (!pass) bad++;
  console.log(`${pass ? 'OK   ' : 'FALLO'} ${name}: HTTP ${status}`);
}
process.exit(bad ? 1 : 0);
