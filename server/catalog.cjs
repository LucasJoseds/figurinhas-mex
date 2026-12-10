'use strict';
// Catálogo e preços: a única fonte de verdade. O navegador nunca envia valores,
// só as chaves dos itens; o total é sempre calculado aqui.

const PLANS = {
  basico: {
    key: 'basico',
    name: 'Plan Básico',
    description: '+11,000 stickers para tus historias. Acceso por 6 meses.',
    amount: 69,
    deliveryEnv: 'DELIVERY_URL_BASICO',
  },
  premium: {
    key: 'premium',
    name: 'Plan Premium',
    description: '+11,000 stickers + los 3 bonos. Acceso de por vida.',
    amount: 109,
    anchor: 297,
    deliveryEnv: 'DELIVERY_URL_PREMIUM',
  },
};

const BUMPS = {
  filtros: {
    key: 'filtros',
    name: '+200 Filtros Premium para Fotos Perfectas',
    description: 'Más de 200 filtros premium para que tus fotos se vean bonitas, profesionales y listas para publicar en segundos.',
    amount: 29,
    anchor: 165,
    deliveryEnv: 'DELIVERY_URL_FILTROS',
  },
  videos: {
    key: 'videos',
    name: '+8,000 Videos para Impulsar tu Instagram',
    description: 'Videos de diversos nichos para usar en tu contenido. Mira cómo crece tu interacción y aumentan tus ventas.',
    amount: 29,
    anchor: 235,
    deliveryEnv: 'DELIVERY_URL_VIDEOS',
  },
  guiones: {
    key: 'guiones',
    name: '50 Guiones para Secuencias de Historias',
    description: 'Replica nuestros guiones validados en tus historias y vende mucho más.',
    amount: 25,
    anchor: 210,
    deliveryEnv: 'DELIVERY_URL_GUIONES',
  },
  canva: {
    key: 'canva',
    name: '30 Diseños Premium Editables en Canva',
    description: 'No pierdas más tiempo creando contenido ni te quedes sin ideas. Accede a diseños editables en Canva y empieza a publicar contenido profesional hoy mismo.',
    amount: 25,
    anchor: 210,
    deliveryEnv: 'DELIVERY_URL_CANVA',
  },
  calendario: {
    key: 'calendario',
    name: 'Calendario de Contenido con IA (30 días)',
    description: 'Copia y pega los mejores prompts para crear 30 días de contenido estratégico que conecta y vende todos los días.',
    amount: 19,
    anchor: 129,
    deliveryEnv: 'DELIVERY_URL_CALENDARIO',
  },
  metodo: {
    key: 'metodo',
    name: 'Método Instagram con Clientes 📢',
    description: 'Aprende a usar el botón “Promocionar” de Instagram de forma sencilla, aunque nunca hayas hecho un anuncio. Descubre cómo poner tu perfil frente a las personas correctas, atraer nuevos clientes y crecer en Instagram sin complicaciones.',
    amount: 35,
    anchor: 235,
    deliveryEnv: 'DELIVERY_URL_METODO',
  },
};

const BUMP_KEYS = Object.keys(BUMPS);
const ALL_BUMPS = {
  key: 'todas',
  name: '🎁 TODAS LAS OFERTAS DE ARRIBA',
  description: '🔥 ¡Llévate TODAS las ofertas de arriba! Descuento disponible solo en esta compra.',
  amount: 69,
  anchor: BUMP_KEYS.reduce((sum, k) => sum + BUMPS[k].amount, 0),
};

// Order bumps desligados por padrão (fase de teste). Para religar: ORDER_BUMPS=on na Vercel + redeploy.
function bumpsEnabled() { return /^(on|1|true|sim)$/i.test(process.env.ORDER_BUMPS || ''); }

// Recebe {plan, bumps:[...]} vindo do navegador e devolve o carrinho normalizado.
function cart(input) {
  if (!input || typeof input !== 'object') throw Error('invalid');
  const plan = PLANS[input.plan];
  if (!plan) throw Error('invalid');
  const raw = Array.isArray(input.bumps) && bumpsEnabled() ? input.bumps : [];
  if (raw.length > BUMP_KEYS.length + 1) throw Error('invalid');
  const chosen = new Set();
  for (const key of raw) {
    if (key !== 'todas' && !Object.hasOwn(BUMPS, key)) throw Error('invalid');
    chosen.add(key);
  }
  // "Todas" ou as seis individualmente: sempre cobra o combo, que é mais barato.
  const all = chosen.has('todas') || BUMP_KEYS.every(k => chosen.has(k));
  const lines = [{ key: plan.key, name: plan.name, amount: plan.amount }];
  if (all) {
    lines.push({ key: 'todas', name: 'Todas las ofertas extra', amount: ALL_BUMPS.amount });
  } else {
    for (const k of BUMP_KEYS) if (chosen.has(k)) lines.push({ key: k, name: BUMPS[k].name, amount: BUMPS[k].amount });
  }
  const bumps = all ? [...BUMP_KEYS] : BUMP_KEYS.filter(k => chosen.has(k));
  const total = lines.reduce((sum, l) => sum + l.amount, 0);
  return { plan: plan.key, bumps, all, lines, total, signature: plan.key + ':' + (all ? 'todas' : bumps.join(',')) };
}

// Links de entrega de cada item comprado. Ficam em variáveis de ambiente para
// não aparecerem no código público do site.
function deliveries(order) {
  const out = [];
  const plan = PLANS[order.plan];
  if (plan) out.push({ key: plan.key, name: plan.name, url: process.env[plan.deliveryEnv] || '' });
  for (const k of order.bumps || []) {
    const b = BUMPS[k];
    if (b) out.push({ key: k, name: b.name, url: process.env[b.deliveryEnv] || '' });
  }
  // DELIVERY_URL: link único (página de entrega com tudo) usado quando o item não tem link próprio.
  const fallback = process.env.DELIVERY_URL || '';
  const valid = u => (/^https:\/\//.test(u) ? u : '');
  const items = out.map(d => ({ ...d, url: valid(d.url) || valid(fallback) }));
  // Itens que caem no mesmo link viram um botão só.
  const seen = new Map();
  for (const d of items) {
    if (!d.url || !seen.has(d.url)) { seen.set(d.url || Symbol(), d); continue; }
    seen.set(d.url, { ...seen.get(d.url), name: 'Acceso a tu compra' });
  }
  return [...seen.values()];
}

function publicCatalog() {
  const strip = ({ deliveryEnv, ...rest }) => rest;
  return {
    plans: Object.fromEntries(Object.entries(PLANS).map(([k, v]) => [k, strip(v)])),
    bumps: bumpsEnabled() ? BUMP_KEYS.map(k => strip(BUMPS[k])) : [],
    all: bumpsEnabled() ? ALL_BUMPS : null,
  };
}

module.exports = { bumpsEnabled, PLANS, BUMPS, BUMP_KEYS, ALL_BUMPS, cart, deliveries, publicCatalog };
