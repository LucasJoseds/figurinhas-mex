'use strict';
process.env.ORDER_BUMPS = 'on';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { createHmac } = require('node:crypto');

// Vercel Blob em memória.
const blobs = new Map();
class BlobPreconditionFailedError extends Error {}
class BlobAlreadyExistsError extends Error {}
let seq = 0;
const sdk = {
  BlobPreconditionFailedError, BlobAlreadyExistsError,
  get: async path => { const r = blobs.get(path); return r ? { stream: new Response(r.value).body, blob: { etag: r.etag } } : null; },
  put: async (path, value, options) => {
    const old = blobs.get(path);
    if (old && !options.allowOverwrite) throw new BlobAlreadyExistsError();
    if (options.ifMatch && options.ifMatch !== old?.etag) throw new BlobPreconditionFailedError();
    blobs.set(path, { value, etag: String(++seq) });
    return { etag: String(seq) };
  },
};
const original = Module._load;
Module._load = function (name, ...rest) { return name === '@vercel/blob' ? sdk : original.call(this, name, ...rest); };

Object.assign(process.env, {
  ORDER_ACCESS_SECRET: 'test-secret', BLOB_READ_WRITE_TOKEN: 'mock',
  XPAG_CLIENT_ID: 'live-id', XPAG_CLIENT_SECRET: 'live-secret',
  STRIPE_SECRET_KEY: 'sk_live_x', STRIPE_PUBLISHABLE_KEY: 'pk_live_x', STRIPE_WEBHOOK_SECRET: 'whsec_live',
  DELIVERY_URL_PREMIUM: 'https://drive.google.com/premium', DELIVERY_URL_FILTROS: 'https://drive.google.com/filtros',
  RESEND_API_KEY: 're_x', EMAIL_FROM: 'Stickers <acceso@example.com>',
});
const catalog = require('../server/catalog.cjs');
const orders = require('../server/orders.cjs');
const http = require('../server/http.cjs');
const xpag = require('../server/xpag.cjs');
const stripe = require('../server/stripe.cjs');
const fulfill = require('../server/fulfill.cjs');
const createOrder = require('../api/create-order.js');
Module._load = original;

function baseOrder(extra = {}) {
  const c = catalog.cart({ plan: 'premium', bumps: ['filtros'] });
  return { id: 'sp_' + 'a'.repeat(40), name: 'Ana López', email: 'ana@example.com', phone: '+525512345678', plan: c.plan, bumps: c.bumps, lines: c.lines, amount: c.total, currency: 'MXN', method: 'SPEI', test: false, status: 'creating', ...extra };
}

test('preços vêm só do servidor e o combo "todas" é aplicado', () => {
  assert.equal(catalog.cart({ plan: 'basico' }).total, 69);
  assert.equal(catalog.cart({ plan: 'premium' }).total, 109);
  assert.equal(catalog.cart({ plan: 'premium', bumps: ['filtros', 'calendario'] }).total, 109 + 29 + 19);
  assert.equal(catalog.cart({ plan: 'premium', bumps: ['todas'] }).total, 178);
  assert.equal(catalog.cart({ plan: 'basico', bumps: catalog.BUMP_KEYS }).total, 69 + 69, 'as seis individuais viram o combo');
  assert.deepEqual(catalog.cart({ plan: 'premium', bumps: ['todas'] }).bumps, catalog.BUMP_KEYS);
  assert.throws(() => catalog.cart({ plan: 'gratis' }));
  assert.throws(() => catalog.cart({ plan: 'basico', bumps: ['xyz'] }));
  assert.equal(catalog.ALL_BUMPS.anchor, 162);
});

test('dados do comprador: telefone do México, email e confirmação', () => {
  assert.equal(http.customer({ name: 'Ana López', email: 'a@b.mx', phone: '55 1234 5678' }).phone, '+525512345678');
  assert.equal(http.customer({ name: 'Ana López', email: 'a@b.mx', phone: '+52 1 55 1234 5678' }).phone, '+525512345678');
  assert.throws(() => http.customer({ name: 'Ana López', email: 'a@b.mx', phone: '1234' }), /phone/);
  assert.equal(http.customer({ name: 'Ana López', email: 'a@b.mx' }).phone, '', 'telefone é opcional');
  assert.throws(() => http.customer({ name: 'Ana López', email: 'sem-arroba' }), /email/);
  assert.throws(() => http.customer({ name: 'Ana López', email: 'a@b.mx', emailConfirm: 'x@b.mx', phone: '5512345678' }), /email_confirm/);
  assert.throws(() => http.customer({ name: 'A', email: 'a@b.mx', phone: '5512345678' }), /name/);
});

test('token de um pedido não abre outro', () => {
  const a = orders.idFor({ attempt: 'x', email: 'a@b.mx', method: 'SPEI', signature: 'premium:', test: false });
  const b = orders.idFor({ attempt: 'x', email: 'a@b.mx', method: 'SPEI', signature: 'premium:filtros', test: false });
  assert.notEqual(a, b);
  assert.equal(orders.authorized(a, orders.tokenFor(a)), true);
  assert.equal(orders.authorized(b, orders.tokenFor(a)), false);
});

test('SPEI: cria cobrança com o total do carrinho e confirma pelo webhook', async () => {
  const order = baseOrder({ id: 'sp_' + '1'.repeat(40) });
  await orders.insert(order);
  let sent;
  const fetcher = async (url, init) => { sent = JSON.parse(init.body); return new Response(JSON.stringify({ transaction_id: 'tx_1', clabe: '646180000000000001', bank_name: 'STP', beneficiary: 'XPag Pagamentos', status: 'pending' })); };
  const saved = await xpag.create(order, 'https://stickers.mx', fetcher);
  assert.equal(sent.amount, 138);
  assert.equal(sent.external_id, order.id);
  assert.equal(saved.status, 'pending');
  assert.equal(saved.instructions.clabe, '646180000000000001');
  const wrong = { type: 'cashin', currency: 'MXN', amount: 109, transaction_id: 'tx_1', external_id: order.id, status: 'confirmed' };
  assert.equal(xpag.matches(saved, wrong), false, 'valor diferente não confirma');
  const paid = await xpag.apply(order.id, { ...wrong, amount: 138 });
  assert.equal(paid.status, 'paid');
  const late = await xpag.apply(order.id, { ...wrong, amount: 138, status: 'failed', e2e: 'late' });
  assert.equal(late.status, 'paid', 'evento atrasado não revoga');
});

test('OXXO: guarda referência e código de barras https', async () => {
  const order = baseOrder({ id: 'sp_' + '2'.repeat(40), method: 'OXXO' });
  await orders.insert(order);
  const fetcher = async () => new Response(JSON.stringify({ transaction_id: 'tx_2', status: 'pending', payee_data: { reference: '9300123', barcode: 'https://api.xpag.global/b.png' } }));
  const saved = await xpag.create(order, 'https://stickers.mx', fetcher);
  assert.equal(saved.instructions.reference, '9300123');
  assert.equal(saved.instructions.barcode, 'https://api.xpag.global/b.png');
  const bad = xpag.instructions({ payee_data: { barcode: 'javascript:alert(1)' } }, 'OXXO');
  assert.equal(bad.barcode, '');
});

test('XPag: falha 4xx libera nova tentativa; falha incerta fica em checking', async () => {
  const a = baseOrder({ id: 'sp_' + '3'.repeat(40) }); await orders.insert(a);
  const r1 = await xpag.create(a, 'https://x.mx', async () => new Response(JSON.stringify({ ok: false }), { status: 422 }));
  assert.equal(r1.status, 'creation_failed');
  const b = baseOrder({ id: 'sp_' + '4'.repeat(40) }); await orders.insert(b);
  const r2 = await xpag.create(b, 'https://x.mx', async () => { throw Error('timeout'); });
  assert.equal(r2.status, 'checking');
});

test('assinatura XPag confere os bytes exatos e separa teste de produção', () => {
  const raw = Buffer.from('{"a":1}');
  const sig = createHmac('sha256', 'live-secret').update(raw).digest('hex');
  assert.equal(xpag.signature(raw, sig, false), true);
  assert.equal(xpag.signature(Buffer.from('{"a":2}'), sig, false), false);
  assert.equal(xpag.signature(raw, sig, true), false);
});

function fakeStripe(capture) {
  return () => ({ paymentIntents: {
    create: async (params, opts) => { capture.params = params; capture.opts = opts; return { id: 'pi_123', object: 'payment_intent', livemode: true, currency: 'mxn', amount: params.amount, metadata: params.metadata, client_secret: 'pi_123_secret_abc', status: 'requires_payment_method' }; },
    retrieve: async id => ({ id, object: 'payment_intent', livemode: true, currency: 'mxn', amount: capture.params.amount, metadata: capture.params.metadata, status: 'succeeded' }),
  } });
}

test('cartão: PaymentIntent com valor do servidor, webhook confirma e reembolso revoga', async () => {
  const order = baseOrder({ id: 'sp_' + '5'.repeat(40), method: 'CARD' });
  await orders.insert(order);
  const cap = {};
  const withIntent = await stripe.intent(order, fakeStripe(cap));
  assert.equal(cap.params.amount, 13800);
  assert.deepEqual(cap.params.automatic_payment_methods, { enabled: true, allow_redirects: 'never' });
  assert.equal(cap.opts.idempotencyKey, 'stickers-pi-' + order.id);
  assert.equal(withIntent.stripeClientSecret, 'pi_123_secret_abc');
  const pi = { id: 'pi_123', object: 'payment_intent', livemode: true, currency: 'mxn', amount: 13800, status: 'succeeded', metadata: { project: 'stickers-pro-mx', order_id: order.id } };
  await assert.rejects(stripe.handle({ id: 'evt_bad', type: 'payment_intent.succeeded', livemode: true, data: { object: { ...pi, amount: 100 } } }, false), /payment_mismatch/);
  const paid = await stripe.handle({ id: 'evt_1', type: 'payment_intent.succeeded', livemode: true, data: { object: pi } }, false);
  assert.equal(paid.status, 'paid');
  const refunded = await stripe.handle({ id: 'evt_2', type: 'charge.refunded', livemode: true, data: { object: { livemode: true, refunded: true, payment_intent: 'pi_123' } } }, false);
  assert.equal(refunded.status, 'refunded');
  assert.deepEqual(orders.view(refunded).deliveries, []);
  await assert.rejects(stripe.handle({ id: 'evt_3', type: 'payment_intent.succeeded', livemode: false, data: { object: pi } }, false), /environment/);
});

test('assinatura Stripe: tempo e segredo', () => {
  const raw = Buffer.from('{}'), t = Math.floor(Date.now() / 1000);
  const v1 = createHmac('sha256', 'whsec_live').update(t + '.').update(raw).digest('hex');
  assert.equal(stripe.signature(raw, `t=${t},v1=${v1}`, false), true);
  assert.equal(stripe.signature(raw, `t=${t - 1000},v1=${v1}`, false), false);
  assert.equal(stripe.signature(raw, `t=${t},v1=${v1}`, true), false);
});

test('links só aparecem com pagamento confirmado e nunca em pedido de teste', () => {
  const order = baseOrder();
  assert.deepEqual(orders.view({ ...order, status: 'pending' }).deliveries, []);
  const paid = orders.view({ ...order, status: 'paid' }).deliveries;
  assert.deepEqual(paid.map(d => d.url), ['https://drive.google.com/premium', 'https://drive.google.com/filtros']);
  assert.deepEqual(orders.view({ ...order, status: 'paid', test: true }).deliveries, []);
});

test('email de acesso sai uma única vez', async () => {
  const order = baseOrder({ id: 'sp_' + '6'.repeat(40), status: 'paid' });
  await orders.insert(order);
  let calls = 0, body;
  const fetcher = async (url, init) => { calls++; body = JSON.parse(init.body); return new Response('{}'); };
  const after = await fulfill.send(order, 'https://stickers.mx', fetcher);
  assert.ok(after.emailSentAt);
  await fulfill.send(after, 'https://stickers.mx', fetcher);
  assert.equal(calls, 1);
  assert.deepEqual(body.to, ['ana@example.com']);
  assert.match(body.html, /drive\.google\.com\/premium/);
});

function mockReqRes(payload, headers = {}) {
  const res = { headers: {}, statusCode: 0, body: null, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  const req = { method: 'POST', headers: { host: 'stickers.mx', origin: 'https://stickers.mx', 'content-length': '500', ...headers }, body: payload, socket: { remoteAddress: '1.1.1.1' } };
  return { req, res };
}

test('API: recusa outra origem e ignora preço enviado pelo navegador', async () => {
  const payload = { name: 'Ana López', email: 'ana@example.com', cart: { plan: 'basico', bumps: [], amount: 1 }, method: 'SPEI', attempt: '11111111-1111-4111-8111-111111111111', amount: 1 };
  const a = mockReqRes(payload, { origin: 'https://evil.com' });
  await createOrder(a.req, a.res);
  assert.equal(a.res.statusCode, 403);
  const originalFetch = global.fetch;
  let sent;
  global.fetch = async (url, init) => { sent = JSON.parse(init.body); return new Response(JSON.stringify({ transaction_id: 'tx_api', clabe: '646180000000000009', status: 'pending' })); };
  try {
    const b = mockReqRes(payload);
    await createOrder(b.req, b.res);
    assert.equal(b.res.statusCode, 200);
    assert.equal(sent.amount, 69);
    assert.equal(b.res.body.order.amount, 69);
    assert.ok(orders.authorized(b.res.body.order.id, b.res.body.access));
    const again = mockReqRes(payload);
    await createOrder(again.req, again.res);
    assert.equal(again.res.body.order.id, b.res.body.order.id, 'mesma tentativa não cria outra cobrança');
  } finally { global.fetch = originalFetch; }
});

test('DELIVERY_URL único vira um botão só', () => {
  const catalog = require('../server/catalog.cjs');
  const keep = { ...process.env };
  for (const k of Object.keys(process.env)) if (k.startsWith('DELIVERY_URL')) delete process.env[k];
  process.env.DELIVERY_URL = 'https://entrega.example.com/acceso';
  const d = catalog.deliveries({ plan: 'basico', bumps: ['filtros', 'videos'] });
  assert.equal(d.length, 1); assert.equal(d[0].url, 'https://entrega.example.com/acceso'); assert.equal(d[0].name, 'Acceso a tu compra');
  assert.equal(catalog.deliveries({ plan: 'basico', bumps: [] })[0].name, 'Plan Básico');
  process.env.DELIVERY_URL_FILTROS = 'https://drive.example.com/filtros';
  assert.equal(catalog.deliveries({ plan: 'basico', bumps: ['filtros'] }).length, 2);
  for (const k of Object.keys(process.env)) if (k.startsWith('DELIVERY_URL')) delete process.env[k];
  Object.assign(process.env, keep);
});

test('order bumps desligados: catálogo sem ofertas e carrinho ignora bumps', () => {
  const catalog = require('../server/catalog.cjs');
  process.env.ORDER_BUMPS = '';
  assert.deepEqual(catalog.publicCatalog().bumps, []);
  assert.equal(catalog.publicCatalog().all, null);
  const c = catalog.cart({ plan: 'basico', bumps: ['filtros', 'todas'] });
  assert.equal(c.total, 69); assert.deepEqual(c.bumps, []); assert.equal(c.lines.length, 1);
  process.env.ORDER_BUMPS = 'on';
  assert.equal(catalog.cart({ plan: 'basico', bumps: ['filtros'] }).total, 98);
});
