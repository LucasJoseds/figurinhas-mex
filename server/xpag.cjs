'use strict';
// SPEI e OXXO pela API oficial da XPag (POST /cashin). O valor é o total do
// carrinho calculado no servidor; a entrega é feita por nós (página + email).
const { createHmac, timingSafeEqual } = require('node:crypto');
const orders = require('./orders.cjs');

// Credenciais públicas do sandbox da XPag (documentação oficial).
const SANDBOX = { clientId: 'xpagsandbox_00000000', clientSecret: '202620262026202620262026' };

function credentials(test) {
  const c = test ? SANDBOX : { clientId: process.env.XPAG_CLIENT_ID, clientSecret: process.env.XPAG_CLIENT_SECRET };
  if (!c.clientId || !c.clientSecret) throw Error('not_configured');
  return c;
}
function ready(test) {
  const base = !!(process.env.ORDER_ACCESS_SECRET && process.env.BLOB_READ_WRITE_TOKEN);
  return test ? base : base && !!(process.env.XPAG_CLIENT_ID && process.env.XPAG_CLIENT_SECRET);
}

async function request(path, { test = false, body, fetcher = fetch } = {}) {
  const c = credentials(test);
  const r = await fetcher('https://api.xpag.global' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-Client-Id': c.clientId, 'X-Client-Secret': c.clientSecret, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  let data;
  try { data = await r.json(); } catch { const e = Error('payment_unavailable'); e.definite = r.status >= 400 && r.status < 500; throw e; }
  if (!r.ok || data.ok === false) {
    const e = Error('payment_unavailable');
    e.definite = r.status >= 400 && r.status < 500;
    e.providerCode = String(data.error_code || '').slice(0, 60);
    throw e;
  }
  if (test && data.sandbox !== true) throw Error('environment_mismatch');
  if (!test && data.sandbox === true) throw Error('environment_mismatch');
  return data;
}

function safeBarcode(value) {
  const s = String(value || '');
  if (!s || s.length > 2000) return '';
  try { return new URL(s).protocol === 'https:' ? s : ''; } catch { return ''; }
}

function instructions(data, method) {
  const p = data.payee_data || {};
  return {
    reference: String(p.reference || data.reference || ''),
    clabe: method === 'SPEI' ? String(data.clabe || p.clabe || '').replace(/\s/g, '') : '',
    bank: method === 'SPEI' ? String(data.bank_name || p.bank_name || '') : '',
    beneficiary: method === 'SPEI' ? String(data.beneficiary || p.beneficiary || '') : '',
    barcode: method === 'OXXO' ? safeBarcode(p.barcode || data.barcode) : '',
  };
}

async function create(order, origin, fetcher = fetch) {
  try {
    const body = {
      currency: 'MXN',
      amount: order.amount,
      method: order.method,
      external_id: order.id,
      description: 'Pack de Stickers',
      webhook_url: origin + '/api/xpag-webhook' + (order.test ? '?mode=test' : ''),
      payerData: { name: order.name, email: order.email },
      name: order.name,
      generateCheckout: false,
    };
    const result = await request('/cashin', { test: order.test, body, fetcher });
    const transaction = String(result.transaction_id || result.request_number || '');
    if (!transaction || transaction.length > 200) throw Error('payment_unavailable');
    const info = instructions(result, order.method);
    if (order.method === 'SPEI' && !/^\d{18}$/.test(info.clabe)) throw Error('payment_unavailable');
    if (order.method === 'OXXO' && !info.reference && !info.barcode) throw Error('payment_unavailable');
    return await orders.change(order.id, current => ({
      ...current,
      transaction,
      instructions: info,
      status: current.status === 'paid' ? 'paid' : 'pending',
    }));
  } catch (error) {
    // Falha definitiva (4xx) permite nova tentativa; falha incerta fica em "checking"
    // para não gerar duas referências de pagamento.
    return orders.change(order.id, current => ({ ...current, status: error.definite ? 'creation_failed' : 'checking', providerCode: error.providerCode || null }));
  }
}

function signature(raw, provided, test) {
  if (!/^[a-f0-9]{64}$/.test(provided || '')) return false;
  const expected = createHmac('sha256', credentials(test).clientSecret).update(raw).digest('hex');
  return timingSafeEqual(Buffer.from(expected), Buffer.from(provided));
}

function matches(order, data) {
  return data.type === 'cashin'
    && data.currency === 'MXN'
    && Math.round(Number(data.amount) * 100) === order.amount * 100
    && String(data.transaction_id || data.request_number || '') === order.transaction
    && (!data.external_id || data.external_id === order.id)
    && (!data.method || String(data.method).toUpperCase() === order.method);
}

async function apply(id, data) {
  return orders.change(id, current => {
    if (!matches(current, data)) throw Error('payment_mismatch');
    let status = current.status;
    if (['confirmed', 'completed'].includes(data.status) && !['disputed', 'refunded'].includes(status)) status = 'paid';
    else if (['med', 'refunded', 'chargeback'].includes(data.status)) status = 'disputed';
    else if (!['paid', 'disputed'].includes(status) && ['failed', 'expired', 'cancelled'].includes(data.status)) status = data.status;
    const event = String(data.e2e || data.transaction_id + ':' + data.status);
    const events = current.events || [];
    if (events.includes(event) && current.status === status) return null;
    return {
      ...current,
      status,
      events: [...events, event].slice(-32),
      ...(status === 'paid' && !current.paidAt ? { paidAt: new Date().toISOString() } : {}),
      updatedAt: new Date().toISOString(),
    };
  });
}

// Consulta direta na XPag (usada quando o comprador está na página de obrigado).
async function reconcile(order, fetcher = fetch) {
  if (!order.transaction) return order;
  const data = await request('/consult-transaction?transaction_id=' + encodeURIComponent(order.transaction), { test: order.test, fetcher });
  if (!matches(order, { type: 'cashin', ...data })) throw Error('payment_mismatch');
  return apply(order.id, { type: 'cashin', ...data });
}

module.exports = { SANDBOX, ready, request, instructions, create, signature, matches, apply, reconcile };
