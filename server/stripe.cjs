'use strict';
// Cartão com Stripe Payment Element dentro da página (fluxo "deferred intent"):
// o formulário carrega com o total do carrinho e o PaymentIntent só é criado
// no servidor quando o comprador clica em pagar, com o valor calculado aqui.
const Stripe = require('stripe');
const { createHmac, timingSafeEqual } = require('node:crypto');
const orders = require('./orders.cjs');

function settings(test) {
  const p = test ? 'STRIPE_TEST_' : 'STRIPE_';
  const key = process.env[p + 'RESTRICTED_KEY'] || process.env[p + 'SECRET_KEY'] || '';
  const publishable = process.env[p + 'PUBLISHABLE_KEY'] || '';
  const webhook = process.env[p + 'WEBHOOK_SECRET'] || '';
  const mode = test ? 'test' : 'live';
  const available = new RegExp('^(rk|sk)_' + mode + '_').test(key)
    && publishable.startsWith('pk_' + mode + '_')
    && !!(webhook && process.env.ORDER_ACCESS_SECRET && orders.storageReady());
  return { available, key, publishable, webhook };
}
function publicSettings(test) {
  const s = settings(test);
  return { available: s.available, publishableKey: s.available ? s.publishable : null };
}
function client(test) {
  const s = settings(test);
  if (!s.available) throw Error('not_configured');
  return new Stripe(s.key, { maxNetworkRetries: 1, timeout: 15000 });
}

function parameters(order) {
  return {
    amount: order.amount * 100,
    currency: 'mxn',
    // API atual da Stripe: métodos vêm do painel; sem redirecionamento (só cartão no formulário).
    automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
    description: 'Pack de Stickers – ' + order.lines.map(l => l.name).join(' + ').slice(0, 300),
    receipt_email: order.email,
    metadata: { project: 'stickers-pro-mx', order_id: order.id, plan: order.plan, bumps: (order.bumps || []).join(','), ...order.attribution },
  };
}

// Cria (ou reaproveita) o PaymentIntent do pedido e devolve o client secret.
async function intent(order, factory = client) {
  if (order.stripeClientSecret) return order;
  const pi = await factory(order.test).paymentIntents.create(parameters(order), { idempotencyKey: 'stickers-pi-' + order.id });
  if (pi.livemode !== !order.test || pi.currency !== 'mxn' || pi.amount !== order.amount * 100 || pi.metadata?.order_id !== order.id
    || typeof pi.client_secret !== 'string' || !pi.client_secret.startsWith(pi.id + '_secret_')) throw Error('payment_mismatch');
  await orders.linkIntent(pi.id, order.test, order.id);
  return orders.change(order.id, current => ({ ...current, paymentIntent: pi.id, stripeClientSecret: pi.client_secret, status: current.status === 'creating' ? 'pending' : current.status }));
}

function check(order, pi) {
  return pi.object === 'payment_intent' && pi.id === order.paymentIntent && pi.livemode === !order.test
    && pi.currency === 'mxn' && pi.amount === order.amount * 100 && pi.metadata?.order_id === order.id;
}

async function markFromIntent(order, pi, eventId) {
  if (!check(order, pi)) throw Error('payment_mismatch');
  return orders.change(order.id, current => {
    const events = current.events || [];
    if (eventId && events.includes(eventId)) return null;
    let status = current.status;
    if (pi.status === 'succeeded' && !['refunded', 'disputed'].includes(status)) status = 'paid';
    if (status === current.status && !eventId) return null;
    return {
      ...current,
      status,
      ...(eventId ? { events: [...events, eventId].slice(-64) } : {}),
      ...(status === 'paid' && !current.paidAt ? { paidAt: new Date().toISOString() } : {}),
      updatedAt: new Date().toISOString(),
    };
  });
}

// Usado pela página de obrigado se o webhook ainda não chegou.
async function reconcile(order, factory = client) {
  if (!order.paymentIntent) return order;
  const pi = await factory(order.test).paymentIntents.retrieve(order.paymentIntent);
  return markFromIntent(order, pi);
}

function signature(raw, header, test, now = Date.now()) {
  const secret = settings(test).webhook;
  if (!secret || typeof header !== 'string') return false;
  const parts = header.split(',').map(x => x.trim().split('='));
  const times = parts.filter(x => x[0] === 't');
  const values = parts.filter(x => x[0] === 'v1' && /^[a-f0-9]{64}$/.test(x[1] || ''));
  if (times.length !== 1 || !/^\d+$/.test(times[0][1]) || Math.abs(now / 1000 - Number(times[0][1])) > 300) return false;
  const expected = createHmac('sha256', secret).update(times[0][1] + '.').update(raw).digest();
  return values.some(([, v]) => timingSafeEqual(Buffer.from(v, 'hex'), expected));
}

async function handle(event, test) {
  if (typeof event.id !== 'string' || !event.id.startsWith('evt_')) throw Error('invalid_event');
  if (event.livemode !== !test) throw Error('environment');
  const object = event.data?.object;
  if (!object || object.livemode !== !test) throw Error('environment');

  if (event.type === 'payment_intent.succeeded') {
    const id = object.metadata?.order_id;
    if (object.metadata?.project !== 'stickers-pro-mx' || !orders.validId(id)) return null;
    const found = await orders.read(id);
    if (!found || found.data.test !== test) return null;
    return markFromIntent(found.data, object, event.id);
  }

  if (['charge.refunded', 'charge.dispute.created', 'charge.dispute.closed'].includes(event.type)) {
    const intentId = typeof object.payment_intent === 'string' ? object.payment_intent : object.payment_intent?.id;
    if (!intentId) return null;
    const orderId = await orders.orderForIntent(intentId, test);
    if (!orderId) return null;
    return orders.change(orderId, current => {
      const events = current.events || [];
      if (events.includes(event.id)) return null;
      let status = current.status;
      if (event.type === 'charge.refunded' && object.refunded === true) status = 'refunded';
      else if (event.type === 'charge.dispute.created' && status !== 'refunded') status = 'disputed';
      else if (event.type === 'charge.dispute.closed' && status === 'disputed') status = object.status === 'won' ? 'paid' : 'disputed';
      return { ...current, status, events: [...events, event.id].slice(-64), updatedAt: new Date().toISOString() };
    });
  }
  return null;
}

module.exports = { settings, publicSettings, parameters, intent, check, markFromIntent, reconcile, signature, handle };
