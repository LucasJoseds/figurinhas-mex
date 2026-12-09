// Envio de vendas para a UTMify (POST /api-credentials/orders).
// Sem UTMIFY_API_TOKEN não envia nada. Pedidos de teste vão com isTest (a UTMify valida e não salva).
const orders = require('./orders.cjs');

const ENDPOINT = 'https://api.utmify.com.br/api-credentials/orders';
const METHOD = { CARD: 'credit_card', SPEI: 'pix', OXXO: 'boleto' }; // SPEI ~ transferência instantânea, OXXO ~ boleto
const TRACKING = ['src', 'sck', 'utm_source', 'utm_campaign', 'utm_medium', 'utm_content', 'utm_term'];

function configured() { return !!process.env.UTMIFY_API_TOKEN; }
const utc = d => (d ? new Date(d).toISOString().slice(0, 19).replace('T', ' ') : null);

function statusFor(order) {
  if (order.status === 'paid') return 'paid';
  if (order.status === 'refunded') return 'refunded';
  if (order.status === 'disputed') return 'chargedback';
  if (['failed', 'expired', 'cancelled'].includes(order.status)) return 'refused';
  if (order.status === 'pending' && order.method !== 'CARD') return 'waiting_payment';
  return null;
}

function payload(order, status, now = new Date()) {
  const cents = Math.round(order.amount * 100);
  const a = order.attribution || {};
  return {
    orderId: order.id,
    platform: 'StickersPro',
    paymentMethod: METHOD[order.method] || 'credit_card',
    status,
    createdAt: utc(order.createdAt),
    approvedDate: ['paid', 'refunded', 'chargedback'].includes(status) ? utc(order.paidAt || now) : null,
    refundedAt: ['refunded', 'chargedback'].includes(status) ? utc(order.utmify?.[status] || now) : null,
    customer: { name: order.name, email: order.email, phone: order.phone || null, document: null, country: 'MX', ...(order.ip ? { ip: order.ip } : {}) },
    products: (order.lines || []).map(l => ({ id: l.key, name: l.name, planId: order.plan || null, planName: order.plan || null, quantity: 1, priceInCents: Math.round(l.amount * 100) })),
    trackingParameters: Object.fromEntries(TRACKING.map(k => [k, typeof a[k] === 'string' && a[k] ? a[k] : null])),
    commission: { totalPriceInCents: cents, gatewayFeeInCents: 0, userCommissionInCents: cents, currency: 'MXN' },
    ...(order.test ? { isTest: true } : {}),
  };
}

// Envia o status atual do pedido uma única vez por status. Nunca lança erro.
async function sync(order, fetcher = fetch) {
  try {
    if (!order || !configured()) return order;
    const status = statusFor(order);
    if (!status || order.utmify?.[status]) return order;
    const r = await fetcher(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-token': process.env.UTMIFY_API_TOKEN },
      body: JSON.stringify(payload(order, status)),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) {
      const detail = r.status + ' ' + (await r.text().catch(() => '')).slice(0, 300);
      console.warn('utmify_failed', detail);
      if (order.test && order.id) return await orders.change(order.id, current => ({ ...current, utmifyError: status + ': ' + detail })).catch(() => order);
      return order;
    }
    return await orders.change(order.id, current => (current.utmify?.[status] ? null : { ...current, utmify: { ...(current.utmify || {}), [status]: new Date().toISOString() } }));
  } catch (error) {
    console.warn('utmify_error', error.message);
    return order;
  }
}

module.exports = { configured, statusFor, payload, sync };
