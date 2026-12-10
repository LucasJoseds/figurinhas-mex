'use strict';
// Checkouts abandonados: quem preencheu nome + email e não pagou.
// Cada sessão do checkout tem um leadId; o registro é atualizado quando a pessoa
// clica em pagar (orderId) e quando o pedido muda de status (pago etc.).
const { timingSafeEqual } = require('node:crypto');
const { get, put, list, BlobPreconditionFailedError } = require('@vercel/blob');

const PATH = 'stickers/leads/v1/';
const OPTIONS = { access: 'private', addRandomSuffix: false, contentType: 'application/json', cacheControlMaxAge: 60 };

function validId(id) { return /^ld_[a-f0-9]{32}$/.test(id || ''); }

async function read(id) {
  if (!validId(id)) return null;
  const r = await get(PATH + id + '.json', { access: 'private', useCache: false });
  if (!r) return null;
  return { data: await new Response(r.stream).json(), etag: r.blob.etag };
}

async function change(id, transform) {
  for (let retry = 0; retry < 5; retry++) {
    const current = await read(id);
    const next = transform(current ? current.data : null);
    if (!next) return current?.data || null;
    try {
      await put(PATH + id + '.json', JSON.stringify(next), current
        ? { ...OPTIONS, allowOverwrite: true, ifMatch: current.etag }
        : OPTIONS);
      return next;
    } catch (e) {
      if (!(e instanceof BlobPreconditionFailedError || /already exists|precondition/i.test(e.message || ''))) throw e;
    }
  }
  return null;
}

// Grava/atualiza o lead com o que a pessoa preencheu no checkout.
function save(id, input) {
  const now = new Date().toISOString();
  return change(id, current => ({
    ...(current || { id, createdAt: now }),
    name: input.name, email: input.email, plan: input.plan, bumps: input.bumps, amount: input.amount,
    attribution: { ...(current?.attribution || {}), ...input.attribution }, test: input.test, ip: input.ip,
    updatedAt: now,
  }));
}

// Liga o lead ao pedido e guarda o status atual. Nunca lança erro.
async function track(order) {
  try {
    if (!order || !validId(order.leadId)) return;
    await change(order.leadId, current => {
      if (!current) return null;
      if (current.orderId === order.id && current.orderStatus === order.status) return null;
      return { ...current, orderId: order.id, method: order.method, orderStatus: order.status, updatedAt: new Date().toISOString() };
    });
  } catch (e) { console.warn('lead_track_failed', e.message); }
}

function statusOf(lead) {
  if (!lead.orderId) return 'abandonou';
  if (['paid', 'refunded', 'disputed'].includes(lead.orderStatus)) return 'comprou';
  if (lead.method === 'CARD') return 'tentou cartao';
  return 'gerou ' + (lead.method || '').toLowerCase() + ', nao pagou';
}

// Lista os leads dos últimos `days` dias (mais recentes primeiro).
async function recent(days = 14) {
  const since = Date.now() - days * 86400000;
  const out = [];
  let cursor;
  do {
    const page = await list({ prefix: PATH, cursor, limit: 1000 });
    for (const b of page.blobs) if (new Date(b.uploadedAt).getTime() >= since) out.push(b.pathname);
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  const items = [];
  for (let i = 0; i < out.length; i += 20) {
    const chunk = await Promise.all(out.slice(i, i + 20).map(p => read(p.slice(PATH.length, -5)).catch(() => null)));
    for (const r of chunk) if (r) items.push(r.data);
  }
  return items.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

// Senha do painel (HTTP Basic, qualquer usuário). Sem ADMIN_KEY o painel fica fechado.
function admin(req) {
  const key = process.env.ADMIN_KEY || '';
  if (key.length < 8) return false;
  const m = String(req.headers.authorization || '').match(/^Basic (.+)$/);
  if (!m) return false;
  const pass = Buffer.from(m[1], 'base64').toString('utf8').split(':').slice(1).join(':');
  const a = Buffer.from(pass), b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}

module.exports = { validId, read, save, track, statusOf, recent, admin };
