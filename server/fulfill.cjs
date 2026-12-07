'use strict';
// Envia o email de acesso uma única vez quando o pedido fica pago.
// Usa a API do Resend (RESEND_API_KEY + EMAIL_FROM). Sem essas variáveis o
// comprador continua recebendo os links na página de obrigado.
const orders = require('./orders.cjs');
const catalog = require('./catalog.cjs');

function configured() { return !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM); }

function escape(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

function message(order, origin) {
  const items = catalog.deliveries(order);
  const first = order.name.split(' ')[0];
  const list = items.map(i => i.url
    ? `<tr><td style="padding:10px 0;border-bottom:1px solid #eee"><strong>${escape(i.name)}</strong><br><a href="${escape(i.url)}" style="display:inline-block;margin-top:8px;background:#ff5a36;color:#fff;text-decoration:none;padding:10px 18px;border-radius:999px;font-weight:700">Abrir mi acceso</a></td></tr>`
    : `<tr><td style="padding:10px 0;border-bottom:1px solid #eee"><strong>${escape(i.name)}</strong><br>Te enviaremos el enlace en breve.</td></tr>`).join('');
  const html = `<!doctype html><html><body style="margin:0;background:#fbf6f0;font-family:Arial,Helvetica,sans-serif;color:#241c18">
<div style="max-width:560px;margin:0 auto;padding:28px 18px"><div style="background:#fff;border-radius:18px;padding:28px">
<h1 style="font-size:22px;margin:0 0 8px">¡Gracias por tu compra, ${escape(first)}! 🎉</h1>
<p style="margin:0 0 18px;color:#5a4d45">Tu pago fue confirmado. Aquí tienes el acceso a todo lo que compraste:</p>
<table style="width:100%;border-collapse:collapse">${list}</table>
<p style="margin:20px 0 0;color:#5a4d45;font-size:14px">Guarda este correo para entrar cuando quieras. También puedes ver tus enlaces aquí: <a href="${escape(origin)}/gracias.html">${escape(origin.replace(/^https?:\/\//, ''))}/gracias.html</a> (desde el mismo navegador donde compraste).</p>
<p style="margin:14px 0 0;color:#5a4d45;font-size:14px">Total pagado: <strong>$${order.amount} MXN</strong></p>
</div></div></body></html>`;
  const text = `¡Gracias por tu compra, ${first}!\n\nTu pago fue confirmado. Tus accesos:\n\n` + items.map(i => `- ${i.name}: ${i.url || 'te enviaremos el enlace en breve'}`).join('\n') + `\n\nTotal pagado: $${order.amount} MXN`;
  return { subject: '✅ Tu acceso al Pack de Stickers', html, text };
}

async function send(order, origin, fetcher = fetch) {
  if (order.status !== 'paid' || order.test || order.emailSentAt || !configured()) return order;
  let claimed = false;
  const claimedOrder = await orders.change(order.id, current => {
    claimed = false;
    if (current.status !== 'paid' || current.emailSentAt) return null;
    if (current.emailSendingAt && Date.now() - current.emailSendingAt < 60000) return null;
    claimed = true;
    return { ...current, emailSendingAt: Date.now() };
  });
  if (!claimed) return claimedOrder;
  try {
    const m = message(claimedOrder, origin);
    const r = await fetcher('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json', 'Idempotency-Key': 'stickers-access-' + order.id },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [claimedOrder.email], subject: m.subject, html: m.html, text: m.text, ...(process.env.EMAIL_REPLY_TO ? { reply_to: process.env.EMAIL_REPLY_TO } : {}) }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw Error('email_failed');
    return await orders.change(order.id, current => ({ ...current, emailSentAt: new Date().toISOString(), emailSendingAt: null }));
  } catch {
    console.warn('access_email_failed');
    return orders.change(order.id, current => ({ ...current, emailSendingAt: null }));
  }
}

module.exports = { configured, message, send };
