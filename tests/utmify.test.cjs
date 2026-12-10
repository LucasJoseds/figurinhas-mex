process.env.ORDER_BUMPS = 'on';
const test = require('node:test');
const assert = require('node:assert');
const utmify = require('../server/utmify.cjs');

const order = {
  id: 'sq_abc', name: 'Ana Pérez', email: 'ana@example.com', method: 'SPEI', status: 'pending', amount: 98, plan: 'basico',
  lines: [{ key: 'basico', name: 'Plan Básico', amount: 69 }, { key: 'filtros', name: 'Filtros', amount: 29 }],
  createdAt: '2026-12-09T12:00:05.123Z', ip: '187.1.2.3', attribution: { utm_source: 'FB', utm_campaign: 'ABO|123', fbclid: 'x' },
};

test('mapeia status e métodos', () => {
  assert.equal(utmify.statusFor(order), 'waiting_payment');
  assert.equal(utmify.statusFor({ ...order, method: 'CARD' }), null);
  assert.equal(utmify.statusFor({ ...order, status: 'paid' }), 'paid');
  assert.equal(utmify.statusFor({ ...order, status: 'disputed' }), 'chargedback');
  assert.equal(utmify.statusFor({ ...order, status: 'expired' }), 'refused');
  assert.equal(utmify.payload({ ...order, method: 'OXXO' }, 'waiting_payment').paymentMethod, 'boleto');
  assert.equal(utmify.payload({ ...order, method: 'CARD' }, 'paid').paymentMethod, 'credit_card');
});

test('monta o corpo no formato da UTMify', () => {
  const p = utmify.payload({ ...order, status: 'paid', paidAt: '2026-12-09T12:03:00Z' }, 'paid');
  assert.equal(p.createdAt, '2026-12-09 12:00:05');
  assert.equal(p.approvedDate, '2026-12-09 12:03:00');
  assert.equal(p.refundedAt, null);
  assert.deepEqual(p.commission, { totalPriceInCents: 9800, gatewayFeeInCents: 0, userCommissionInCents: 9800, currency: 'MXN' });
  assert.equal(p.products.length, 2); assert.equal(p.products[1].priceInCents, 2900);
  assert.equal(p.trackingParameters.utm_source, 'FB'); assert.equal(p.trackingParameters.utm_medium, null);
  assert.equal(p.customer.country, 'MX'); assert.equal(p.customer.ip, '187.1.2.3');
  assert.equal(p.isTest, undefined);
  assert.equal(utmify.payload({ ...order, test: true }, 'waiting_payment').isTest, true);
});

test('sem token não envia nada', async () => {
  delete process.env.UTMIFY_API_TOKEN;
  let called = false;
  const out = await utmify.sync({ ...order, status: 'paid' }, async () => { called = true; });
  assert.equal(called, false); assert.equal(out.id, 'sq_abc');
});

test('falha da UTMify não quebra o fluxo', async () => {
  process.env.UTMIFY_API_TOKEN = 't';
  const out = await utmify.sync({ ...order, status: 'paid' }, async () => ({ ok: false, status: 400, text: async () => 'bad' }));
  assert.equal(out.status, 'paid');
  delete process.env.UTMIFY_API_TOKEN;
});

test('checkout abandonado: status e senha do painel', () => {
  const leads = require('../server/leads.cjs');
  assert.equal(leads.validId('ld_' + 'a'.repeat(32)), true);
  assert.equal(leads.validId('ld_x'), false);
  assert.equal(leads.statusOf({}), 'abandonou');
  assert.equal(leads.statusOf({ orderId: 'x', method: 'SPEI', orderStatus: 'pending' }), 'gerou spei, nao pagou');
  assert.equal(leads.statusOf({ orderId: 'x', method: 'CARD', orderStatus: 'creating' }), 'tentou cartao');
  assert.equal(leads.statusOf({ orderId: 'x', method: 'OXXO', orderStatus: 'paid' }), 'comprou');
  delete process.env.ADMIN_KEY;
  const req = p => ({ headers: { authorization: 'Basic ' + Buffer.from('lucas:' + p).toString('base64') } });
  assert.equal(leads.admin(req('qualquer')), false);
  process.env.ADMIN_KEY = 'senha-forte-123';
  assert.equal(leads.admin(req('senha-forte-123')), true);
  assert.equal(leads.admin(req('errada')), false);
  assert.equal(leads.admin({ headers: {} }), false);
  delete process.env.ADMIN_KEY;
});
