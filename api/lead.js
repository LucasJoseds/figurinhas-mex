// Recebe nome + email assim que a pessoa preenche (antes de clicar em pagar).
const http = require('../server/http.cjs');
const catalog = require('../server/catalog.cjs');
const orders = require('../server/orders.cjs');
const leads = require('../server/leads.cjs');

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return http.json(res, 405, { error: 'method' }); }
  const origin = http.origin(req);
  if (!origin || req.headers.origin !== origin) return http.json(res, 403, { error: 'origin' });
  if (!orders.storageReady()) return http.json(res, 503, { error: 'not_configured' });
  let input, id;
  try {
    const raw = http.body(req);
    id = String(raw.leadId || '');
    if (!leads.validId(id)) throw Error('invalid');
    const person = http.customer({ name: raw.name, email: raw.email });
    const items = catalog.cart(raw.cart);
    input = { name: person.name, email: person.email, plan: items.plan, bumps: items.bumps, amount: items.total,
      attribution: http.attribution(raw.attribution), test: raw.environment === 'test', ip: http.identity(req) };
  } catch {
    return http.json(res, 400, { error: 'invalid' });
  }
  try {
    await orders.rateLimit('lead:' + http.identity(req), 40);
    await leads.save(id, input);
    return http.json(res, 200, { ok: true });
  } catch (error) {
    return http.json(res, error.message === 'rate_limited' ? 429 : 500, { error: 'unavailable' });
  }
};
