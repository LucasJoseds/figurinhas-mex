// Diagnóstico: informa apenas SE cada variável existe e o prefixo esperado (nunca o valor).
const NAMES = ['ORDER_ACCESS_SECRET', 'BLOB_STORE_ID', 'BLOB_READ_WRITE_TOKEN', 'STRIPE_RESTRICTED_KEY', 'STRIPE_SECRET_KEY', 'STRIPE_PUBLISHABLE_KEY', 'STRIPE_WEBHOOK_SECRET',
  'STRIPE_TEST_RESTRICTED_KEY', 'STRIPE_TEST_SECRET_KEY', 'STRIPE_TEST_PUBLISHABLE_KEY', 'STRIPE_TEST_WEBHOOK_SECRET', 'XPAG_CLIENT_ID', 'XPAG_CLIENT_SECRET',
  'RESEND_API_KEY', 'UTMIFY_API_TOKEN', 'ADMIN_KEY', 'ORDER_BUMPS', 'EMAIL_FROM', 'DELIVERY_URL', 'DELIVERY_URL_BASICO', 'DELIVERY_URL_PREMIUM', 'DELIVERY_URL_FILTROS', 'DELIVERY_URL_VIDEOS', 'DELIVERY_URL_GUIONES',
  'DELIVERY_URL_CANVA', 'DELIVERY_URL_CALENDARIO', 'DELIVERY_URL_METODO'];
const PREFIX = /^(sk_live_|sk_test_|rk_live_|rk_test_|pk_live_|pk_test_|whsec_|vercel_blob_rw_)/;
module.exports = (req, res) => {
  const vars = {};
  for (const n of NAMES) { const v = process.env[n]; vars[n] = !v ? 'ausente' : (v !== v.trim() ? 'tem espaço' : ((v.match(PREFIX) || [])[1] || 'ok')); }
  const similar = Object.keys(process.env).filter(k => /STRIPE|XPAG|BLOB|ORDER|DELIVERY|RESEND|EMAIL/.test(k) && !NAMES.includes(k) && k !== 'BLOB_WEBHOOK_PUBLIC_KEY');
  res.setHeader('Cache-Control', 'no-store'); res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ env: process.env.VERCEL_ENV, vars, outros_nomes: similar }, null, 1));
};
