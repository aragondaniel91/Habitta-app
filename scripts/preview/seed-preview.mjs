// Vista previa: Super Admin de prueba y datos sintéticos representativos sobre el Supabase LOCAL.
// Se niega con cualquier otra URL. Usa los mismos RPC que la consola y la app (como Super Admin o
// como administrador del cliente), salvo las suscripciones, que el fixture financiero no crea: se
// insertan con la clave de servicio local, solo en esta base de vista previa.
const url = new URL(process.env.SUPABASE_URL ?? '');
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const anonKey = process.env.SUPABASE_ANON_KEY;
const password = process.env.PREVIEW_PASSWORD;
if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.port !== '54321')
  throw new Error(`Solo se permite el Supabase local 127.0.0.1:54321, no ${url.host}`);
if (!serviceKey || !anonKey || !password) throw new Error('Faltan claves locales o la contraseña');

const SUPER_ADMIN = 'habitta-preview-superadmin@example.invalid';
const CUSTOMER_ADMIN = 'habitta-e2e-admin@example.invalid';
const ids = {
  primaryOrg: '11111111-1111-4111-8111-111111111111',
  crossOrg: '11111111-1111-4111-8111-111111111112',
  multiOrg: '11111111-1111-4111-8111-111111111113',
  primaryCondo: '22222222-2222-4222-8222-222222222221',
  isolationCondo: '22222222-2222-4222-8222-222222222222',
  crossCondo: '22222222-2222-4222-8222-222222222223',
  multiCondo: '22222222-2222-4222-8222-222222222224',
};

async function call(
  path,
  { method = 'GET', body, token = serviceKey, apikey = serviceKey, prefer } = {},
) {
  const response = await fetch(new URL(path, url), {
    method,
    headers: {
      apikey,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok)
    throw new Error(`${method} ${path}: HTTP ${response.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

async function signIn(email) {
  const session = await call('/auth/v1/token?grant_type=password', {
    method: 'POST',
    apikey: anonKey,
    token: anonKey,
    body: { email, password },
  });
  return (name, args = {}) =>
    call(`/rest/v1/rpc/${name}`, {
      method: 'POST',
      body: args,
      token: session.access_token,
      apikey: anonKey,
    });
}

const iso = (date) => date.toISOString().slice(0, 10);
const monthStart = (offset) => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
};
const monthEnd = (offset) => new Date(monthStart(offset + 1).getTime() - 86400000);

// ------------------------------------------------------------------------- Super Admin
const created = await call('/auth/v1/admin/users', {
  method: 'POST',
  body: {
    email: SUPER_ADMIN,
    password,
    email_confirm: true,
    user_metadata: { full_name: 'Super Admin (vista previa)' },
  },
});
await call('/rest/v1/platform_admins', {
  method: 'POST',
  body: { user_id: created.id ?? created.user?.id },
  prefer: 'return=minimal',
});
console.log(`Super Admin de vista previa creado: ${SUPER_ADMIN}`);

// ------------------------------------------------------------- subscriptions (preview only)
const plans = await call(
  '/rest/v1/plans?select=code,catalog_monthly_usd,catalog_annual_usd&order=sort_order',
);
const plan = (index) => plans[Math.min(index, plans.length - 1)];
const now = new Date();
const subscriptions = [
  {
    condo: ids.primaryCondo,
    status: 'active',
    commercial: 'confirmed',
    plan: plan(0),
    period: 'monthly',
    from: monthStart(-4),
  },
  {
    condo: ids.isolationCondo,
    status: 'trialing',
    commercial: 'not_yet_confirmed',
    plan: plan(1),
    period: 'monthly',
    from: monthStart(0),
    trial: true,
  },
  {
    condo: ids.crossCondo,
    status: 'past_due',
    commercial: 'confirmed',
    plan: plan(1),
    period: 'monthly',
    from: monthStart(-3),
  },
  {
    condo: ids.multiCondo,
    status: 'active',
    commercial: 'confirmed',
    plan: plan(2),
    period: 'annual',
    from: monthStart(0),
  },
];
for (const item of subscriptions) {
  const [row] = await call('/rest/v1/subscriptions?on_conflict=condominium_id', {
    method: 'POST',
    prefer: 'return=representation,resolution=merge-duplicates',
    body: {
      condominium_id: item.condo,
      status: item.status,
      commercial_status: item.commercial,
      trial_starts_at: item.trial ? new Date(now.getTime() - 20 * 86400000).toISOString() : null,
      trial_ends_at: item.trial ? new Date(now.getTime() + 10 * 86400000).toISOString() : null,
      current_period_end: item.trial ? null : iso(monthEnd(0)),
    },
  });
  const amount =
    item.period === 'annual' ? item.plan.catalog_annual_usd : item.plan.catalog_monthly_usd;
  await call('/rest/v1/subscription_terms', {
    method: 'POST',
    prefer: 'return=minimal',
    body: {
      subscription_id: row.id,
      plan_code: item.plan.code,
      contracted_period_amount: amount,
      currency: 'USD',
      billing_period: item.period,
      origin: 'catalog',
      catalog_reference_amount: amount,
      effective_from: iso(item.from),
    },
  });
}
console.log(`Suscripciones sintéticas: ${subscriptions.length}`);

// ---------------------------------------------------------------------- billing documents
const admin = await signIn(SUPER_ADMIN);
const account = await admin('platform_save_collection_account', {
  p_id: null,
  p_label: 'Cuenta de prueba USD',
  p_method: 'bank_transfer',
  p_currency: 'USD',
  p_instructions: 'Cuenta sintética de la vista previa. No recibir pagos reales.',
  p_is_active: true,
});
const primaryPrice = Number(plan(0).catalog_monthly_usd);
for (const offset of [-3, -2, -1]) {
  const invoice = await admin('platform_issue_saas_invoice', {
    p_organization: ids.primaryOrg,
    p_condominium: ids.primaryCondo,
    p_description: `Suscripción ${plan(0).code} · ${iso(monthStart(offset)).slice(0, 7)}`,
    p_period_start: iso(monthStart(offset)),
    p_period_end: iso(monthEnd(offset)),
    p_currency: 'USD',
    p_amount: primaryPrice,
    p_due_date: iso(new Date(monthStart(offset).getTime() + 9 * 86400000)),
  });
  await admin('platform_record_saas_payment', {
    p_invoice: invoice.id,
    p_amount: primaryPrice,
    p_currency: 'USD',
    p_received_on: iso(new Date(monthStart(offset).getTime() + 6 * 86400000)),
    p_method: 'bank_transfer',
    p_reference: `PV-${iso(monthStart(offset)).slice(0, 7)}`,
    p_collection_account: account.id,
  });
}
const overdue = await admin('platform_issue_saas_invoice', {
  p_organization: ids.crossOrg,
  p_condominium: ids.crossCondo,
  p_description: `Suscripción ${plan(1).code} · ${iso(monthStart(-1)).slice(0, 7)}`,
  p_period_start: iso(monthStart(-1)),
  p_period_end: iso(monthEnd(-1)),
  p_currency: 'USD',
  p_amount: Number(plan(1).catalog_monthly_usd),
  p_due_date: iso(new Date(monthStart(-1).getTime() + 9 * 86400000)),
  p_notes: 'Vencido a propósito para la vista previa.',
});
const run = await admin('platform_generate_subscription_invoices', {
  p_period_month: iso(monthStart(0)),
  p_dry_run: false,
});
const annual = run.find((row) => row.condominium_id === ids.multiCondo && row.invoice_id);
if (annual) {
  await admin('platform_record_saas_payment', {
    p_invoice: annual.invoice_id,
    p_amount: Math.round(Number(annual.amount) * 50) / 100,
    p_currency: 'USD',
    p_received_on: iso(now),
    p_method: 'zelle',
    p_reference: 'PV-ZELLE-1',
    p_collection_account: account.id,
  });
}
console.log(
  `Documentos de cobro: 3 pagados, 1 vencido (${overdue.invoice_number}), ${run.filter((row) => row.outcome === 'issued').length} del mes`,
);

// ------------------------------------------------------------------------------ support
const customer = await signIn(CUSTOMER_ADMIN);
const billingTicket = await customer('create_support_request', {
  p_condominium: ids.primaryCondo,
  p_category: 'billing',
  p_subject: 'Consulta sobre el documento de cobro del mes',
  p_description: 'Necesitamos confirmar si el documento de este mes incluye las unidades nuevas.',
});
await customer('create_support_request', {
  p_condominium: ids.primaryCondo,
  p_category: 'technical',
  p_subject: 'No se carga el comprobante de un pago',
  p_description: 'Un residente intentó subir un comprobante en PDF y la carga no terminó.',
});
await admin('add_support_request_message', {
  p_request: billingTicket.id,
  p_body:
    'Hola. Sí: el documento usa el término contratado vigente. Te confirmamos el detalle hoy.',
  p_internal: false,
});
await admin('add_support_request_message', {
  p_request: billingTicket.id,
  p_body: 'Revisar límite de unidades del plan antes de responder.',
  p_internal: true,
});
await admin('platform_update_support_request', {
  p_request: billingTicket.id,
  p_status: 'in_progress',
  p_priority: 'high',
  p_category: 'billing',
  p_assign_to_me: true,
  p_resolution: null,
});
await call('/rest/v1/rpc/submit_demo_request', {
  method: 'POST',
  apikey: anonKey,
  token: anonKey,
  body: {
    p_contact_name: 'María Demo',
    p_contact_email: 'maria.demo@example.invalid',
    p_contact_phone: '+58 000 000 0000',
    p_company_name: 'Residencias Ejemplo',
    p_unit_count_estimate: 120,
    p_message: 'Queremos ver una demostración para un conjunto de 120 apartamentos.',
  },
});
console.log('Soporte: 2 solicitudes de cliente y 1 demostración');

// ------------------------------------------------------------------------ communications
const template = await admin('platform_save_message_template', {
  p_id: null,
  p_name: 'Mantenimiento programado',
  p_title: 'Mantenimiento programado de Habitta',
  p_body:
    'Habitta tendrá una ventana de mantenimiento el próximo domingo de 2:00 a 3:00 a. m. La app puede no estar disponible durante ese período.',
});
const notice = await admin('platform_save_announcement', {
  p_id: null,
  p_title: 'Nuevo: documentos de cobro en tu cuenta',
  p_body:
    'Ya puedes consultar con tu ejecutivo de Habitta los documentos de cobro de tu suscripción.',
  p_kind: 'billing',
  p_audience: 'all_customers',
  p_organization: null,
  p_template: null,
  p_expires_at: new Date(now.getTime() + 30 * 86400000).toISOString(),
});
await admin('platform_publish_announcement', { p_id: notice.id });
await admin('platform_save_announcement', {
  p_id: null,
  p_title: template.title,
  p_body: template.body,
  p_kind: 'maintenance',
  p_audience: 'organization',
  p_organization: ids.primaryOrg,
  p_template: template.id,
  p_expires_at: null,
});
console.log('Comunicaciones: 1 plantilla, 1 aviso publicado, 1 borrador');

// ------------------------------------------------------------------------------- legal draft
await admin('platform_save_legal_document_draft', {
  p_id: null,
  p_kind: 'terms',
  p_language: 'es',
  p_version: '0.1',
  p_title: 'Términos y condiciones (borrador de vista previa)',
  p_body_markdown:
    '# Términos y condiciones\n\nBorrador sintético para revisar el flujo. No es un texto legal.',
  p_change_summary: 'Borrador inicial de vista previa',
  p_requires_reacceptance: false,
});
console.log('Legal: 1 borrador de Términos (no publicado)');

// ---------------------------------------------------------------- Release F: free pilot invitation
// The Worker sends no email in the preview, and by design (HAB-484) the console never sees the
// one-time link. To rehearse the pilot onboarding end to end, the kit issues one pilot invitation
// through the same RPC and writes its link to the preview's own run folder (local data only).
if (process.env.PREVIEW_APP_URL && process.env.PREVIEW_PILOT_LINK_FILE) {
  const { writeFileSync } = await import('node:fs');
  const pilot = await admin('create_customer_invitation_v3', {
    target_email: 'piloto-administradora@example.invalid',
    target_plan_code: 'comunidad',
    target_billing_period: 'monthly',
    target_reference: 'PILOTO-VISTA-PREVIA',
    target_notes: 'Invitación sintética de vista previa (Release F).',
    target_expires_at: new Date(Date.now() + 14 * 86400000).toISOString(),
    target_commercial_condition: 'free_pilot',
    target_pilot_months: 3,
  });
  const link = `${process.env.PREVIEW_APP_URL.replace(/\/$/, '')}/app/bienvenida?invitacion=${encodeURIComponent(pilot.token)}`;
  writeFileSync(process.env.PREVIEW_PILOT_LINK_FILE, `${link}\n`, { mode: 0o600 });
  console.log(
    'Altas: 1 invitación de piloto gratuito (3 meses); enlace en run/pilot-invitation-link',
  );
}
