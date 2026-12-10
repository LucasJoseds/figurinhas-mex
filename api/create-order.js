const http = require('../server/http.cjs');
const catalog = require('../server/catalog.cjs');
const orders = require('../server/orders.cjs');
const stripe = require('../server/stripe.cjs');
const xpag = require('../server/xpag.cjs');
const utmify = require('../server/utmify.cjs');
const leads = require('../server/leads.cjs');

const ERRORS = ['name', 'email', 'email_confirm', 'phone', 'invalid'];

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return http.json(res, 405, { error: 'method' }); }
  const origin = http.origin(req);
  if (!origin) return http.json(res, 400, { error: 'origin' });
  if (req.headers.origin !== origin) return http.json(res, 403, { error: 'origin' });

  let input;
  try {
    const raw = http.body(req);
    const person = http.customer(raw);
    const items = catalog.cart(raw.cart);
    if (!http.METHODS.includes(raw.method)) throw Error('invalid');
    input = { ...person, cart: items, method: raw.method, attempt: http.attempt(raw.attempt), test: raw.environment === 'test', attribution: http.attribution(raw.attribution), leadId: leads.validId(raw.leadId) ? raw.leadId : null };
  } catch (error) {
    return http.json(res, error.message === 'too_large' ? 413 : 400, { error: ERRORS.includes(error.message) ? error.message : 'invalid' });
  }

  const card = input.method === 'CARD';
  if (card ? !stripe.settings(input.test).available : !xpag.ready(input.test)) return http.json(res, 503, { error: 'not_configured' });

  try {
    const id = orders.idFor({ attempt: input.attempt, email: input.email, method: input.method, signature: input.cart.signature, test: input.test });
    let order = (await orders.read(id))?.data;
    if (!order) {
      await orders.rateLimit(http.identity(req));
      const fresh = {
        id, name: input.name, email: input.email, phone: input.phone,
        plan: input.cart.plan, bumps: input.cart.bumps, lines: input.cart.lines, amount: input.cart.total,
        currency: 'MXN', method: input.method, test: input.test, status: 'creating',
        createdAt: new Date().toISOString(), attribution: input.attribution, ip: http.identity(req), leadId: input.leadId,
      };
      if (await orders.insert(fresh)) {
        order = card ? fresh : await utmify.sync(await xpag.create(fresh, origin));
      } else {
        order = (await orders.read(id)).data;
      }
    }
    await leads.track(order);
    const access = orders.tokenFor(id);
    if (card && !['paid', 'refunded', 'disputed'].includes(order.status)) {
      try { order = await stripe.intent(order); }
      catch (error) {
        console.error('stripe_intent_failed', error.type || '', error.code || '', error.message);
        order = await orders.change(id, current => ({ ...current, status: 'creation_failed' }));
        if (input.test) return http.json(res, 502, { error: 'payment_unavailable', detail: String(error.code || error.message).slice(0, 200), order: orders.view(order), access });
        return http.json(res, error.message === 'not_configured' ? 503 : 502, { error: 'payment_unavailable', order: orders.view(order), access });
      }
      return http.json(res, 200, { order: orders.view(order), access, clientSecret: order.stripeClientSecret });
    }
    return http.json(res, 200, { order: orders.view(order), access });
  } catch (error) {
    console.error('create_order_failed', error.code || '', error.message);
    const code = ['rate_limited', 'not_configured'].includes(error.message) ? error.message : 'payment_unavailable';
    return http.json(res, code === 'rate_limited' ? 429 : 503, { error: code });
  }
};
