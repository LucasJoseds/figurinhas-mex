'use strict';
const ATTRIBUTION = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'utm_id', 'fbclid', 'sck', 'src', 'xcod'];
const METHODS = ['CARD', 'SPEI', 'OXXO'];

function json(res, status, body) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.status(status).json(body);
}

// Só aceita chamadas da própria página (mesma origem).
function origin(req) {
  const host = req.headers.host;
  if (!host || !/^([a-z0-9-]+\.)*[a-z0-9-]+(?::\d+)?$/i.test(host)) return null;
  return (/^(localhost|127\.0\.0\.1)/.test(host) ? 'http://' : 'https://') + host;
}

function identity(req) {
  return String(req.headers['x-vercel-forwarded-for'] || req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
}

function body(req, limit = 8192) {
  if (Number(req.headers['content-length'] || 0) > limit) throw Error('too_large');
  const raw = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('invalid');
  if (JSON.stringify(raw).length > limit) throw Error('too_large');
  return raw;
}

function bearer(req) { return String(req.headers.authorization || '').replace(/^Bearer /, ''); }

// Dados do comprador: nome e email. Telefone opcional (10 dígitos do México).
function customer(raw) {
  const name = String(raw.name || '').trim().replace(/\s+/g, ' ');
  if (name.length < 3 || name.length > 120) throw Error('name');
  const email = String(raw.email || '').trim();
  if (email.length > 254 || !/^\S+@[^\s@]+\.[^\s@]+$/.test(email)) throw Error('email');
  if (raw.emailConfirm !== undefined && String(raw.emailConfirm).trim().toLowerCase() !== email.toLowerCase()) throw Error('email_confirm');
  // Telefone é opcional (o checkout atual não pede).
  let phone = String(raw.phone || '').replace(/\D/g, '');
  if (!phone) return { name, email, phone: '' };
  if (phone.length === 12 && phone.startsWith('52')) phone = phone.slice(2);
  if (phone.length === 13 && phone.startsWith('521')) phone = phone.slice(3);
  if (!/^\d{10}$/.test(phone)) throw Error('phone');
  return { name, email, phone: '+52' + phone };
}

function attribution(raw) {
  const out = {};
  for (const k of ATTRIBUTION) {
    const v = raw?.[k];
    if (typeof v === 'string' && v.length <= 200) out[k] = v;
  }
  return out;
}

function attempt(value) {
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value || '')) throw Error('invalid');
  return value.toLowerCase();
}

module.exports = { ATTRIBUTION, METHODS, json, origin, identity, body, bearer, customer, attribution, attempt };
