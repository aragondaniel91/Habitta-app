const pricingStyles = document.createElement('link');
pricingStyles.rel = 'stylesheet';
pricingStyles.href = './pricing.css';
document.head.append(pricingStyles);

const menuButton = document.querySelector('.menu-toggle');
const menu = document.querySelector('#primary-menu');

function closeMenu() {
  if (!menuButton || !menu) return;
  menuButton.setAttribute('aria-expanded', 'false');
  menu.classList.remove('is-open');
  document.body.classList.remove('menu-open');
}

if (menuButton && menu) {
  menuButton.addEventListener('click', () => {
    const open = menuButton.getAttribute('aria-expanded') === 'true';
    menuButton.setAttribute('aria-expanded', String(!open));
    menu.classList.toggle('is-open', !open);
    document.body.classList.toggle('menu-open', !open);
  });

  menu.querySelectorAll('a').forEach((link) => link.addEventListener('click', closeMenu));
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeMenu();
  });
}

const year = document.querySelector('#year');
if (year) year.textContent = String(new Date().getFullYear());

// ------------------------------------------------------------------------------ endpoints
// Production reads the production Worker. A copy served from localhost (development and the
// founder's validation preview) may point at a local Worker with ?api=http://127.0.0.1:8787.
const PRODUCTION_API = 'https://habitta-api-prod.aragondaniel91.workers.dev';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);
const pageParams = new URLSearchParams(window.location.search);
const localApi = (() => {
  if (!LOCAL_HOSTS.has(window.location.hostname)) return null;
  try {
    const candidate = new URL(pageParams.get('api') || '');
    return LOCAL_HOSTS.has(candidate.hostname) ? candidate.origin : null;
  } catch {
    return null;
  }
})();
const apiUrl = (path) => `${localApi || PRODUCTION_API}${path}`;
const CATALOG_URL = 'https://habitta-api-prod.aragondaniel91.workers.dev/public/v1/plans';
const WEBSITE_PATH = '/public/v1/website';
const APP_URL = 'https://app.mihabitta.com/';
const pricingSection = document.querySelector('#precios');
const pricingGrid = pricingSection?.querySelector('.pricing-grid');

// ------------------------------------------------------------------------------ language
// Spanish is the document language. English is offered only when the live content has English.
const LANG_KEY = 'habitta-site-lang';
const UI = {
  es: {
    monthly: 'Mensual',
    annual: 'Anual',
    period: 'Periodo de facturación',
    currencyNote: 'Precios de catálogo en USD.',
    loading: 'Consultando planes y precios…',
    ready: (count) => `${count} planes disponibles · precios de catálogo en USD.`,
    perMonth: ' USD / mes',
    perYear: ' USD / año',
    upTo: (units) => `Hasta ${units} unidades`,
    more: (count) => `+ ${count} funcionalidades`,
    trial: 'Comenzar prueba gratis',
    trialFor: (name) => `Comenzar prueba gratis de ${name}`,
    trialDays: (days) => `${days} días de prueba gratis`,
    talk: 'Hablar con Habitta',
    guided: (name) => `Onboarding guiado ${name}`,
    promoLine: (code, price, unit, span) => `Con el código ${code}: ${price}${unit} ${span}`,
    months: (n) => `durante ${n} ${n === 1 ? 'mes' : 'meses'}`,
    years: (n) => (n === 1 ? 'el primer año' : `durante ${n} años`),
    plansLabel: 'PLANES',
    unavailableTitle: 'Precios temporalmente no disponibles.',
    unavailableText:
      'Podemos ayudarte a elegir el plan adecuado mientras restablecemos la consulta de catálogo.',
    unavailableAction: 'Solicitar información',
    unavailableStatus: 'No pudimos consultar el catálogo en este momento.',
    switchTo: 'English',
    switchLabel: 'Ver el sitio en inglés',
    preview: 'Vista previa · borrador sin publicar',
    previewForm: 'Envío desactivado en la vista previa.',
    sending: 'Enviando…',
    thanksRef: (ref) => `¡Gracias! Recibimos tu solicitud (${ref}). Te escribiremos pronto.`,
    thanks: '¡Gracias! Recibimos tu solicitud. Te escribiremos pronto.',
    tooMany: (email) =>
      `Recibimos varias solicitudes seguidas. Inténtalo más tarde o escríbenos a ${email}.`,
    failed: (email) => `No pudimos enviar la solicitud. Escríbenos a ${email}.`,
    phone: 'Teléfono',
  },
  en: {
    monthly: 'Monthly',
    annual: 'Annual',
    period: 'Billing period',
    currencyNote: 'Catalogue prices in USD.',
    loading: 'Loading plans and prices…',
    ready: (count) => `${count} plans available · catalogue prices in USD.`,
    perMonth: ' USD / month',
    perYear: ' USD / year',
    upTo: (units) => `Up to ${units} units`,
    more: (count) => `+ ${count} features`,
    trial: 'Start free trial',
    trialFor: (name) => `Start a free trial of ${name}`,
    trialDays: (days) => `${days}-day free trial`,
    talk: 'Talk to Habitta',
    guided: (name) => `Guided onboarding ${name}`,
    promoLine: (code, price, unit, span) => `With code ${code}: ${price}${unit} ${span}`,
    months: (n) => `for ${n} ${n === 1 ? 'month' : 'months'}`,
    years: (n) => (n === 1 ? 'for the first year' : `for ${n} years`),
    plansLabel: 'PLANS',
    unavailableTitle: 'Prices are temporarily unavailable.',
    unavailableText: 'We can help you choose the right plan while we restore the catalogue.',
    unavailableAction: 'Request information',
    unavailableStatus: 'We could not load the catalogue right now.',
    switchTo: 'Español',
    switchLabel: 'View the site in Spanish',
    preview: 'Preview · unpublished draft',
    previewForm: 'Sending is disabled in the preview.',
    sending: 'Sending…',
    thanksRef: (ref) => `Thank you! We received your request (${ref}). We will write soon.`,
    thanks: 'Thank you! We received your request. We will write soon.',
    tooMany: (email) => `We received several requests in a row. Try later or write to ${email}.`,
    failed: (email) => `We could not send the request. Write to us at ${email}.`,
    phone: 'Phone',
  },
};

const site = {
  lang: 'es',
  content: null, // the whole published (or previewed) document
  catalog: null, // { trialDays, plans, promotions }
  period: 'monthly',
  preview: false,
  salesEmail: 'hola@mihabitta.com',
};
const ui = () => UI[site.lang];

const availableLanguages = () =>
  site.content?.locales?.en && typeof site.content.locales.en === 'object' ? ['es', 'en'] : ['es'];

const chooseLanguage = () => {
  const available = availableLanguages();
  let wanted = pageParams.get('lang');
  if (!wanted) {
    try {
      wanted = localStorage.getItem(LANG_KEY);
    } catch {
      wanted = null;
    }
  }
  // Spanish-first: English is an explicit choice (the toggle or ?lang=en), never inferred from the
  // browser, because many Spanish-speaking customers browse with English-configured devices.
  return available.includes(wanted) ? wanted : 'es';
};

// Static text outside the CMS sections is translated in place and can be restored exactly.
const originalText = new WeakMap();
const originalAttributes = new WeakMap();
const TRANSLATED_ATTRIBUTES = ['aria-label', 'placeholder'];

function translateStatic(lang) {
  const dictionary = window.HABITTA_SITE_EN || {};
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    if (node.parentElement?.closest('script,style,[data-cms-owned]')) continue;
    if (!originalText.has(node)) originalText.set(node, node.nodeValue);
    const source = originalText.get(node);
    if (lang !== 'en') {
      if (node.nodeValue !== source) node.nodeValue = source;
      continue;
    }
    const key = source.replace(/\s+/g, ' ').trim();
    const english = dictionary[key];
    if (english) {
      const lead = source.match(/^\s*/)[0];
      const tail = source.match(/\s*$/)[0];
      node.nodeValue = `${lead}${english}${tail}`;
    }
  }
  for (const element of document.body.querySelectorAll('[aria-label],[placeholder]')) {
    if (element.closest('[data-cms-owned]')) continue;
    if (!originalAttributes.has(element)) {
      const values = {};
      for (const name of TRANSLATED_ATTRIBUTES) {
        if (element.hasAttribute(name)) values[name] = element.getAttribute(name);
      }
      originalAttributes.set(element, values);
    }
    for (const [name, source] of Object.entries(originalAttributes.get(element))) {
      element.setAttribute(name, lang === 'en' ? dictionary[source] || source : source);
    }
  }
  document.documentElement.lang = lang;
}

// --------------------------------------------------------------------------- CMS content
// Sections managed from Super Admin → Website y marketing. Each keeps its static markup as the
// default: an empty field means "keep what the page says". Text is always set with textContent and
// links/images are re-checked here even though Postgres already validated them on save.
const MANAGED = {
  hero: '.hero-copy',
  heroVisual: '.product-composition',
  benefits: '#seguridad .security-grid',
  pricingIntro: '#precios .centered-intro',
  pricingNote: '#precios .pricing-note',
  faq: '#preguntas',
  cta: '.final-cta',
  contact: '#contacto',
};
const snapshots = new Map();
// Static mail links outside the managed sections: remember their original target so a content or
// language change can always start from it.
const salesLinks = [...document.querySelectorAll('a[href^="mailto:hola@mihabitta.com"]')].map(
  (link) => ({
    link,
    href: link.getAttribute('href'),
    text: link.textContent,
  }),
);
for (const [key, selector] of Object.entries(MANAGED)) {
  const element = document.querySelector(selector);
  if (element) snapshots.set(key, { element, html: element.innerHTML });
}
const defaultHead = {
  title: document.title,
  description: document.querySelector('meta[name="description"]')?.getAttribute('content') ?? '',
  ogTitle: document.querySelector('meta[property="og:title"]')?.getAttribute('content') ?? '',
  ogDescription:
    document.querySelector('meta[property="og:description"]')?.getAttribute('content') ?? '',
};

const SAFE_HREF =
  /^(https:\/\/[^\s"<>\\]+|\/[^\s"<>\\]*|#[A-Za-z0-9_-]*|mailto:[^\s"<>\\]+|tel:\+?[0-9 ()-]{5,30})$/;
const SAFE_SRC =
  /^((\.\/|\/)[A-Za-z0-9._/-]+|https:\/\/[a-z0-9.-]+\/storage\/v1\/object\/public\/website-assets\/[A-Za-z0-9._/-]+|http:\/\/(127\.0\.0\.1|localhost)(:[0-9]+)?\/storage\/v1\/object\/public\/website-assets\/[A-Za-z0-9._/-]+)$/;
const SAFE_EMAIL = /^[^@\s"<>]+@[^@\s"<>]+\.[^@\s"<>]+$/;

const text = (value) => {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  const days = site.catalog?.trialDays;
  return days ? trimmed.replaceAll('{trial_days}', String(days)) : trimmed;
};
const href = (value) =>
  typeof value === 'string' && SAFE_HREF.test(value.trim()) ? value.trim() : '';
const list = (value) =>
  Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : [];

function setText(element, value) {
  const next = text(value);
  if (element && next) element.textContent = next;
}

function setEyebrow(element, value) {
  const next = text(value);
  if (!element || !next) return;
  element.replaceChildren(document.createElement('span'), document.createTextNode(next));
}

function setHeading(element, title, emphasis, lineBreak) {
  const main = text(title);
  const accent = text(emphasis);
  if (!element || (!main && !accent)) return;
  const children = [];
  if (main) children.push(document.createTextNode(main));
  if (main && accent)
    children.push(lineBreak ? document.createElement('br') : document.createTextNode(' '));
  if (accent) {
    const em = document.createElement('em');
    em.textContent = accent;
    children.push(em);
  }
  element.replaceChildren(...children);
}

function setLink(element, value) {
  if (!element || !value || typeof value !== 'object') return;
  const label = text(value.label);
  const target = href(value.href);
  if (target) element.setAttribute('href', target);
  if (label) {
    const arrow = element.querySelector('span[aria-hidden="true"]');
    element.replaceChildren(document.createTextNode(`${label}${arrow ? ' ' : ''}`));
    if (arrow) element.append(arrow);
  }
}

function setMeta(selector, value) {
  const meta = document.querySelector(selector);
  if (meta) meta.setAttribute('content', value);
}

function restoreManaged() {
  for (const { element, html } of snapshots.values()) {
    element.innerHTML = html; // the page's own static markup captured at load, never CMS data
    element.removeAttribute('data-cms-owned');
  }
  document.querySelector('.hero-image')?.remove();
  document.querySelector('.product-composition')?.removeAttribute('hidden');
  document.querySelector('.site-banner')?.remove();
  document.querySelector('.contact-phone')?.remove();
  for (const { link, href: original, text: label } of salesLinks) {
    if (!link.isConnected) continue;
    link.setAttribute('href', original);
    link.textContent = label;
  }
}

function applyContent(locale) {
  const c = locale || {};
  const seo = c.seo || {};
  document.title = text(seo.title) || defaultHead.title;
  setMeta('meta[name="description"]', text(seo.description) || defaultHead.description);
  setMeta('meta[property="og:title"]', text(seo.title) || defaultHead.ogTitle);
  setMeta('meta[property="og:description"]', text(seo.description) || defaultHead.ogDescription);

  const banner = c.banner || {};
  if (banner.enabled === true && text(banner.text)) {
    const bar = document.createElement('div');
    bar.className = 'site-banner';
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', site.lang === 'en' ? 'Announcement' : 'Anuncio');
    const inner = document.createElement('p');
    inner.className = 'shell';
    inner.append(document.createTextNode(text(banner.text)));
    const target = href(banner.link_href);
    if (target && text(banner.link_label)) {
      const link = document.createElement('a');
      link.href = target;
      link.textContent = text(banner.link_label);
      inner.append(document.createTextNode(' '), link);
    }
    bar.append(inner);
    document.body.prepend(bar);
  }

  const hero = c.hero || {};
  const heroCopy = snapshots.get('hero')?.element;
  if (heroCopy) {
    setEyebrow(heroCopy.querySelector('.eyebrow'), hero.eyebrow);
    setHeading(heroCopy.querySelector('h1'), hero.title, hero.title_emphasis, false);
    setText(heroCopy.querySelector('.lead'), hero.lead);
    const actions = heroCopy.querySelectorAll('.hero-actions a');
    setLink(actions[0], hero.primary_cta);
    setLink(actions[1], hero.secondary_cta);
    const note = heroCopy.querySelector('.hero-note');
    if (note && text(hero.note)) {
      const check = note.querySelector('.check');
      note.replaceChildren(
        ...(check ? [check, document.createTextNode(' ')] : []),
        text(hero.note),
      );
    }
    heroCopy.setAttribute('data-cms-owned', '');
  }
  // One hero image serves both languages unless the English content sets its own.
  const spanishImage = site.content?.locales?.es?.hero?.image || {};
  const ownImage = hero.image || {};
  const image = ownImage.src
    ? ownImage
    : { src: spanishImage.src, alt: ownImage.alt || spanishImage.alt };
  const imageSrc =
    typeof image.src === 'string' && SAFE_SRC.test(image.src.trim()) ? image.src.trim() : '';
  const composition = document.querySelector('.product-composition');
  if (imageSrc && composition) {
    const figure = document.createElement('figure');
    figure.className = 'hero-image';
    const img = document.createElement('img');
    img.src = imageSrc;
    img.alt = text(image.alt);
    img.loading = 'eager';
    img.decoding = 'async';
    figure.append(img);
    composition.setAttribute('hidden', '');
    composition.after(figure);
  }

  const benefits = c.benefits || {};
  const benefitsRoot = snapshots.get('benefits')?.element;
  if (benefitsRoot) {
    setEyebrow(benefitsRoot.querySelector('.eyebrow'), benefits.eyebrow);
    setText(benefitsRoot.querySelector('h2'), benefits.title);
    setText(benefitsRoot.querySelector('h2 + p'), benefits.lead);
    const items = list(benefits.items).filter((item) => text(item.title));
    const grid = benefitsRoot.querySelector('.trust-grid');
    if (grid && items.length) {
      const icons = ['◫', '⌁', '◌', '◇'];
      grid.replaceChildren(
        ...items.slice(0, 8).map((item, index) => {
          const article = document.createElement('article');
          const icon = document.createElement('span');
          icon.textContent = icons[index % icons.length];
          const heading = document.createElement('h3');
          heading.textContent = text(item.title);
          const body = document.createElement('p');
          body.textContent = text(item.text);
          article.append(icon, heading, body);
          return article;
        }),
      );
    }
    benefitsRoot.setAttribute('data-cms-owned', '');
  }

  const pricing = c.pricing || {};
  const intro = snapshots.get('pricingIntro')?.element;
  if (intro) {
    setEyebrow(intro.querySelector('.eyebrow'), pricing.eyebrow);
    setHeading(intro.querySelector('h2'), pricing.title, pricing.title_emphasis, true);
    setText(intro.querySelector('h2 + p'), pricing.lead);
    intro.setAttribute('data-cms-owned', '');
  }
  const pricingNote = snapshots.get('pricingNote')?.element;
  if (pricingNote && text(pricing.note)) {
    pricingNote.replaceChildren(document.createTextNode(text(pricing.note)));
    pricingNote.setAttribute('data-cms-owned', '');
  }

  const faq = c.faq || {};
  const faqRoot = snapshots.get('faq')?.element;
  if (faqRoot) {
    setEyebrow(faqRoot.querySelector('.eyebrow'), faq.eyebrow);
    setText(faqRoot.querySelector('h2'), faq.title);
    const items = list(faq.items).filter((item) => text(item.question) && text(item.answer));
    const faqList = faqRoot.querySelector('.faq-list');
    if (faqList && items.length) {
      faqList.replaceChildren(
        ...items.slice(0, 20).map((item) => {
          const details = document.createElement('details');
          const summary = document.createElement('summary');
          summary.textContent = text(item.question);
          const answer = document.createElement('p');
          answer.textContent = text(item.answer);
          details.append(summary, answer);
          return details;
        }),
      );
    }
    faqRoot.setAttribute('data-cms-owned', '');
  }

  const cta = c.cta || {};
  const ctaRoot = snapshots.get('cta')?.element;
  if (ctaRoot) {
    setEyebrow(ctaRoot.querySelector('.eyebrow'), cta.eyebrow);
    setHeading(ctaRoot.querySelector('h2'), cta.title, cta.title_emphasis, true);
    setText(ctaRoot.querySelector('h2 + p'), cta.lead);
    const actions = ctaRoot.querySelectorAll('.cta-actions a');
    setLink(actions[0], cta.primary);
    setLink(actions[1], cta.secondary);
    ctaRoot.setAttribute('data-cms-owned', '');
  }

  const contact = c.contact || {};
  const contactRoot = snapshots.get('contact')?.element;
  const email =
    typeof contact.sales_email === 'string' && SAFE_EMAIL.test(contact.sales_email.trim())
      ? contact.sales_email.trim()
      : '';
  site.salesEmail = email || 'hola@mihabitta.com';
  if (contactRoot) {
    setEyebrow(contactRoot.querySelector('.eyebrow'), contact.eyebrow);
    setText(contactRoot.querySelector('h2'), contact.title);
    const cards = contactRoot.querySelectorAll('.contact-grid article');
    if (cards[1] && text(contact.support_text)) {
      cards[1]
        .querySelector('p')
        ?.replaceChildren(document.createTextNode(text(contact.support_text)));
    }
    const phone = text(contact.phone);
    if (cards[0] && /^\+?[0-9 ()-]{5,30}$/.test(phone)) {
      const line = document.createElement('p');
      line.className = 'contact-phone';
      const link = document.createElement('a');
      link.href = `tel:${phone.replace(/[^+0-9]/g, '')}`;
      link.textContent = phone;
      line.append(document.createTextNode(`${ui().phone}: `), link);
      cards[0].append(line);
    }
    contactRoot.setAttribute('data-cms-owned', '');
  }
  // The sales address appears in several static links; keep their subjects, change the mailbox.
  if (email) {
    for (const link of document.querySelectorAll('a[href^="mailto:hola@mihabitta.com"]')) {
      link.setAttribute('href', link.getAttribute('href').replace('hola@mihabitta.com', email));
      if (link.textContent.trim() === 'hola@mihabitta.com') link.textContent = email;
    }
  }
}

// The approved desktop header has no room for another item, so the switch lives in the footer bar
// and inside the collapsible mobile menu; the desktop header stays exactly as designed.
function renderLanguageToggle() {
  document.querySelectorAll('.language-toggle').forEach((toggle) => toggle.remove());
  if (site.preview || availableLanguages().length < 2) return;
  const next = site.lang === 'en' ? 'es' : 'en';
  const placements = [
    [document.querySelector('.nav-actions'), 'language-toggle--menu', 'prepend'],
    [document.querySelector('.footer-bottom'), 'language-toggle--footer', 'append'],
  ];
  for (const [container, modifier, method] of placements) {
    if (!container) continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `text-link language-toggle ${modifier}`;
    button.lang = next;
    button.textContent = ui().switchTo;
    button.setAttribute('aria-label', ui().switchLabel);
    button.addEventListener('click', () => {
      try {
        localStorage.setItem(LANG_KEY, next);
      } catch {
        // The choice still applies to this page view.
      }
      renderSite(next);
    });
    container[method](button);
  }
}

// ------------------------------------------------------------------------------ pricing
const isPositiveNumber = (value) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const isPublicPlan = (plan) =>
  plan &&
  typeof plan === 'object' &&
  typeof plan.code === 'string' &&
  typeof plan.name === 'string' &&
  isPositiveNumber(plan.catalog_monthly_usd) &&
  isPositiveNumber(plan.catalog_annual_usd) &&
  Number.isInteger(plan.default_unit_limit) &&
  plan.default_unit_limit > 0 &&
  Number.isInteger(plan.sort_order) &&
  Array.isArray(plan.capabilities) &&
  plan.capabilities.every(
    (capability) =>
      capability &&
      typeof capability === 'object' &&
      typeof capability.code === 'string' &&
      typeof capability.domain === 'string' &&
      typeof capability.name === 'string',
  );

// Only these plans can be contracted without guided onboarding (create_self_service_trial_workspace_v1
// accepts no others). The catalogue flag can narrow this set, never widen it.
const SELF_SERVICE_PLAN_CODES = new Set(['esencial', 'comunidad']);
const isSelfService = (plan) =>
  SELF_SERVICE_PLAN_CODES.has(plan.code) && plan.self_service !== false;

const formatUsd = (amount) =>
  new Intl.NumberFormat(site.lang === 'en' ? 'en-US' : 'es-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(amount);

const appendText = (parent, tag, className, value) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = value;
  parent.append(element);
  return element;
};

const selfServiceSignupUrl = (planCode, period, promotionCode) => {
  const url = new URL(APP_URL);
  url.searchParams.set('signup', '1');
  url.searchParams.set('plan', planCode);
  url.searchParams.set('period', period);
  if (promotionCode) url.searchParams.set('promo', promotionCode);
  return url.toString();
};

// Promotions are redeemed at the self-service checkout, so only plans contracted that way show one.
const promotionFor = (plan, period) =>
  !isSelfService(plan)
    ? null
    : ((site.catalog?.promotions ?? []).find(
        (promotion) =>
          (!promotion.eligible_plan_codes || promotion.eligible_plan_codes.includes(plan.code)) &&
          (!promotion.eligible_billing_periods ||
            promotion.eligible_billing_periods.includes(period)),
      ) ?? null);

// The promotional price comes from the catalogue, computed by the same database function the
// checkout uses. The site never derives an amount itself (binary floating point once showed
// USD 3.95 where the checkout charged 3.96), and shows no price it was not given.
const promotionalAmount = (plan, period, promotion) => {
  const entry = (promotion.prices ?? []).find(
    (price) => price.plan_code === plan.code && price.billing_period === period,
  );
  return typeof entry?.amount === 'number' ? entry.amount : null;
};

const buildPricingControls = () => {
  if (!pricingSection || !pricingGrid) return null;

  pricingGrid.replaceChildren();
  pricingGrid.setAttribute('aria-busy', 'true');

  const controls = document.createElement('div');
  controls.className = 'pricing-controls';

  const toggle = document.createElement('div');
  toggle.className = 'billing-toggle';
  toggle.setAttribute('role', 'group');
  toggle.setAttribute('aria-label', 'Periodo de facturación');

  const monthly = document.createElement('button');
  monthly.type = 'button';
  monthly.className = 'billing-option is-active';
  monthly.dataset.period = 'monthly';
  monthly.setAttribute('aria-pressed', 'true');
  monthly.textContent = 'Mensual';

  const annual = document.createElement('button');
  annual.type = 'button';
  annual.className = 'billing-option';
  annual.dataset.period = 'annual';
  annual.setAttribute('aria-pressed', 'false');
  annual.textContent = 'Anual';

  toggle.append(monthly, annual);

  const note = document.createElement('p');
  note.className = 'pricing-currency-note';
  note.textContent = 'Precios de catálogo en USD.';

  controls.append(toggle, note);

  pricingGrid.before(controls);

  const status = document.createElement('div');
  status.className = 'pricing-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  appendText(status, 'span', 'pricing-status-dot', '');
  appendText(status, 'p', '', 'Consultando planes y precios…');
  pricingGrid.before(status);

  toggle.addEventListener('click', (event) => {
    const button = event.target.closest('[data-period]');
    if (!(button instanceof HTMLButtonElement)) return;
    const nextPeriod = button.dataset.period;
    if (nextPeriod !== 'monthly' && nextPeriod !== 'annual') return;
    site.period = nextPeriod;
    toggle.querySelectorAll('[data-period]').forEach((option) => {
      const active = option === button;
      option.classList.toggle('is-active', active);
      option.setAttribute('aria-pressed', String(active));
    });
    renderCatalog();
  });

  return { toggle, monthly, annual, note, status };
};

const localizePricingControls = (controls) => {
  if (!controls) return;
  controls.toggle.setAttribute('aria-label', ui().period);
  controls.monthly.textContent = ui().monthly;
  controls.annual.textContent = ui().annual;
  controls.note.textContent = ui().currencyNote;
  const copy = controls.status.querySelector('p');
  if (copy && site.catalog?.plans) copy.textContent = ui().ready(site.catalog.plans.length);
  else if (copy && !controls.status.classList.contains('is-error')) copy.textContent = ui().loading;
};

const planContent = (code) => {
  const plans = site.content?.locales?.[site.lang]?.pricing?.plans;
  return plans && typeof plans === 'object' && plans[code] && typeof plans[code] === 'object'
    ? plans[code]
    : {};
};

const featuredPlanCode = () => {
  const featured = site.content?.locales?.[site.lang]?.pricing?.featured_plan;
  return typeof featured === 'string' && featured ? featured : 'comunidad';
};

const renderPlan = (plan, period) => {
  const extra = planContent(plan.code);
  const featured = plan.code === featuredPlanCode();
  const article = document.createElement('article');
  article.dataset.planCode = plan.code;
  if (featured) article.classList.add('featured-plan');

  const badge =
    text(extra.badge) || (plan.code === 'comunidad' && featured ? 'PARA LA OPERACIÓN DIARIA' : '');
  if (badge)
    appendText(
      article,
      'p',
      'plan-badge',
      site.lang === 'en' && !text(extra.badge) ? 'FOR DAILY OPERATIONS' : badge,
    );

  appendText(article, 'h3', 'plan-name', plan.name);
  if (text(extra.tagline)) appendText(article, 'p', 'plan-tagline', text(extra.tagline));

  const price = period === 'annual' ? plan.catalog_annual_usd : plan.catalog_monthly_usd;
  const unit = period === 'annual' ? ui().perYear : ui().perMonth;
  const priceRow = document.createElement('p');
  priceRow.className = 'plan-price';
  appendText(priceRow, 'strong', '', formatUsd(price));
  appendText(priceRow, 'span', '', unit);
  article.append(priceRow);

  const promotion = promotionFor(plan, period);
  const promotionPrice = promotion ? promotionalAmount(plan, period, promotion) : null;
  if (promotion && promotionPrice !== null) {
    const box = document.createElement('div');
    box.className = 'plan-promotion';
    const label =
      site.lang === 'en' && promotion.label_en ? promotion.label_en : promotion.label_es;
    appendText(box, 'p', 'plan-promotion-label', label);
    const span =
      period === 'annual'
        ? ui().years(Math.max(1, Math.ceil(promotion.duration_months / 12)))
        : ui().months(promotion.duration_months);
    appendText(
      box,
      'p',
      'plan-promotion-price',
      ui().promoLine(promotion.code, formatUsd(promotionPrice), unit, span),
    );
    article.append(box);
  }

  appendText(article, 'p', 'plan-limit', ui().upTo(plan.default_unit_limit));
  if (isSelfService(plan) && site.catalog?.trialDays) {
    appendText(article, 'p', 'plan-trial', ui().trialDays(site.catalog.trialDays));
  }

  const listElement = document.createElement('ul');
  const features = Array.isArray(extra.features) ? extra.features.map(text).filter(Boolean) : [];
  if (features.length) {
    features.slice(0, 8).forEach((feature) => appendText(listElement, 'li', '', feature));
  } else {
    const visibleCapabilities = plan.capabilities.slice(0, 4);
    visibleCapabilities.forEach((capability) => appendText(listElement, 'li', '', capability.name));
    if (plan.capabilities.length > visibleCapabilities.length) {
      appendText(
        listElement,
        'li',
        'plan-more',
        ui().more(plan.capabilities.length - visibleCapabilities.length),
      );
    }
  }
  article.append(listElement);

  const link = document.createElement('a');
  link.className = featured ? 'button' : 'button button-outline';
  if (isSelfService(plan)) {
    link.href = selfServiceSignupUrl(plan.code, period, promotion?.code);
    link.textContent = 'Comenzar prueba gratis';
    if (site.lang === 'en') link.textContent = UI.en.trial;
    link.setAttribute('aria-label', ui().trialFor(plan.name));
  } else {
    link.href = `mailto:${site.salesEmail}?subject=${encodeURIComponent(ui().guided(plan.name))}`;
    link.textContent = 'Hablar con Habitta';
    if (site.lang === 'en') link.textContent = UI.en.talk;
  }
  article.append(link);

  return article;
};

function renderCatalog() {
  if (!pricingGrid || !site.catalog?.plans) return;
  const fragment = document.createDocumentFragment();
  site.catalog.plans.forEach((plan) => fragment.append(renderPlan(plan, site.period)));
  pricingGrid.replaceChildren(fragment);
  pricingGrid.setAttribute('aria-busy', 'false');
}

const renderCatalogUnavailable = (status) => {
  if (!pricingGrid) return;
  pricingGrid.replaceChildren();
  pricingGrid.setAttribute('aria-busy', 'false');
  pricingGrid.classList.add('pricing-grid-unavailable');

  const card = document.createElement('article');
  card.className = 'pricing-unavailable';
  appendText(card, 'p', 'card-label', ui().plansLabel);
  appendText(
    card,
    'h3',
    '',
    site.lang === 'en' ? ui().unavailableTitle : 'Precios temporalmente no disponibles.',
  );
  appendText(card, 'p', '', ui().unavailableText);
  const link = document.createElement('a');
  link.className = 'button button-outline';
  link.href = `mailto:${site.salesEmail}?subject=Información%20sobre%20planes%20Habitta`;
  link.textContent = ui().unavailableAction;
  card.append(link);
  pricingGrid.append(card);

  if (status) {
    status.classList.add('is-error');
    const copy = status.querySelector('p');
    if (copy) copy.textContent = ui().unavailableStatus;
  }
};

// The website endpoint carries plans, trial length and website promotions. If it is unavailable
// (for instance before the Worker that serves it is deployed), the original catalogue still works.
const validPromotion = (promotion) =>
  promotion &&
  typeof promotion.code === 'string' &&
  /^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(promotion.code) &&
  typeof promotion.label_es === 'string' &&
  Number.isInteger(promotion.duration_months) &&
  ((promotion.kind === 'percentage' &&
    isPositiveNumber(promotion.percentage_off) &&
    promotion.percentage_off <= 100) ||
    (promotion.kind === 'fixed' &&
      isPositiveNumber(promotion.fixed_amount) &&
      promotion.currency === 'USD'));

const fetchWebsite = async () => {
  const response = await fetch(apiUrl(WEBSITE_PATH), { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error('website unavailable');
  const payload = await response.json();
  const catalog = payload?.catalog;
  if (
    !catalog ||
    catalog.currency !== 'USD' ||
    !Array.isArray(catalog.plans) ||
    catalog.plans.length === 0 ||
    !catalog.plans.every(isPublicPlan)
  ) {
    throw new Error('invalid website catalogue');
  }
  return {
    catalog: {
      trialDays: Number.isInteger(catalog.trial_days) ? catalog.trial_days : null,
      plans: [...catalog.plans].sort((a, b) => a.sort_order - b.sort_order),
      promotions: Array.isArray(catalog.promotions)
        ? catalog.promotions.filter(validPromotion)
        : [],
    },
    content:
      payload.content && payload.content.content && typeof payload.content.content === 'object'
        ? payload.content.content
        : null,
  };
};

const fetchLegacyCatalog = async () => {
  const response = await fetch(localApi ? apiUrl('/public/v1/plans') : CATALOG_URL, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) throw new Error('catalogue unavailable');

  const payload = await response.json();
  if (
    !payload ||
    payload.currency !== 'USD' ||
    !Array.isArray(payload.plans) ||
    payload.plans.length === 0 ||
    !payload.plans.every(isPublicPlan)
  ) {
    throw new Error('invalid catalogue');
  }
  return {
    trialDays: null,
    plans: [...payload.plans].sort((a, b) => a.sort_order - b.sort_order),
    promotions: [],
  };
};

let pricingControls = null;

function renderSite(lang) {
  site.lang = lang;
  restoreManaged();
  translateStatic(lang);
  applyContent(site.content?.locales?.[lang] ?? null);
  renderLanguageToggle();
  localizePricingControls(pricingControls);
  // The static FAQ states the trial length; keep it equal to the configured one.
  if (site.catalog?.trialDays) {
    document.querySelectorAll('[data-trial-days]').forEach((element) => {
      element.textContent = String(site.catalog.trialDays);
    });
  }
  if (site.catalog?.plans) renderCatalog();
  else if (pricingControls?.status.classList.contains('is-error'))
    renderCatalogUnavailable(pricingControls.status);
  if (site.preview) renderPreviewRibbon();
}

// ------------------------------------------------------------------------------ preview
// Super Admin shows the draft by framing this page with ?preview=1 and handing the draft over with
// postMessage. The draft never travels through a public URL, and only the Super Admin origins (or a
// local copy talking to a local console) are believed.
const ADMIN_ORIGINS = new Set([
  'https://admin.mihabitta.com',
  'https://admin-preview.mihabitta.com',
]);
const previewParentOrigin = (() => {
  if (pageParams.get('preview') !== '1' || window.parent === window) return null;
  // ancestorOrigins where the browser has it; otherwise the referrer, which the console's iframe
  // sends as its bare origin (referrerpolicy="origin").
  let origin = null;
  try {
    origin = new URL(window.location.ancestorOrigins?.[0] || document.referrer).origin;
  } catch {
    return null;
  }
  if (ADMIN_ORIGINS.has(origin)) return origin;
  const localParent = LOCAL_HOSTS.has(new URL(origin).hostname);
  return localParent && LOCAL_HOSTS.has(window.location.hostname) ? origin : null;
})();
site.preview = Boolean(previewParentOrigin);

function renderPreviewRibbon() {
  document.querySelector('.preview-ribbon')?.remove();
  const ribbon = document.createElement('div');
  ribbon.className = 'preview-ribbon';
  ribbon.setAttribute('role', 'note');
  ribbon.textContent = ui().preview;
  document.body.append(ribbon);
}

if (site.preview) {
  window.addEventListener('message', (event) => {
    if (event.origin !== previewParentOrigin || event.source !== window.parent) return;
    const message = event.data;
    if (!message || message.type !== 'habitta:website-preview') return;
    const content = message.content;
    site.content = content && typeof content === 'object' && content.locales ? content : null;
    renderSite(message.lang === 'en' && availableLanguages().includes('en') ? 'en' : 'es');
  });
}

// ------------------------------------------------------------------------------ startup
async function start() {
  pricingControls = buildPricingControls();
  try {
    const website = await fetchWebsite();
    site.catalog = website.catalog;
    if (!site.preview) site.content = website.content;
  } catch {
    try {
      site.catalog = await fetchLegacyCatalog();
    } catch {
      site.catalog = null;
      if (pricingControls) renderCatalogUnavailable(pricingControls.status);
    }
  }
  if (site.catalog?.plans) pricingControls?.status.classList.add('is-ready');
  renderSite(site.preview ? 'es' : chooseLanguage());
  if (site.preview)
    window.parent.postMessage({ type: 'habitta:website-preview-ready' }, previewParentOrigin);
}

void start();

// CR-D: demo request form. Posts to the Worker, which rate-limits it and stores it in the Super
// Admin support queue. The honeypot field stays empty for people. Website & Marketing: it also
// sends the campaign that brought the visitor (utm_campaign, or a promotion code on the link).
const DEMO_URL = 'https://habitta-api-prod.aragondaniel91.workers.dev/public/v1/demo-requests';
const demoForm = document.querySelector('#demo-form');
const demoStatus = document.querySelector('#demo-status');
const campaign = (() => {
  const value = (pageParams.get('utm_campaign') || pageParams.get('promo') || '').trim();
  return /^[A-Za-z0-9 _.:/-]{1,120}$/.test(value) ? value : '';
})();

if (demoForm instanceof HTMLFormElement && demoStatus) {
  demoForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (site.preview) {
      demoStatus.textContent = ui().previewForm;
      return;
    }
    if (!demoForm.reportValidity()) return;
    const data = new FormData(demoForm);
    const button = demoForm.querySelector('button[type="submit"]');
    if (button) button.disabled = true;
    demoStatus.textContent = ui().sending;
    try {
      const response = await fetch(localApi ? apiUrl('/public/v1/demo-requests') : DEMO_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          name: String(data.get('name') ?? ''),
          email: String(data.get('email') ?? ''),
          phone: String(data.get('phone') ?? ''),
          company: String(data.get('company') ?? ''),
          units: data.get('units') ? Number(data.get('units')) : undefined,
          message: String(data.get('message') ?? ''),
          website: String(data.get('website') ?? ''),
          campaign: campaign || undefined,
        }),
      });
      if (response.status === 429) {
        // Fallback contact: hola@mihabitta.com unless the published content names another inbox.
        demoStatus.textContent = ui().tooMany(site.salesEmail);
      } else if (!response.ok) {
        throw new Error('demo request failed');
      } else {
        const payload = await response.json().catch(() => ({}));
        demoForm.reset();
        demoStatus.textContent = payload.reference
          ? ui().thanksRef(payload.reference)
          : ui().thanks;
      }
    } catch {
      demoStatus.textContent = ui().failed(site.salesEmail);
    } finally {
      if (button) button.disabled = false;
    }
  });
}
