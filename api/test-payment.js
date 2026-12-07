// Só para pedidos de teste (sandbox XPag): simula a confirmação do pagamento.
const http = require('../server/http.cjs');
const orders = require('../server/orders.cjs');
const xpag = require('../server/xpag.cjs');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return http.json(res, 405, { error: 'method' });
  let raw;
  try { raw = http.body(req, 1024); } catch { return http.json(res, 400, { error: 'invalid' }); }
  if (!orders.authorized(raw.id, http.bearer(req))) return http.json(res, 404, { error: 'not_found' });
  try {
    const order = (await orders.read(raw.id))?.data;
    if (!order?.test || !raw.id.startsWith('sq_') || order.method === 'CARD') return http.json(res, 403, { error: 'test_only' });
    if (order.status === 'paid') return http.json(res, 200, { simulated: true });
    if (!order.transaction || order.status !== 'pending') return http.json(res, 409, { error: 'not_ready' });
    await xpag.request('/sandbox/simulate', { test: true, body: { transaction_id: order.transaction, outcome: 'paid' } });
    return http.json(res, 200, { simulated: true });
  } catch {
    return http.json(res, 503, { error: 'simulation_unavailable' });
  }
};
