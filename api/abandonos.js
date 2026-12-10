// Painel privado de checkouts abandonados. Senha: variável ADMIN_KEY (HTTP Basic).
// ?dias=14  ?formato=csv  ?todos=1 (inclui quem comprou)  ?teste=1 (só pedidos de teste)
const leads = require('../server/leads.cjs');

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const csvCell = s => '"' + String(s ?? '').replace(/"/g, '""') + '"';
const fmt = iso => new Date(iso).toLocaleString('es-MX', { timeZone: 'America/Mexico_City', dateStyle: 'short', timeStyle: 'short' });

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  if (!leads.admin(req)) {
    res.setHeader('WWW-Authenticate', 'Basic realm="Abandonos", charset="UTF-8"');
    return res.status(401).send(process.env.ADMIN_KEY ? 'Senha necessária' : 'Defina ADMIN_KEY na Vercel para abrir este painel.');
  }
  const q = req.query || {};
  const days = Math.min(90, Math.max(1, Number(q.dias) || 14));
  let rows = (await leads.recent(days)).filter(l => (q.teste ? l.test : !l.test));
  rows = rows.map(l => ({ ...l, status: leads.statusOf(l) }));
  const total = rows.length;
  const bought = rows.filter(r => r.status === 'comprou').length;
  if (!q.todos) {
    // Se a mesma pessoa comprou em outra sessão, também some da lista.
    const buyers = new Set(rows.filter(r => r.status === 'comprou').map(r => r.email.toLowerCase()));
    rows = rows.filter(r => r.status !== 'comprou' && !buyers.has(r.email.toLowerCase()));
  }
  const cols = ['Data (CDMX)', 'Nome', 'Email', 'Plano', 'Ofertas', 'Valor (MXN)', 'Status', 'utm_source', 'utm_campaign', 'utm_content'];
  const line = r => [fmt(r.updatedAt), r.name, r.email, r.plan, (r.bumps || []).join(' '), r.amount, r.status,
    r.attribution?.utm_source, r.attribution?.utm_campaign, r.attribution?.utm_content];
  if (q.formato === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="checkouts-abandonados.csv"');
    return res.status(200).send('﻿' + [cols, ...rows.map(line)].map(r => r.map(csvCell).join(',')).join('\n'));
  }
  const qs = new URLSearchParams({ ...q, formato: 'csv' }).toString();
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
  return res.status(200).send(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Checkouts abandonados</title>
<style>body{font:14px system-ui,sans-serif;margin:24px;color:#241c18;background:#faf6f1}h1{font-size:20px;margin:0 0 4px}.muted{color:#7a6a60}a{color:#e8572a}
.k{display:flex;gap:12px;margin:16px 0;flex-wrap:wrap}.k div{background:#fff;border-radius:12px;padding:10px 14px;box-shadow:0 1px 3px #0001}.k b{display:block;font-size:22px}
table{border-collapse:collapse;width:100%;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px #0001}th,td{padding:8px 10px;text-align:left;border-bottom:1px solid #eee;white-space:nowrap}th{background:#f3ece4;font-size:12px}
td.s{font-weight:600}.wrap{overflow-x:auto}</style>
<h1>Checkouts abandonados</h1><div class="muted">Últimos ${days} dias · preencheu nome e email e não pagou${q.teste ? ' · <b>pedidos de teste</b>' : ''}</div>
<div class="k"><div><b>${rows.length}</b>na lista</div><div><b>${total}</b>preencheram</div><div><b>${bought}</b>compraram</div></div>
<p><a href="?${esc(qs)}">Baixar planilha (CSV)</a> · <a href="?dias=${days}${q.todos ? '' : '&todos=1'}">${q.todos ? 'Esconder quem comprou' : 'Mostrar todos'}</a> · dias: <a href="?dias=1">1</a> <a href="?dias=7">7</a> <a href="?dias=30">30</a></p>
<div class="wrap"><table><tr>${cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr>
${rows.map(r => `<tr>${line(r).map((v, i) => `<td${i === 6 ? ' class="s"' : ''}>${esc(v)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${cols.length}" class="muted">Nenhum abandono neste período.</td></tr>`}
</table></div></html>`);
};
