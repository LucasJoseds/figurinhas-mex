const http = require('../server/http.cjs');
const orders = require('../server/orders.cjs');
const fulfill = require('../server/fulfill.cjs');

module.exports = async (req, res) => {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return http.json(res, 405, { error: 'method' }); }
  const id = req.query?.id;
  if (!orders.authorized(id, http.bearer(req))) return http.json(res, 404, { error: 'not_found' });
  try {
    const found = await orders.read(id);
    if (!found) return http.json(res, 404, { error: 'not_found' });
    let order = found.data;
    // Consulta o processador no máximo a cada 5 s por pedido, só enquanto pendente.
    if (req.query?.refresh === '1' && ['pending', 'checking'].includes(order.status) && (order.transaction || order.paymentIntent)) {
      let claimed = false;
      order = await orders.change(id, current => {
        claimed = false;
        if (Date.now() - (current.lastCheck || 0) < 5000) return null;
        claimed = true;
        return { ...current, lastCheck: Date.now() };
      });
      if (claimed) {
        try {
          order = order.method === 'CARD'
            ? await require('../server/stripe.cjs').reconcile(order)
            : await require('../server/xpag.cjs').reconcile(order);
        } catch { console.warn('order_refresh_unavailable'); }
      }
    }
    order = await require('../server/utmify.cjs').sync(order);
    await require('../server/leads.cjs').track(order);
    if (order.status === 'paid' && !order.emailSentAt) order = await fulfill.send(order, http.origin(req) || '');
    return http.json(res, 200, { order: orders.view(order) });
  } catch {
    return http.json(res, 503, { error: 'unavailable' });
  }
};
