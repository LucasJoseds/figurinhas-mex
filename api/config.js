const { json } = require('../server/http.cjs');
const catalog = require('../server/catalog.cjs');
const stripe = require('../server/stripe.cjs');
const xpag = require('../server/xpag.cjs');

module.exports = async (req, res) => {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return json(res, 405, { error: 'method' }); }
  const test = req.query?.environment === 'test';
  const card = stripe.publicSettings(test);
  const local = xpag.ready(test);
  return json(res, 200, {
    environment: test ? 'test' : 'live',
    catalog: catalog.publicCatalog(),
    methods: { CARD: card.available, SPEI: local, OXXO: local },
    stripe: { publishableKey: card.publishableKey },
  });
};
