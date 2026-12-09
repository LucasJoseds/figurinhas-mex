'use strict';
// Pedidos guardados no Vercel Blob privado. Cada pedido tem um token HMAC que
// só o comprador recebe; sem ele não dá para ler o pedido nem os links.
const { createHmac, timingSafeEqual } = require('node:crypto');
// Blob: OIDC (BLOB_STORE_ID, padrão atual da Vercel) ou token estático antigo.
function storageReady() { return !!(process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN); }
const { get, put, BlobPreconditionFailedError, BlobAlreadyExistsError } = require('@vercel/blob');
const catalog = require('./catalog.cjs');

const PATH = 'stickers/orders/v1/';
const OPTIONS = { access: 'private', addRandomSuffix: false, contentType: 'application/json', cacheControlMaxAge: 60 };

function secret() {
  if (!process.env.ORDER_ACCESS_SECRET) throw Error('not_configured');
  return process.env.ORDER_ACCESS_SECRET;
}
function digest(value) { return createHmac('sha256', secret()).update(value).digest('hex'); }

function idFor({ attempt, email, method, signature, test }) {
  return (test ? 'sq_' : 'sp_') + digest(JSON.stringify([attempt, email.toLowerCase(), method, signature])).slice(0, 40);
}
function tokenFor(id) { return digest('order-access:' + id); }
function validId(id) { return /^s[pq]_[a-f0-9]{40}$/.test(id || ''); }
function authorized(id, token) {
  if (!validId(id) || !/^[a-f0-9]{64}$/.test(token || '')) return false;
  return timingSafeEqual(Buffer.from(token), Buffer.from(tokenFor(id)));
}

function conflict(error) {
  return error instanceof BlobPreconditionFailedError || error instanceof BlobAlreadyExistsError || /already exists|precondition/i.test(error.message || '');
}
async function readPath(path) {
  const r = await get(path, { access: 'private', useCache: false });
  if (!r) return null;
  return { data: await new Response(r.stream).json(), etag: r.blob.etag };
}
async function read(id) { return validId(id) ? readPath(PATH + id + '.json') : null; }
async function insert(order) {
  try { await put(PATH + order.id + '.json', JSON.stringify(order), OPTIONS); return true; }
  catch (e) { if (conflict(e)) return false; throw e; }
}
// Atualização otimista: relê, aplica a transformação e grava com ifMatch.
async function change(id, transform) {
  for (let retry = 0; retry < 6; retry++) {
    const current = await read(id);
    if (!current) throw Error('order_not_found');
    const updated = transform(current.data);
    if (!updated) return current.data;
    try {
      await put(PATH + id + '.json', JSON.stringify(updated), { ...OPTIONS, allowOverwrite: true, ifMatch: current.etag });
      return updated;
    } catch (e) { if (!conflict(e)) throw e; }
  }
  throw Error('order_conflict');
}

// Índice PaymentIntent -> pedido, para os eventos de reembolso/contestação.
function intentPath(intent, test) {
  if (!/^pi_[a-zA-Z0-9_]{1,150}$/.test(intent || '')) throw Error('invalid_payment');
  return 'stickers/stripe/v1/' + (test ? 'test' : 'live') + '/' + intent + '.json';
}
async function linkIntent(intent, test, orderId) {
  try { await put(intentPath(intent, test), JSON.stringify({ orderId }), OPTIONS); }
  catch (e) { if (!conflict(e)) throw e; }
}
async function orderForIntent(intent, test) { return (await readPath(intentPath(intent, test)))?.data?.orderId || null; }

// Limite simples por IP: 8 pedidos novos a cada 10 minutos. O IP não é salvo, só o hash.
async function rateLimit(identity, max = 8) {
  const bucket = Math.floor(Date.now() / 600000);
  const path = 'stickers/limits/v1/' + digest(identity + ':' + bucket) + '.json';
  for (let retry = 0; retry < 5; retry++) {
    const old = await readPath(path);
    const count = old?.data.count || 0;
    if (count >= max) throw Error('rate_limited');
    try {
      await put(path, JSON.stringify({ count: count + 1 }), { ...OPTIONS, ...(old ? { allowOverwrite: true, ifMatch: old.etag } : {}) });
      return;
    } catch (e) { if (!conflict(e)) throw e; }
  }
  throw Error('rate_limited');
}

// O que o navegador do comprador pode ver.
function view(order) {
  const paid = order.status === 'paid';
  return {
    id: order.id,
    status: order.status,
    method: order.method,
    currency: 'MXN',
    amount: order.amount,
    lines: order.lines,
    plan: order.plan,
    test: order.test,
    ...(order.test ? { utmify: order.utmify || {}, utmifyError: order.utmifyError || null } : {}),
    name: order.name,
    email: order.email,
    instructions: order.status === 'pending' ? (order.instructions || {}) : {},
    deliveries: paid && !order.test ? catalog.deliveries(order) : [],
    emailSent: !!order.emailSentAt,
  };
}

module.exports = { storageReady, digest, idFor, tokenFor, validId, authorized, read, insert, change, linkIntent, orderForIntent, rateLimit, view };
