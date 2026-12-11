// Vista previa: datos sintéticos de Website y Marketing sobre el Supabase LOCAL.
// Usa los mismos RPC que Super Admin (como el Super Admin de vista previa) y el formulario público
// de demostración (como anon). Se niega con cualquier URL que no sea el Supabase local.
//   Planes: los del catálogo de la migración (mensual y anual), solo se informan.
//   Promociones: activa visible en el sitio, vencida, programada y desactivada.
//   Contenido: tres versiones publicadas (historial), la vigente en español e inglés con banner,
//              una publicación programada y un borrador pendiente.
//   Prospectos: dos solicitudes de demostración con campaña.
import { readFileSync } from 'node:fs';

const url = new URL(process.env.SUPABASE_URL ?? '');
const anonKey = process.env.SUPABASE_ANON_KEY;
const password = process.env.PREVIEW_PASSWORD;
const websiteJs = process.env.WEBSITE_JS;
if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.port !== '54321')
  throw new Error(`Solo se permite el Supabase local 127.0.0.1:54321, no ${url.host}`);
if (!anonKey || !password || !websiteJs)
  throw new Error('Faltan claves locales, contraseña o WEBSITE_JS');

const SUPER_ADMIN = 'habitta-preview-superadmin@example.invalid';

async function call(path, { method = 'GET', body, token = anonKey } = {}) {
  const response = await fetch(new URL(path, url), {
    method,
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok)
    throw new Error(`${method} ${path}: HTTP ${response.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

const session = await call('/auth/v1/token?grant_type=password', {
  method: 'POST',
  body: { email: SUPER_ADMIN, password },
});
const rpc = (name, args = {}) =>
  call(`/rest/v1/rpc/${name}`, { method: 'POST', body: args, token: session.access_token });

const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

// ------------------------------------------------------------------------------ planes
const catalog = await rpc('get_public_commercial_catalog_v1');
const plans = (catalog?.plans ?? []).map(
  (p) =>
    `${p.code} ${p.catalog_monthly_usd ?? p.monthly_usd}/${p.catalog_annual_usd ?? p.annual_usd} USD`,
);
console.log(
  `Planes del catálogo (mensual/anual): ${plans.join(' · ') || JSON.stringify(catalog).slice(0, 200)}`,
);

// ------------------------------------------------------------------------- promociones
const save = (promotion) => rpc('platform_save_promotion_v1', { p_promotion: promotion });
await save({
  code: 'BIENVENIDA20',
  kind: 'percentage',
  value: 20,
  duration_months: 3,
  valid_from: day(-10),
  valid_until: day(60),
  eligible_plan_codes: ['esencial', 'comunidad'],
  website_visible: true,
  website_label_es: '20 % de descuento los primeros 3 meses',
  website_label_en: '20% off your first 3 months',
  note: 'Vista previa: promoción activa visible en el sitio',
});
await save({
  code: 'VERANO10',
  kind: 'fixed',
  value: 10,
  currency: 'USD',
  duration_months: 1,
  valid_from: day(-90),
  valid_until: day(-30),
  note: 'Vista previa: promoción vencida',
});
await save({
  code: 'ANUAL15',
  kind: 'percentage',
  value: 15,
  duration_months: 12,
  valid_from: day(14),
  valid_until: day(120),
  eligible_billing_periods: ['annual'],
  website_visible: true,
  website_label_es: '15 % en el plan anual',
  website_label_en: '15% off annual billing',
  note: 'Vista previa: promoción programada (empieza en 14 días)',
});
const paused = await save({
  code: 'PILOTO5',
  kind: 'percentage',
  value: 5,
  duration_months: 1,
  valid_from: day(-5),
  note: 'Vista previa: promoción desactivada',
});
await rpc('platform_set_promotion_active_v1', { p_promotion_id: paused.id, p_active: false });
console.log(
  'Promociones: BIENVENIDA20 activa, VERANO10 vencida, ANUAL15 programada, PILOTO5 desactivada',
);

// ---------------------------------------------------------------------------- contenido
// Parte del contenido original que la consola usa como primer borrador (copia de vista previa).
const source = readFileSync(websiteJs, 'utf8');
const start = source.indexOf('const DEFAULT_CONTENT = ');
const end = source.indexOf('\n\n  const clone', start);
if (start < 0 || end < 0) throw new Error('No se encontró DEFAULT_CONTENT en website.js');
const base = new Function(`return ${source.slice(start + 24, end).replace(/;\s*$/, '')}`)();
const clone = (value) => JSON.parse(JSON.stringify(value));
// Un enlace vacío conserva el destino original del sitio (la Web App de la vista previa).
for (const locale of Object.values(base.locales)) {
  for (const link of [locale.hero.secondary_cta, locale.cta.secondary])
    if (/mihabitta\.com/.test(link.href) || !/^(https:|\/|#|mailto:|tel:)/.test(link.href))
      link.href = '';
}

async function saveDraft(content, note) {
  const overview = await rpc('platform_get_website_overview_v1');
  const draft = await rpc('platform_save_website_draft_v1', {
    p_content: content,
    p_note: note,
    p_expected_updated_at: overview.draft?.updated_at ?? null,
  });
  return draft;
}

async function publish(content, note, publishAt = null) {
  const draft = await saveDraft(content, note);
  return rpc('platform_publish_website_draft_v1', {
    p_expected_updated_at: draft.updated_at,
    p_publish_at: publishAt,
    p_note: note,
  });
}

const v1 = clone(base);
delete v1.locales.en;
await publish(v1, 'Versión inicial (solo español)');

const v2 = clone(base);
v2.locales.es.hero.lead =
  'Habitta reúne cuotas, pagos, residentes y comunicaciones en un solo lugar para que la administración avance sin hojas de cálculo.';
await publish(v2, 'Añade la versión en inglés');

const v3 = clone(v2);
v3.locales.es.banner = {
  enabled: true,
  text: 'Prueba Habitta {trial_days} días sin costo y usa BIENVENIDA20 al contratar.',
  link_label: 'Ver planes',
  link_href: '#precios',
};
v3.locales.en.banner = {
  enabled: true,
  text: 'Try Habitta free for {trial_days} days and use BIENVENIDA20 when you subscribe.',
  link_label: 'See plans',
  link_href: '#precios',
};
v3.locales.es.contact.phone = '+58 212 555 0100';
v3.locales.en.contact.phone = '+58 212 555 0100';
const live = await publish(v3, 'Banner de lanzamiento y teléfono de contacto');

const v4 = clone(v3);
v4.locales.es.banner.text = 'Nuevo: 15 % de descuento en el plan anual a partir del próximo mes.';
v4.locales.en.banner.text = 'New: 15% off annual billing starting next month.';
const scheduledAt = new Date(Date.now() + 3 * 86400000).toISOString();
await publish(v4, 'Campaña anual (programada)', scheduledAt);

const v5 = clone(v3);
v5.locales.es.faq.items = [
  ...v5.locales.es.faq.items,
  {
    question: '¿Puedo cambiar de plan más adelante?',
    answer: 'Sí. El cambio se aplica desde el siguiente período de facturación.',
  },
];
await saveDraft(v5, 'Borrador: nueva pregunta frecuente');
console.log(
  `Contenido: v${live.version_number} vigente (es+en, banner), 2 versiones anteriores, 1 programada para ${scheduledAt.slice(0, 16)}Z, 1 borrador`,
);

// ---------------------------------------------------------------------------- prospectos
const demo = (args) => call('/rest/v1/rpc/submit_demo_request', { method: 'POST', body: args });
await demo({
  p_contact_name: 'Luis Prospecto',
  p_contact_email: 'luis.prospecto@example.invalid',
  p_contact_phone: '+58 414 555 0101',
  p_company_name: 'Residencias El Parque (sintético)',
  p_unit_count_estimate: 48,
  p_message: 'Vimos la promoción BIENVENIDA20 y queremos conocer el plan Comunidad.',
  p_campaign: 'BIENVENIDA20',
});
await demo({
  p_contact_name: 'Ana Campaña',
  p_contact_email: 'ana.campana@example.invalid',
  p_contact_phone: null,
  p_company_name: 'Torre Mirador (sintético)',
  p_unit_count_estimate: 210,
  p_message: 'Llegamos desde el boletín de diciembre.',
  p_campaign: 'boletin-diciembre',
});
console.log('Prospectos: 2 solicitudes de demostración con campaña');
